package zhihu

import (
	"context"
	"errors"
	"io"
	"net/http"
	"strings"
	"testing"

	"tangentry/internal/credentials"
	"tangentry/internal/discovery"
)

type roundTripperFunc func(*http.Request) (*http.Response, error)

func (f roundTripperFunc) RoundTrip(request *http.Request) (*http.Response, error) {
	return f(request)
}

func fixtureResponse(status int, body string) *http.Response {
	return &http.Response{StatusCode: status, Header: make(http.Header), Body: io.NopCloser(strings.NewReader(body))}
}

func fixtureClient(fn roundTripperFunc) *Client {
	return &Client{HTTP: &http.Client{Transport: fn}}
}

const recommendFixture = `{"data":[{"target":{"type":"answer","id":2017913589072151298,"excerpt":"<p>推荐摘要</p>","thumbnail":"https://picx.zhimg.com/answer.png","created_time":1785744871,"comment_count":608,"voteup_count":2,"author":{"id":"author-1","name":"答主","avatar_url":"https://pic1.zhimg.com/avatar.jpg"},"question":{"id":1950851340969447783,"title":"如何看待人工智能？"}}},{"target":{"type":"article","id":123456,"title":"一篇文章","excerpt":"<b>文章摘要</b>","author":{"id":"author-2","name":"作者"},"created_time":1785740000,"comment_count":3,"voteup_count":4}}]}`

const hotFixture = `{"data":[{"feed_specific":{"answer_count":482},"target":{"title_area":{"text":"热榜问题"},"excerpt_area":{"text":"热榜摘要"},"image_area":{"url":"https://picx.zhimg.com/hot.png"},"link":{"url":"https://www.zhihu.com/question/2111844258558890741"}}},{"target":{"title_area":{"text":"不安全链接"},"link":{"url":"https://evil.example/question/1"}}}]}`

func TestRecommendationsMergesPublicFeeds(t *testing.T) {
	client := fixtureClient(func(request *http.Request) (*http.Response, error) {
		if request.Header.Get("x-api-version") == "" || !strings.Contains(request.Header.Get("User-Agent"), "zhihu") {
			t.Fatal("missing anonymous app headers")
		}
		switch request.URL.Hostname() {
		case "api.zhihu.com":
			if strings.Contains(request.URL.Path, "hot-lists") {
				return fixtureResponse(http.StatusOK, hotFixture), nil
			}
			return fixtureResponse(http.StatusOK, recommendFixture), nil
		default:
			t.Fatalf("unexpected request %s", request.URL)
		}
		return nil, nil
	})
	feed, err := client.Recommendations(context.Background(), 1)
	if err != nil {
		t.Fatal(err)
	}
	if len(feed.Items) != 3 || feed.HasMore || feed.SourceTitle == "" {
		t.Fatalf("unexpected feed: %+v", feed)
	}
	first := feed.Items[0]
	if first.ID != "zhihu:answer:2017913589072151298" || first.URL != "https://www.zhihu.com/question/1950851340969447783/answer/2017913589072151298" || first.Author != "答主" || first.Description != "推荐摘要" {
		t.Fatalf("unexpected answer: %+v", first)
	}
	if feed.Items[1].ID != "zhihu:article:123456" || feed.Items[1].URL != "https://zhuanlan.zhihu.com/p/123456" || feed.Items[1].Description != "文章摘要" {
		t.Fatalf("unexpected article: %+v", feed.Items[1])
	}
	last := feed.Items[2]
	if last.ID != "zhihu:question:2111844258558890741" || last.ReplyCount != 482 || last.URL != "https://www.zhihu.com/question/2111844258558890741" {
		t.Fatalf("unexpected hot item: %+v", last)
	}
}

