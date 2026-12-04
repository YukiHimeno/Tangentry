//go:build windows

package app

import (
	"os"
	"path/filepath"
	"testing"
)

func TestWindowsDoesNotRestoreUnverifiedAgentSettings(t *testing.T) {
	root := t.TempDir()
	dir := filepath.Join(root, "agent")
	if err := os.Mkdir(dir, 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "settings.json"), []byte(`{"enabled":true,"scopes":["agent:write"]}`), 0600); err != nil {
		t.Fatal(err)
	}
	application := &Application{dataDir: root}
	if err := application.startConfiguredAgentGateway(); err != nil {
		t.Fatal(err)
	}
	if application.agentGateway != nil {
		t.Fatal("Windows restored gateway from settings without verifying their ACL")
	}
	if _, err := os.Stat(filepath.Join(dir, "connection.json")); !os.IsNotExist(err) {
		t.Fatalf("unexpected connection file: %v", err)
	}
}
