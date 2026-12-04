package articles

import (
	"bytes"
	"context"
	"net/url"
	"strings"

	"golang.org/x/net/html"
	"tangentry/internal/articles"
	"tangentry/internal/discovery"
	"tangentry/internal/netpolicy"
)

// FetchWechat reads the server-rendered body of a public WeChat article.
func (e *Extractor) FetchWechat(ctx context.Context, raw string) (articles.Document, error) {
	canonical, err := netpolicy.URL(raw)
	if err != nil {
		return articles.Document{}, discovery.ErrInvalidQuery
	}
	u, err := url.Parse(canonical)
	if err != nil || !strings.EqualFold(u.Hostname(), "mp.weixin.qq.com") || (u.Path != "/s" && !strings.HasPrefix(u.Path, "/s/")) || u.Path == "/s/" {
		return articles.Document{}, discovery.ErrInvalidQuery
	}
	page, err := e.fetch(ctx, canonical)
	if err != nil {
		return articles.Document{}, err
	}
	final, err := url.Parse(page.finalURL)
	if err != nil || !strings.EqualFold(final.Hostname(), "mp.weixin.qq.com") {
		return articles.Document{}, failure("微信文章跳转到其他网站，无法读取正文。")
	}
	root, err := html.Parse(bytes.NewReader(page.decoded))
	if err != nil {
		return articles.Document{}, articles.ErrUnavailable
	}
	var body *html.Node
	var title, author string
	var text func(*html.Node) string
	text = func(n *html.Node) string {
		if n.Type == html.TextNode {
			return n.Data
		}
		var b strings.Builder
		for c := n.FirstChild; c != nil; c = c.NextSibling {
			b.WriteString(text(c))
		}
		return b.String()
	}
	var walk func(*html.Node)
	walk = func(n *html.Node) {
		if n.Type == html.ElementNode {
			attrs := map[string]string{}
			for _, a := range n.Attr {
				attrs[a.Key] = a.Val
			}
			switch attrs["id"] {
			case "js_content":
				body = n
			case "activity-name":
				if value := clean(text(n), false); value != "" {
					title = value
				}
			case "js_name":
				author = clean(text(n), false)
			}
			if n.Data == "meta" && attrs["property"] == "og:title" && title == "" {
				title = clean(attrs["content"], false)
			}
		}
		for c := n.FirstChild; c != nil; c = c.NextSibling {
			walk(c)
		}
	}
	walk(root)
	if err := ctx.Err(); err != nil {
		return articles.Document{}, err
	}
	if body == nil || title == "" {
		return articles.Document{}, failure("未能读取微信文章正文，文章可能已删除、需要验证或限制访问；请在微信中打开原链接。")
	}
	doc := articles.Document{SourceURL: canonical, Title: title, Byline: author, Blocks: blocks(body, page.finalURL)}
	if err := articles.Prepare(&doc); err != nil {
		return articles.Document{}, failure("微信文章没有可读取的正文，可能需要验证或已被删除；请在微信中打开原链接。")
	}
	return doc, nil
}