func TestRecommendationsUseSavedCredentialsAndLogout(t *testing.T) {
	store, err := credentials.Open(t.TempDir(), "", "")
	if err != nil {
		t.Fatal(err)
	}
	stale := store.PrepareBrowserLogin("zhihu")
	save := store.PrepareBrowserLogin("zhihu")
	cookies := []*http.Cookie{
		{Name: "z_c0", Value: "session", Domain: ".zhihu.com", Path: "/", Secure: true},
		{Name: "other", Value: "discard", Domain: ".zhihu.com", Path: "/", Secure: true},
	}
	if err := save(cookies[1:], "browser fixture"); !errors.Is(err, credentials.ErrInvalid) {
		t.Fatalf("login without session: %v", err)
	}
	if err := save(cookies, "browser fixture"); err != nil {
		t.Fatal(err)
	}
	if got := store.Header("zhihu", "https://api.zhihu.com.evil.example/"); got != "" {
		t.Fatal("credential escaped its domain")
	}
	if err := stale(cookies, "browser fixture"); !errors.Is(err, credentials.ErrChanged) {
		t.Fatalf("stale login: %v", err)
	}
	configured := false
	for _, state := range store.States() {
		if state.Platform == "zhihu" {
			configured = state.Configured
		}
	}
	if !configured {
		t.Fatal("missing account state")
	}
	wantCookie, wantUA := "z_c0=session", "browser fixture"
	client := fixtureClient(func(request *http.Request) (*http.Response, error) {
		if got := request.Header.Get("Cookie"); got != wantCookie {
			t.Errorf("cookie = %q, want %q", got, wantCookie)
		}
		if got := request.Header.Get("User-Agent"); got != wantUA {
			t.Errorf("user agent = %q, want %q", got, wantUA)
		}
		return fixtureResponse(http.StatusOK, `{"data":[]}`), nil
	})
	client.Cookie = func(raw string) string { return store.Header("zhihu", raw) }
	client.UserAgent = func(string) string { return store.UserAgent("zhihu") }
	if _, err := client.Recommendations(context.Background(), 1); err != nil {
		t.Fatal(err)
	}
	if err := store.Save("zhihu", "header", "z_c0=imported"); err != nil {
		t.Fatal(err)
	}
	wantCookie, wantUA = "z_c0=imported", userAgent
	if _, err := client.Recommendations(context.Background(), 1); err != nil {
		t.Fatal(err)
	}
	pending := store.PrepareBrowserLogin("zhihu")
	if err := store.Clear("zhihu"); err != nil {
		t.Fatal(err)
	}
	if err := pending(cookies, "browser fixture"); !errors.Is(err, credentials.ErrChanged) {
		t.Fatalf("login after logout: %v", err)
	}
	wantCookie, wantUA = "", userAgent
	if _, err := client.Recommendations(context.Background(), 1); err != nil {
		t.Fatal(err)
	}
	for _, state := range store.States() {
		if state.Platform == "zhihu" && state.Configured {
			t.Fatal("logout left account configured")
		}
	}
}

func TestRecommendationsKeepsHotListWhenRecommendIsRestricted(t *testing.T) {
	client := fixtureClient(func(request *http.Request) (*http.Response, error) {
		if strings.Contains(request.URL.Path, "hot-lists") {
			return fixtureResponse(http.StatusOK, hotFixture), nil
		}
		return fixtureResponse(http.StatusForbidden, `{"error":{"need_login":true}}`), nil
	})
	feed, err := client.Recommendations(context.Background(), 1)
	if err != nil || len(feed.Items) != 1 || feed.Items[0].ID != "zhihu:question:2111844258558890741" {
		t.Fatalf("hot fallback failed: feed=%+v err=%v", feed, err)
	}
}

func TestRecommendationsReportsBothFailures(t *testing.T) {
	client := fixtureClient(func(request *http.Request) (*http.Response, error) {
		return nil, errors.New("network down")
	})
	_, err := client.Recommendations(context.Background(), 1)
	var platform *discovery.PlatformError
	if !errors.As(err, &platform) || platform.Restricted {
		t.Fatalf("expected anonymous connection error, got %v", err)
	}
}

func TestRecommendationsRejectsInvalidPage(t *testing.T) {
	if _, err := (&Client{}).Recommendations(context.Background(), 0); !errors.Is(err, discovery.ErrInvalidQuery) {
		t.Fatalf("expected invalid page, got %v", err)
	}
}

func TestImagesStayOnZhihuHosts(t *testing.T) {
	if got := imageURL("http://picx.zhimg.com/a.png"); got != "https://picx.zhimg.com/a.png" {
		t.Fatalf("unexpected image: %q", got)
	}
	for _, raw := range []string{"https://evil.example/a.png", "javascript:alert(1)", "https://zhimg.com.evil.example/a.png"} {
		if got := imageURL(raw); got != "" {
			t.Fatalf("unsafe image accepted: %q", got)
		}
	}
}
