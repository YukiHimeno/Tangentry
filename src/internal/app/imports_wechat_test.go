package app

import (
	"context"
	"strings"
	"testing"
	"unicode/utf8"

	"tangentry/internal/articles"
	"tangentry/internal/content"
)

type wechatFixture struct{ doc articles.Document }

func (f wechatFixture) FetchWechat(_ context.Context, raw string) (articles.Document, error) {
	d := f.doc
	d.SourceURL = raw
	return d, nil
}

func TestWechatImportIdentityAndLongBlocks(t *testing.T) {
	text := strings.Repeat("中文😀a", 5000)
	importer := contentImporter{wechat: wechatFixture{articles.Document{Title: "文章", Text: text, Blocks: []content.ArticleBlock{{Kind: "paragraph", Text: text}, {Kind: "image", URL: "https://example.com/image"}}}}}
	firstURL := "https://mp.weixin.qq.com/s?__biz=abc&mid=123&idx=1&scene=1"
	first, err := importer.importItem(context.Background(), "wechat", firstURL)
	if err != nil {
		t.Fatal(err)
	}
	second, err := importer.importItem(context.Background(), "wechat", "https://mp.weixin.qq.com/s?idx=1&mid=123&__biz=abc&scene=2")
	if err != nil || first.ID != second.ID || first.URL != firstURL {
		t.Fatalf("identity or source URL: %+v %+v %v", first, second, err)
	}
	other, err := importer.importItem(context.Background(), "wechat", "https://mp.weixin.qq.com/s?idx=2&mid=123&__biz=abc")
	if err != nil || other.ID == first.ID {
		t.Fatal("different article merged", err)
	}
	var chunks strings.Builder
	for _, block := range first.ArticleBlocks {
		if block.Kind == "paragraph" {
			if len(block.Text) > 20000 || !utf8.ValidString(block.Text) {
				t.Fatal("invalid split")
			}
			chunks.WriteString(block.Text)
		}
	}
	if chunks.String() != text || first.ArticleBlocks[len(first.ArticleBlocks)-1].Kind != "image" {
		t.Fatal("split changed order or text")
	}
	if wechatIdentity("https://mp.weixin.qq.com/s/token?x=1") == wechatIdentity("https://mp.weixin.qq.com/s/token?x=2") {
		t.Fatal("opaque URLs merged")
	}
}
