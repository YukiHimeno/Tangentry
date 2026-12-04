// Package zhihu reads Zhihu's recommendation and hot-list APIs.
// It stays read-only and can use optional browser credentials.
package zhihu

import (
	"context"
	"encoding/json"
	"html"
	"io"
	"net/http"
	"net/url"
	"regexp"
	"strings"
	"sync"
	"unicode/utf8"

	"tangentry/internal/content"
	"tangentry/internal/discovery"
)

const (
	recommendEndpoint = "https://api.zhihu.com/topstory/recommend?limit=10"
	hotListEndpoint   = "https://api.zhihu.com/topstory/hot-lists/total?limit=30"
	userAgent         = "com.zhihu.android/8.0.0 (Android 10; Pixel 3)"
	maxResponseBytes  = 4 << 20
)

var numericID = regexp.MustCompile(`^[1-9][0-9]{0,19}$`)
var htmlTag = regexp.MustCompile(`<[^>]{1,80}>`)
var questionPath = regexp.MustCompile(`^/question/([1-9][0-9]{0,19})/?$`)

type Client struct {
	HTTP      *http.Client
	Cookie    func(string) string
	UserAgent func(string) string
}

// Recommendations merges the answer/article recommendation feed with the
// current hot-list questions. Either endpoint can fail without losing the other.
func (c *Client) Recommendations(ctx context.Context, page int) (discovery.Feed, error) {
	if page < 1 || page > 10000 {
		return discovery.Feed{}, discovery.ErrInvalidQuery
	}
	if err := ctx.Err(); err != nil {
		return discovery.Feed{}, err
	}
	type result struct {
		index int
		items []content.Item
		err   error
	}
	results := make(chan result, 2)
	var wg sync.WaitGroup
	fetch := func(index int, endpoint string, parse func([]byte) []content.Item) {
		defer wg.Done()
		raw, err := c.read(ctx, endpoint)
		if err != nil {
			results <- result{index: index, err: err}
			return
		}
		results <- result{index: index, items: parse(raw)}
	}
	wg.Add(2)
	go fetch(0, recommendEndpoint, parseRecommendations)
	go fetch(1, hotListEndpoint, parseHotList)
	wg.Wait()
	close(results)

	collected := [2]result{}
	for value := range results {
		collected[value.index] = value
	}
	items := make([]content.Item, 0, 40)
	seen := make(map[string]bool)
	var firstErr error
	failures := 0
	for _, result := range collected {
		if result.err != nil {
			if firstErr == nil {
				firstErr = result.err
			}
			failures++
			continue
		}
		for _, item := range result.items {
			if seen[item.ID] || content.Validate(item) != nil {
				continue
			}
			seen[item.ID] = true
			items = append(items, item)
		}
	}
	if len(items) == 0 && failures == 2 {
		if firstErr != nil {
			return discovery.Feed{}, firstErr
		}
		return discovery.Feed{}, discovery.ErrUnavailable
	}
	return discovery.Feed{Items: items, Page: page, Total: len(items), HasMore: false, SourceTitle: "知乎推荐 · 热榜"}, nil
}

