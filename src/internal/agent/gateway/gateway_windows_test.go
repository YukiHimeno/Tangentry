package gateway

import (
	"errors"
	"os"
	"path/filepath"
	"testing"

	"tangentry/internal/agent"
)

func TestWindowsGatewayDisabledWithoutFilesystemChanges(t *testing.T) {
	root := t.TempDir()
	dataDir := filepath.Join(root, "missing")
	g, err := StartWithScopes(agent.New(gatewayProvider{}, gatewayRepo{}), dataDir, nil)
	if g != nil || !errors.Is(err, errWindowsGatewayUnsupported) {
		t.Fatalf("StartWithScopes = %v, %v; want disabled", g, err)
	}
	if _, err := os.Stat(dataDir); !os.IsNotExist(err) {
		t.Fatalf("data directory created or inaccessible: %v", err)
	}

	path := filepath.Join(root, "connection.json")
	if err := atomicSecretFile(path, []byte("secret")); !errors.Is(err, errWindowsGatewayUnsupported) {
		t.Fatalf("atomicSecretFile error = %v; want disabled", err)
	}
	entries, err := os.ReadDir(root)
	if err != nil || len(entries) != 0 {
		t.Fatalf("unexpected files after disabled write: %v, %v", entries, err)
	}
}

func TestWindowsReadConnectionAlwaysDisabled(t *testing.T) {
	path := filepath.Join(t.TempDir(), "connection.json")
	if err := os.WriteFile(path, []byte(`{"endpoint":"http://127.0.0.1:1234","token":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","version":"1","expiresAt":9999999999}`), 0600); err != nil {
		t.Fatal(err)
	}
	connection, err := ReadConnection(path)
	if connection.Token != "" || !errors.Is(err, errWindowsGatewayUnsupported) {
		t.Fatalf("ReadConnection returned a connection or wrong error: %v", err)
	}
}
