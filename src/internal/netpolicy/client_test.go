package netpolicy

import (
	"context"
	"net/http"
	"net/http/httptest"
	"net/netip"
	"net/url"
	"strings"
	"testing"
	"time"
)

func TestFakeIPForDomainNames(t *testing.T) {
	tests := []struct {
		host string
		ips  []string
		want bool
	}{
		{"www.youtube.com", []string{"198.18.0.1"}, true},
		{"WWW.YOUTUBE.COM.", []string{"198.19.255.254"}, true},
		{"www.zhihu.com", []string{"::ffff:198.18.0.1"}, true},
		{"example.com", []string{"198.18.0.1"}, true},
		{"cdn.example.com", []string{"198.18.0.1"}, true},
		{"198.18.0.1", []string{"198.18.0.1"}, false},
		{"www.youtube.com", []string{"198.18.0.1", "127.0.0.1"}, false},
		{"www.youtube.com", []string{"192.168.1.1"}, false},
		{"example.com", []string{"1.1.1.1"}, true},
		{"www.youtube.com", nil, false},
	}
	for _, tt := range tests {
		t.Run(tt.host+"/"+strings.Join(tt.ips, ","), func(t *testing.T) {
			var ips []netip.Addr
			for _, ip := range tt.ips {
				ips = append(ips, netip.MustParseAddr(ip))
			}
			if got := allowedDestination(tt.host, ips); got != tt.want {
				t.Errorf("allowedDestination(%q, %v) = %v, want %v", tt.host, tt.ips, got, tt.want)
			}
		})
	}
}

func TestConfiguredProxyHandlesFakeIPAndRejectsPrivateDestinations(t *testing.T) {
	calls := 0
	proxy := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls++
		if r.URL.Hostname() == "redirect.example" {
			http.Redirect(w, r, "http://internal.example/", http.StatusFound)
			return
		}
		w.WriteHeader(http.StatusNoContent)
	}))
	defer proxy.Close()
	proxyURL, err := url.Parse(proxy.URL)
	if err != nil {
		t.Fatal(err)
	}
	client := NewClient()
	transport := client.Transport.(*proxyTransport)
	transport.selectProxy = func(*http.Request) (*url.URL, error) { return proxyURL, nil }
	transport.lookup = func(_ context.Context, _, host string) ([]netip.Addr, error) {
		switch host {
		case "internal.example":
			return []netip.Addr{netip.MustParseAddr("192.168.1.1")}, nil
		case "127.0.0.1":
			return []netip.Addr{netip.MustParseAddr(host)}, nil
		default:
			return []netip.Addr{netip.MustParseAddr("198.18.0.1")}, nil
		}
	}
	resp, err := client.Get("http://feed.example/")
	if err != nil {
		t.Fatal(err)
	}
	resp.Body.Close()
	if resp.StatusCode != http.StatusNoContent || calls != 1 {
		t.Fatalf("unexpected proxy response: %d, calls: %d", resp.StatusCode, calls)
	}
	for _, target := range []string{"http://internal.example/", "http://127.0.0.1/", "http://198.18.0.1/", "http://redirect.example/"} {
		resp, err := client.Get(target)
		if err == nil {
			resp.Body.Close()
			t.Errorf("accepted %s", target)
		}
	}
	if calls != 2 {
		t.Fatalf("private target reached proxy; calls = %d", calls)
	}
}

func TestPublicFetchRejectsPrivateNetworks(t *testing.T) {
	for _, raw := range []string{"127.0.0.1", "::1", "::ffff:127.0.0.1", "10.0.0.1", "169.254.169.254", "192.168.1.1", "100.100.100.200", "2001:db8::1", "64:ff9b::7f00:1"} {
		if public(netip.MustParseAddr(raw)) {
			t.Fatal("private accepted", raw)
		}
	}
	if !public(netip.MustParseAddr("1.1.1.1")) {
		t.Fatal("public rejected")
	}
	ctx, cancel := context.WithTimeout(context.Background(), time.Second)
	defer cancel()
	req, _ := http.NewRequestWithContext(ctx, "GET", "http://127.0.0.1", nil)
	if res, err := NewClient().Do(req); err == nil {
		res.Body.Close()
		t.Fatal("network boundary allowed local host")
	}
}