func (c *Client) read(ctx context.Context, endpoint string) ([]byte, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, endpoint, nil)
	if err != nil {
		return nil, discovery.ErrUnavailable
	}
	req.Header.Set("User-Agent", userAgent)
	if c.Cookie != nil {
		if cookie := c.Cookie(endpoint); cookie != "" {
			req.Header.Set("Cookie", cookie)
			if c.UserAgent != nil {
				if ua := c.UserAgent(endpoint); ua != "" {
					req.Header.Set("User-Agent", ua)
				}
			}
		}
	}
	req.Header.Set("Accept", "application/json")
	req.Header.Set("x-api-version", "3.0.76")
	req.Header.Set("x-app-version", "8.0.0")
	req.Header.Set("x-app-za", "OS=Android&OSVersion=10")
	client := c.HTTP
	if client == nil {
		client = http.DefaultClient
	}
	if req.Header.Get("Cookie") != "" {
		// A redirect could change the cookie's domain or path. Do not replay the
		// explicitly scoped header on a redirect.
		copy := *client
		copy.CheckRedirect = func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }
		client = &copy
	}
	res, err := client.Do(req)
	if err != nil {
		if ctx.Err() != nil {
			return nil, ctx.Err()
		}
		return nil, &discovery.PlatformError{Message: "知乎暂时无法连接，请检查网络后重试。"}
	}
	defer res.Body.Close()
	if res.StatusCode == http.StatusUnauthorized || res.StatusCode == http.StatusForbidden {
		return nil, &discovery.PlatformError{Message: "知乎接口暂时要求登录或验证，请稍后重试。", Restricted: true}
	}
	if res.StatusCode != http.StatusOK {
		return nil, discovery.ErrUnavailable
	}
	raw, err := io.ReadAll(io.LimitReader(res.Body, maxResponseBytes+1))
	if err != nil || len(raw) == 0 || len(raw) > maxResponseBytes {
		return nil, discovery.ErrUnavailable
	}
	var envelope struct {
		Error *struct {
			Message string `json:"message"`
		} `json:"error"`
	}
	if json.Unmarshal(raw, &envelope) == nil && envelope.Error != nil {
		return nil, &discovery.PlatformError{Message: "知乎接口暂时不可用，请稍后重试。"}
	}
	return raw, nil
}

func parseRecommendations(raw []byte) []content.Item {
	var root struct {
		Data   []json.RawMessage `json:"data"`
		DataV1 []json.RawMessage `json:"dataV1"`
	}
	if json.Unmarshal(raw, &root) != nil {
		return nil
	}
	entries := root.Data
	if len(entries) == 0 {
		entries = root.DataV1
	}
	items := make([]content.Item, 0, len(entries))
	for _, entry := range entries {
		var wrapper struct {
			Target json.RawMessage `json:"target"`
		}
		if json.Unmarshal(entry, &wrapper) != nil || len(wrapper.Target) == 0 {
			continue
		}
		var target recommendTarget
		if json.Unmarshal(wrapper.Target, &target) != nil {
			continue
		}
		switch target.Type {
		case "answer":
			if item, ok := answerItem(target); ok {
				items = append(items, item)
			}
		case "article":
			if item, ok := articleItem(target); ok {
				items = append(items, item)
			}
		}
	}
	return items
}

type recommendTarget struct {
	Type         string            `json:"type"`
	ID           json.RawMessage   `json:"id"`
	Title        string            `json:"title"`
	Excerpt      string            `json:"excerpt"`
	ExcerptNew   string            `json:"excerpt_new"`
	Thumbnail    string            `json:"thumbnail"`
	CreatedTime  int64             `json:"created_time"`
	CommentCount int               `json:"comment_count"`
	VoteupCount  int               `json:"voteup_count"`
	VisitedCount int64             `json:"visited_count"`
	Author       recommendAuthor   `json:"author"`
	Question     recommendQuestion `json:"question"`
	Thumbnails   []string          `json:"thumbnails"`
}

type recommendAuthor struct {
	ID        string `json:"id"`
	Name      string `json:"name"`
	AvatarURL string `json:"avatar_url"`
}

type recommendQuestion struct {
	ID    json.RawMessage `json:"id"`
	Title string          `json:"title"`
}

func answerItem(target recommendTarget) (content.Item, bool) {
	id := rawID(target.ID)
	questionID := rawID(target.Question.ID)
	title := plainText(target.Question.Title)
	if id == "" || questionID == "" || title == "" {
		return content.Item{}, false
	}
	description := firstText(target.Excerpt, target.ExcerptNew)
	item := content.Item{
		ID: "zhihu:answer:" + id, Platform: "zhihu", PlatformID: "answer:" + id,
		Kind: "article", Title: clip(title, 1900), Author: plainText(target.Author.Name),
		AuthorID: target.Author.ID, AuthorAvatarURL: imageURL(target.Author.AvatarURL),
		URL:          "https://www.zhihu.com/question/" + questionID + "/answer/" + id,
		ThumbnailURL: imageURL(firstText(target.Thumbnail, firstString(target.Thumbnails))),
		Description:  clip(plainText(description), 19000), PublishedAt: target.CreatedTime,
		ReplyCount: target.CommentCount, LikeCount: target.VoteupCount, ViewCount: target.VisitedCount,
	}
	return item, true
}

