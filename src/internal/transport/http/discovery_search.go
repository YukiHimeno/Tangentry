package httptransport

import (
	"net/http"
	"strconv"

	"tangentry/internal/discovery"
)

func (h *discoveryHandler) wechatSearch(w http.ResponseWriter, r *http.Request) {
	if r.URL.Query().Get("page") != "" && r.URL.Query().Get("page") != "1" {
		fail(w, discovery.ErrInvalidQuery)
		return
	}
	if h.browse.WechatSearch == nil {
		fail(w, discovery.ErrUnavailable)
		return
	}
	select {
	case h.browsing <- struct{}{}:
		defer func() { <-h.browsing }()
	default:
		write(w, 429, apiError{"source_busy", "已有内容正在获取，请稍后重试。"})
		return
	}
	feed, err := h.browse.WechatSearch(r.Context(), r.URL.Query().Get("q"))
	if err != nil {
		fail(w, err)
		return
	}
	write(w, http.StatusOK, feed)
}

func (h *discoveryHandler) search(w http.ResponseWriter, r *http.Request) {
	page := 1
	if raw := r.URL.Query().Get("page"); raw != "" {
		parsed, err := strconv.Atoi(raw)
		if err != nil {
			fail(w, discovery.ErrInvalidQuery)
			return
		}
		page = parsed
	}
	feed, err := h.browse.Search.Search(r.Context(), r.URL.Query().Get("q"), page)
	if err != nil {
		fail(w, err)
		return
	}
	write(w, http.StatusOK, feed)
}
