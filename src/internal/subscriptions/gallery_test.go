package subscriptions_test

import (
	"context"
	"path/filepath"
	"tangentry/internal/adapters/feeds"
	"tangentry/internal/adapters/sqlite"
	"tangentry/internal/content"
	"tangentry/internal/discovery"
	"tangentry/internal/subscriptions"
	"testing"
)

func TestWechatRSSRefreshFeedsDiscovery(t *testing.T) {
	ctx := context.Background()
	store, err := sqlite.Open(filepath.Join(t.TempDir(), "wechat.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer store.Close()
	const address = "https://example.com/wechat.xml"
	body := `<rss version="2.0"><channel><title>公众号</title><link>https://example.com</link><description>updates</description><item><title>微信文章</title><link>https://mp.weixin.qq.com/s/article</link><guid>article-1</guid><description>摘要</description></item><item><title>其他文章</title><link>https://example.com/other</link><guid>other</guid></item></channel></rss>`
	service := subscriptions.NewService(store, nil, subscriptions.WithConditionalFeeds(func(_ context.Context, raw string, _ subscriptions.Validators) (subscriptions.ConditionalResult, error) {
		feed, err := feeds.Parse([]byte(body), raw)
		return subscriptions.ConditionalResult{Snapshot: subscriptions.Snapshot{Items: feed.Items, Title: feed.SourceTitle, Total: feed.Total}}, err
	}))
	defer service.Close()
	source, _, err := service.Create(ctx, subscriptions.Input{Type: "rss", Query: address})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := service.Update(ctx, source.ID); err != nil {
		t.Fatal(err)
	}
	batch := discovery.NewBatchService(nil, service.Gallery, nil)
	for _, request := range []discovery.BatchRequest{{Source: "wechat"}, {}} {
		result, err := batch.Create(ctx, request)
		if err != nil {
			t.Fatal(err)
		}
		found := false
		for _, entry := range result.Items {
			if entry.Item.Title == "微信文章" {
				found = true
			}
			if request.Source == "wechat" && entry.Item.Title != "微信文章" {
				t.Fatalf("unexpected item: %+v", entry)
			}
		}
		if !found {
			t.Fatalf("missing WeChat article for source %q: %+v", request.Source, result)
		}
	}
}

func TestGalleryUsesMixedSnapshotsWithoutFetchingOrCollecting(t *testing.T) {
	store, err := sqlite.Open(filepath.Join(t.TempDir(), "gallery.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer store.Close()
	ctx := context.Background()
	calls := 0
	service := subscriptions.NewService(store, func(context.Context, string) (subscriptions.Snapshot, error) {
		calls++
		t.Error("gallery fetched remote content")
		return subscriptions.Snapshot{}, nil
	})
	source, _, err := service.Create(ctx, subscriptions.Input{Type: "rss", Query: "https://example.com/feed"})
	if err != nil {
		t.Fatal(err)
	}
	unupdated, _, _ := service.Create(ctx, subscriptions.Input{Type: "rss", Query: "https://example.com/unupdated"})
	_ = unupdated
	items := []content.Item{}
	for i, kind := range []string{"audio", "article", "video", "pdf", "image"} {
		id := feeds.Hash(kind)
		items = append(items, content.Item{ID: "rss:" + id, Platform: "rss", PlatformID: id, Kind: kind, Title: kind, URL: "https://example.com/" + kind, PublishedAt: int64(i + 1)})
	}
	if _, err := store.UpdateSubscription(ctx, source.ID, subscriptions.Snapshot{Items: items, Total: 5}, 100); err != nil {
		t.Fatal(err)
	}
	feed, err := service.Gallery(ctx)
	if err != nil || len(feed.Items) != 5 || calls != 0 || feed.Items[0].Kind != "image" || feed.Items[4].Kind != "audio" {
		t.Fatal(feed, err, calls)
	}
	if library, _ := store.List(ctx); len(library) != 0 {
		t.Fatal("gallery collected content")
	}
	if err := service.Delete(ctx, source.ID); err != nil {
		t.Fatal(err)
	}
	feed, err = service.Gallery(ctx)
	if err != nil || len(feed.Items) != 0 {
		t.Fatal("removed source remains in gallery", feed, err)
	}
}