func articleItem(target recommendTarget) (content.Item, bool) {
	id := rawID(target.ID)
	title := plainText(target.Title)
	if id == "" || title == "" {
		return content.Item{}, false
	}
	item := content.Item{
		ID: "zhihu:article:" + id, Platform: "zhihu", PlatformID: "article:" + id,
		Kind: "article", Title: clip(title, 1900), Author: plainText(target.Author.Name),
		AuthorID: target.Author.ID, AuthorAvatarURL: imageURL(target.Author.AvatarURL),
		URL:          "https://zhuanlan.zhihu.com/p/" + id,
		ThumbnailURL: imageURL(firstText(target.Thumbnail, firstString(target.Thumbnails))),
		Description:  clip(plainText(firstText(target.Excerpt, target.ExcerptNew)), 19000),
		PublishedAt:  target.CreatedTime, ReplyCount: target.CommentCount,
		LikeCount: target.VoteupCount, ViewCount: target.VisitedCount,
	}
	return item, true
}

func parseHotList(raw []byte) []content.Item {
	var root struct {
		Data []struct {
			FeedSpecific struct {
				AnswerCount int `json:"answer_count"`
			} `json:"feed_specific"`
			Target struct {
				TitleArea struct {
					Text string `json:"text"`
				} `json:"title_area"`
				ExcerptArea struct {
					Text string `json:"text"`
				} `json:"excerpt_area"`
				ImageArea struct {
					URL string `json:"url"`
				} `json:"image_area"`
				Link struct {
					URL string `json:"url"`
				} `json:"link"`
			} `json:"target"`
		} `json:"data"`
	}
	if json.Unmarshal(raw, &root) != nil {
		return nil
	}
	items := make([]content.Item, 0, len(root.Data))
	for _, entry := range root.Data {
		title := plainText(entry.Target.TitleArea.Text)
		link, err := url.Parse(strings.TrimSpace(entry.Target.Link.URL))
		if title == "" || err != nil || link.Scheme != "https" || link.Hostname() != "www.zhihu.com" {
			continue
		}
		match := questionPath.FindStringSubmatch(link.Path)
		if len(match) != 2 {
			continue
		}
		id := match[1]
		item := content.Item{
			ID: "zhihu:question:" + id, Platform: "zhihu", PlatformID: "question:" + id,
			Kind: "article", Title: clip(title, 1900),
			URL:          "https://www.zhihu.com/question/" + id,
			ThumbnailURL: imageURL(entry.Target.ImageArea.URL),
			Description:  clip(plainText(entry.Target.ExcerptArea.Text), 19000),
			ReplyCount:   entry.FeedSpecific.AnswerCount,
		}
		items = append(items, item)
	}
	return items
}

func rawID(raw json.RawMessage) string {
	value := strings.Trim(strings.TrimSpace(string(raw)), `"`)
	if numericID.MatchString(value) {
		return value
	}
	return ""
}

func firstText(values ...string) string {
	for _, value := range values {
		if strings.TrimSpace(value) != "" {
			return value
		}
	}
	return ""
}

func firstString(values []string) string {
	for _, value := range values {
		if strings.TrimSpace(value) != "" {
			return value
		}
	}
	return ""
}

func plainText(raw string) string {
	value := html.UnescapeString(strings.TrimSpace(raw))
	value = strings.ReplaceAll(value, "<br>", "\n")
	value = strings.ReplaceAll(value, "<br/>", "\n")
	value = strings.ReplaceAll(value, "<br />", "\n")
	value = htmlTag.ReplaceAllString(value, "")
	return strings.TrimSpace(value)
}

func clip(value string, limit int) string {
	if len(value) <= limit {
		return value
	}
	value = value[:limit]
	for len(value) > 0 && !utf8.ValidString(value) {
		value = value[:len(value)-1]
	}
	return value
}

func imageURL(raw string) string {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return ""
	}
	u, err := url.Parse(raw)
	if err != nil || u.User != nil || u.Hostname() == "" || (u.Scheme != "http" && u.Scheme != "https") {
		return ""
	}
	host := strings.ToLower(u.Hostname())
	if host != "zhimg.com" && !strings.HasSuffix(host, ".zhimg.com") {
		return ""
	}
	u.Scheme = "https"
	return u.String()
}
