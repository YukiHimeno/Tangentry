package wechat

import (
	"context"
	"errors"
	"io"
	"net/http"
	"strings"
	"testing"

	"tangentry/internal/discovery"
)

type roundTripFunc func(*http.Request) (*http.Response, error)

func (fn roundTripFunc) RoundTrip(req *http.Request) (*http.Response, error) { return fn(req) }

func response(status int, body string) *http.Response {
	return &http.Response{StatusCode: status, Header: http.Header{"Content-Type": {"text/html; charset=utf-8"}}, Body: io.NopCloser(strings.NewReader(body))}
}

func clientFor(t *testing.T, status int, body string) *Client {
	t.Helper()
	return &Client{HTTP: &http.Client{Transport: roundTripFunc(func(req *http.Request) (*http.Response, error) {
		if req.Method != http.MethodGet || req.URL.Host != "weixin.sogou.com" || req.URL.Path != "/weixin" {
			t.Fatalf("unexpected request %s %s", req.Method, req.URL)
		}
		if req.URL.Query().Get("type") != "2" || req.URL.Query().Get("query") != "人工智能" {
			t.Fatalf("unexpected query %q", req.URL.RawQuery)
		}
		return response(status, body), nil
	})}}
}

const searchFixture = `<html><body>
<ul class="news-list">
  <li><div class="txt-box"><h3><a href="/link?url=first">大模型进入应用期</a></h3>
    <p class="txt-info">本周人工智能行业观察。</p><a class="account">机器之心</a><span class="s-p">2026-12-01</span></div></li>
  <li><div class="txt-box"><h3><a href="https://mp.weixin.qq.com/s?__biz=abc&mid=1&idx=1">智能体产品实践</a></h3>
    <p class="txt-info">从工作流到智能体。</p><a class="account">少数派</a><span class="s-p">2026-11-30</span></div></li>
  <li><div class="txt-box"><h3><a href="https://example.com/not-wechat">非微信结果</a></h3></div></li>
</ul>
<a id="sogou_next" href="/weixin?query=x&page=2">下一页</a>
</body></html>`

func TestSearchParsesSogouResults(t *testing.T) {
	feed, err := clientFor(t, http.StatusOK, searchFixture).Search(context.Background(), "  人工智能 ")
	if err != nil {
		t.Fatal(err)
	}
	if feed.SourceTitle != "搜狗微信搜索" || feed.Query != "人工智能" || feed.Page != 1 || feed.Total != 2 || !feed.HasMore {
		t.Fatalf("unexpected feed metadata: %+v", feed)
	}
	if len(feed.Items) != 2 {
		t.Fatalf("expected two allowed results, got %+v", feed.Items)
	}
	first := feed.Items[0]
	if first.ID == "" || !strings.HasPrefix(first.ID, "wechat:") || first.Platform != "wechat" || first.Kind != "article" || first.Partial {
		t.Fatalf("unexpected first item: %+v", first)
	}
	if first.Title != "大模型进入应用期" || first.Author != "机器之心" || first.Description != "本周人工智能行业观察。" || first.PublishedText != "2026-12-01" {
		t.Fatalf("unexpected parsed fields: %+v", first)
	}
	if !strings.HasPrefix(first.URL, "https://weixin.sogou.com/link?") {
		t.Fatalf("unexpected result link: %q", first.URL)
	}
	if feed.Items[1].URL != "https://mp.weixin.qq.com/s?__biz=abc&mid=1&idx=1" {
		t.Fatalf("unexpected direct article link: %q", feed.Items[1].URL)
	}
}

func TestSearchReportsRestrictionAndVerification(t *testing.T) {
	if _, err := clientFor(t, http.StatusForbidden, "").Search(context.Background(), "人工智能"); !errors.Is(err, discovery.ErrUnavailable) {
		t.Fatalf("expected unavailable for forbidden response, got %v", err)
	} else {
		var platform *discovery.PlatformError
		if !errors.As(err, &platform) || platform.Code != "wechat_search_forbidden" || !platform.Restricted {
			t.Fatalf("unexpected forbidden error: %+v", err)
		}
	}
	_, err := clientFor(t, http.StatusOK, `<html><body><p>访问过于频繁，请输入验证码</p></body></html>`).Search(context.Background(), "人工智能")
	var platform *discovery.PlatformError
	if !errors.As(err, &platform) || platform.Code != "wechat_search_verification" || !platform.Restricted {
		t.Fatalf("unexpected verification error: %+v", err)
	}
}

func TestSearchRejectsInvalidQueryAndUnexpectedPage(t *testing.T) {
	if _, err := (&Client{}).Search(context.Background(), "   "); !errors.Is(err, discovery.ErrInvalidQuery) {
		t.Fatalf("expected invalid query, got %v", err)
	}
	if _, err := (&Client{}).Search(context.Background(), strings.Repeat("字", 201)); !errors.Is(err, discovery.ErrInvalidQuery) {
		t.Fatalf("expected long query rejection, got %v", err)
	}
	_, err := clientFor(t, http.StatusOK, "<html><body>no list</body></html>").Search(context.Background(), "人工智能")
	var platform *discovery.PlatformError
	if !errors.As(err, &platform) || platform.Code != "wechat_search_parse_failed" {
		t.Fatalf("unexpected parse error: %+v", err)
	}
}
