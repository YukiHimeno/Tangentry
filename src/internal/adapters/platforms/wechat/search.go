// Package wechat searches publicly available Sogou WeChat article results.
package wechat

import (
	"context"
	"crypto/sha256"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/andybalholm/cascadia"
	"golang.org/x/net/html"
	"golang.org/x/net/html/charset"
	"tangentry/internal/content"
	"tangentry/internal/discovery"
	"tangentry/internal/netpolicy"
)

const maxPage = 2 << 20

type Client struct{ HTTP *http.Client }

func failure(code, message string, restricted bool) error {
	return &discovery.PlatformError{Code: code, Message: message, Restricted: restricted}
}

func (c *Client) Search(ctx context.Context, query string) (discovery.Feed, error) {
	query = strings.TrimSpace(query)
	if query == "" || utf8.RuneCountInString(query) > 200 {
		return discovery.Feed{}, discovery.ErrInvalidQuery
	}
	u := url.URL{Scheme: "https", Host: "weixin.sogou.com", Path: "/weixin", RawQuery: url.Values{"type": {"2"}, "query": {query}}.Encode()}
	ctx, cancel := context.WithTimeout(ctx, 20*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, u.String(), nil)
	if err != nil {
		return discovery.Feed{}, failure("wechat_search_unavailable", "搜狗微信搜索暂时不可用。", false)
	}
	client := c.HTTP
	if client == nil {
		client = netpolicy.NewClient()
	}
	resp, err := client.Do(req)
	if err != nil {
		return discovery.Feed{}, failure("wechat_search_unavailable", "搜狗微信搜索暂时不可用。", false)
	}
	defer resp.Body.Close()
	if resp.StatusCode == http.StatusForbidden {
		return discovery.Feed{}, failure("wechat_search_forbidden", "搜狗拒绝了搜索请求，请稍后再试。", true)
	}
	if resp.StatusCode != http.StatusOK {
		return discovery.Feed{}, failure("wechat_search_unavailable", "搜狗微信搜索暂时不可用。", false)
	}
	if resp.Request != nil && resp.Request.URL != nil && (resp.Request.URL.Hostname() != "weixin.sogou.com" || strings.Contains(resp.Request.URL.Path, "antispider")) {
		return discovery.Feed{}, failure("wechat_search_verification", "搜狗要求验证，暂时无法获取搜索结果。", true)
	}
	raw, err := io.ReadAll(io.LimitReader(resp.Body, maxPage+1))
	if err != nil || len(raw) > maxPage {
		return discovery.Feed{}, failure("wechat_search_unavailable", "搜狗搜索响应无法读取。", false)
	}
	reader, err := charset.NewReader(strings.NewReader(string(raw)), resp.Header.Get("Content-Type"))
	if err != nil {
		return discovery.Feed{}, failure("wechat_search_parse_failed", "无法解析搜狗搜索结果。", false)
	}
	root, err := html.Parse(reader)
	if err != nil {
		return discovery.Feed{}, failure("wechat_search_parse_failed", "无法解析搜狗搜索结果。", false)
	}
	allText := text(root)
	if strings.Contains(allText, "访问过于频繁") || strings.Contains(allText, "请输入验证码") || strings.Contains(allText, "访问验证") || cascadia.Query(root, cascadia.MustCompile("#seccodeInput, #captcha")) != nil {
		return discovery.Feed{}, failure("wechat_search_verification", "搜狗要求验证，暂时无法获取搜索结果。", true)
	}
	feed := discovery.Feed{Items: []content.Item{}, Page: 1, SourceTitle: "搜狗微信搜索", Query: query}
	list := cascadia.Query(root, cascadia.MustCompile("ul.news-list"))
	if list == nil {
		if strings.Contains(allText, "没有找到相关的微信公众号文章") || strings.Contains(allText, "未找到相关结果") {
			return feed, nil
		}
		return discovery.Feed{}, failure("wechat_search_parse_failed", "搜狗搜索页面格式发生变化，无法解析结果。", false)
	}
	for _, row := range cascadia.QueryAll(list, cascadia.MustCompile("li")) {
		anchor := cascadia.Query(row, cascadia.MustCompile("h3 a"))
		if anchor == nil {
			continue
		}
		title := text(anchor)
		link := safeLink(attr(anchor, "href"))
		if title == "" || link == "" {
			continue
		}
		hash := sha256.Sum256([]byte(link))
		id := fmt.Sprintf("%x", hash[:16])
		item := content.Item{ID: "wechat:" + id, Platform: "wechat", PlatformID: id, Kind: "article", Title: title, URL: link}
		if node := cascadia.Query(row, cascadia.MustCompile(".txt-info")); node != nil {
			item.Description = text(node)
			item.PreviewText = item.Description
		}
		if node := cascadia.Query(row, cascadia.MustCompile(".account")); node != nil {
			item.Author = text(node)
		}
		if node := cascadia.Query(row, cascadia.MustCompile(".s-p")); node != nil {
			item.PublishedText = text(node)
		}
		feed.Items = append(feed.Items, item)
	}
	if len(feed.Items) == 0 && len(cascadia.QueryAll(list, cascadia.MustCompile("li"))) > 0 {
		return discovery.Feed{}, failure("wechat_search_parse_failed", "搜狗搜索页面格式发生变化，无法解析结果。", false)
	}
	feed.Total = len(feed.Items)
	feed.HasMore = cascadia.Query(root, cascadia.MustCompile("#sogou_next")) != nil
	return feed, nil
}

func attr(n *html.Node, key string) string {
	for _, a := range n.Attr {
		if a.Key == key {
			return a.Val
		}
	}
	return ""
}
func text(n *html.Node) string {
	if n == nil {
		return ""
	}
	var b strings.Builder
	var walk func(*html.Node)
	walk = func(n *html.Node) {
		if n.Type == html.ElementNode && (n.Data == "script" || n.Data == "style") {
			return
		}
		if n.Type == html.TextNode {
			b.WriteString(n.Data)
		}
		for child := n.FirstChild; child != nil; child = child.NextSibling {
			walk(child)
		}
	}
	walk(n)
	return strings.Join(strings.Fields(b.String()), " ")
}
func safeLink(raw string) string {
	base, _ := url.Parse("https://weixin.sogou.com/")
	u, err := url.Parse(strings.TrimSpace(raw))
	if err != nil {
		return ""
	}
	u = base.ResolveReference(u)
	if u.User != nil || (u.Scheme != "http" && u.Scheme != "https") {
		return ""
	}
	host := strings.ToLower(u.Hostname())
	if !((host == "weixin.sogou.com" && u.Path == "/link") || (host == "mp.weixin.qq.com" && (u.Path == "/s" || strings.HasPrefix(u.Path, "/s/")))) {
		return ""
	}
	safe, err := netpolicy.URL(u.String())
	if err != nil {
		return ""
	}
	return safe
}
