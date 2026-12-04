package httptransport

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"

	"tangentry/internal/content"
	"tangentry/internal/discovery"
)

func TestWechatSearchRoutePassesKeywordAndReturnsFeed(t *testing.T) {
	queries := make([]string, 0, 1)
	h := &discoveryHandler{
		browse: DiscoveryDependencies{WechatSearch: func(_ context.Context, query string) (discovery.Feed, error) {
			queries = append(queries, query)
			return discovery.Feed{Items: []content.Item{{ID: "wechat:1", Platform: "wechat", Kind: "article", Title: "结果"}}, Page: 1, Total: 1, Query: query}, nil
		}},
		browsing: make(chan struct{}, 1), importing: make(chan struct{}, 1),
	}
	mux := http.NewServeMux()
	mux.HandleFunc("GET /api/discovery/wechat/search", h.wechatSearch)
	recorder := httptest.NewRecorder()
	mux.ServeHTTP(recorder, httptest.NewRequest(http.MethodGet, "/api/discovery/wechat/search?q=%E4%BA%BA%E5%B7%A5%E6%99%BA%E8%83%BD", nil))
	if recorder.Code != http.StatusOK || len(queries) != 1 || queries[0] != "人工智能" {
		t.Fatalf("unexpected response %d queries=%v body=%s", recorder.Code, queries, recorder.Body.String())
	}
	var feed discovery.Feed
	if err := json.NewDecoder(recorder.Body).Decode(&feed); err != nil {
		t.Fatal(err)
	}
	if len(feed.Items) != 1 || feed.Items[0].Title != "结果" {
		t.Fatalf("unexpected feed: %+v", feed)
	}
}

func TestWechatSearchRouteRejectsPagingAndMissingService(t *testing.T) {
	h := &discoveryHandler{browse: DiscoveryDependencies{}, browsing: make(chan struct{}, 1), importing: make(chan struct{}, 1)}
	mux := http.NewServeMux()
	mux.HandleFunc("GET /api/discovery/wechat/search", h.wechatSearch)
	for target, status := range map[string]int{
		"/api/discovery/wechat/search?q=AI":        http.StatusBadGateway,
		"/api/discovery/wechat/search?q=AI&page=2": http.StatusBadRequest,
	} {
		recorder := httptest.NewRecorder()
		mux.ServeHTTP(recorder, httptest.NewRequest(http.MethodGet, target, nil))
		if recorder.Code != status {
			t.Fatalf("%s: expected %d, got %d %s", target, status, recorder.Code, recorder.Body.String())
		}
	}
}
