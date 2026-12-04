package main

import (
	"os"
	"path/filepath"

	"github.com/egoist/mygo"

	"tangentry/internal/desktop"
)

func openDesktopLog() (*os.File, error) {
	logDir, err := mygo.App.Path(mygo.PathLogs)
	if err != nil {
		return nil, err
	}
	return os.OpenFile(filepath.Join(logDir, "desktop.log"), os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0600)
}

func configureDesktopRuntime() (string, error) {
	dataDir, err := mygo.App.Path(mygo.PathUserData)
	if err != nil {
		return "", err
	}
	if legacy := legacyUserDataDir(dataDir); legacy != "" {
		mygo.App.SetPath(mygo.PathUserData, legacy)
		dataDir = legacy
	}
	resources, err := mygo.App.Path(mygo.PathResources)
	if err != nil {
		return "", err
	}
	if err := desktop.ConfigureRuntime(resources, dataDir); err != nil {
		return "", err
	}
	return dataDir, nil
}

// Older builds stored data under the pre-rename application name. Keep using
// that directory when the new one is still empty so an upgrade does not look
// like a fresh install.
func legacyUserDataDir(dataDir string) string {
	legacy := filepath.Join(filepath.Dir(dataDir), "Tangentry")
	if legacy == dataDir {
		return ""
	}
	if entries, err := os.ReadDir(dataDir); err != nil || len(entries) > 0 {
		return ""
	}
	if info, err := os.Stat(legacy); err != nil || !info.IsDir() {
		return ""
	}
	return legacy
}
