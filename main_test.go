package main

import (
	"context"
	"errors"
	"io"
	"log/slog"
	"path/filepath"
	"strings"
	"testing"
	"testing/fstest"

	"github.com/vrajeshshah/payvault/internal/appinfo"
	"github.com/vrajeshshah/payvault/internal/database"
	"github.com/vrajeshshah/payvault/internal/settings"
	"github.com/wailsapp/wails/v3/pkg/application"
)

func testLogger() *slog.Logger {
	return slog.New(slog.NewTextHandler(io.Discard, nil))
}

func TestRunWithSuccessAndFailures(t *testing.T) {
	ctx := context.Background()
	logger := testLogger()
	dbPath := filepath.Join(t.TempDir(), "payvault.db")

	var started bool
	err := runWith(
		ctx,
		logger,
		func() (string, error) { return dbPath, nil },
		func(opts application.Options, winOpts application.WebviewWindowOptions) error {
			started = true
			if opts.Name != appinfo.Name || len(opts.Services) != 1 || opts.OnShutdown == nil {
				t.Fatalf("unexpected app options: %+v", opts)
			}
			if winOpts.Title != appinfo.Name || winOpts.Width != 1120 || winOpts.Height != 720 {
				t.Fatalf("unexpected window options: %+v", winOpts)
			}
			opts.OnShutdown()
			return nil
		},
	)
	if err != nil || !started {
		t.Fatalf("runWith() err=%v, started=%v", err, started)
	}

	sentinel := errors.New("config dir unavailable")
	err = runWith(ctx, logger, func() (string, error) { return "", sentinel }, startDesktopApp)
	if !errors.Is(err, sentinel) {
		t.Fatalf("expected sentinel error, got %v", err)
	}

	err = runWith(ctx, logger, func() (string, error) { return "", nil }, startDesktopApp)
	if !errors.Is(err, database.ErrEmptyPath) {
		t.Fatalf("expected ErrEmptyPath, got %v", err)
	}
}

func TestInitAppServiceAndShutdown(t *testing.T) {
	ctx := context.Background()
	dbPath := filepath.Join(t.TempDir(), "payvault.db")
	logger := testLogger()

	svc, err := initAppService(ctx, dbPath, logger)
	if err != nil {
		t.Fatalf("initAppService() error = %v", err)
	}
	info, err := svc.GetAppInfo(ctx)
	if err != nil {
		t.Fatalf("GetAppInfo() error = %v", err)
	}
	if info.Version != appinfo.Version || info.SchemaVersion != 1 || info.Theme != "dark" {
		t.Fatalf("unexpected AppInfo: %+v", info)
	}

	shutdownService(svc, logger)
	if _, err := svc.GetTheme(ctx); err == nil {
		t.Fatalf("expected GetTheme after shutdown to fail")
	}
	// Idempotent second shutdown must not panic.
	shutdownService(svc, logger)
}

func TestCloseDB(t *testing.T) {
	ctx := context.Background()
	dbPath := filepath.Join(t.TempDir(), "close.db")
	logger := testLogger()

	db, err := database.Open(ctx, dbPath, logger)
	if err != nil {
		t.Fatalf("database.Open() error = %v", err)
	}
	closeDB(db, logger, "test close")
	if err := db.SQL().PingContext(ctx); err == nil {
		t.Fatalf("expected ping after closeDB to fail")
	}
}

func TestDesktopAPI(t *testing.T) {
	ctx := context.Background()
	dbPath := filepath.Join(t.TempDir(), "desktop-api.db")
	logger := testLogger()

	svc, err := initAppService(ctx, dbPath, logger)
	if err != nil {
		t.Fatalf("initAppService() error = %v", err)
	}
	t.Cleanup(func() {
		shutdownService(svc, logger)
	})

	api := &DesktopAPI{svc: svc}
	info, err := api.GetAppInfo(ctx)
	if err != nil {
		t.Fatalf("DesktopAPI.GetAppInfo() error = %v", err)
	}
	if info.Version != appinfo.Version || info.SchemaVersion != 1 || info.Theme != settings.ThemeDark {
		t.Fatalf("unexpected DesktopAPI AppInfo: %+v", info)
	}

	theme, err := api.GetTheme(ctx)
	if err != nil || theme != settings.ThemeDark {
		t.Fatalf("DesktopAPI.GetTheme() = %q, err=%v; want dark", theme, err)
	}

	if err := api.SetTheme(ctx, settings.ThemeLight); err != nil {
		t.Fatalf("DesktopAPI.SetTheme(light) error = %v", err)
	}
	theme, err = api.GetTheme(ctx)
	if err != nil || theme != settings.ThemeLight {
		t.Fatalf("DesktopAPI.GetTheme() after SetTheme(light) = %q, err=%v; want light", theme, err)
	}
	if err := api.SetTheme(ctx, "invalid"); !errors.Is(err, settings.ErrInvalidTheme) {
		t.Fatalf("DesktopAPI.SetTheme(invalid) err = %v, want ErrInvalidTheme", err)
	}
}

func TestEmbeddedFrontend(t *testing.T) {
	distFS, err := embeddedFrontend(assets)
	if err != nil {
		t.Fatalf("embeddedFrontend(assets) error = %v", err)
	}
	indexFile, err := distFS.Open("index.html")
	if err != nil {
		t.Fatalf("open embedded index.html error = %v", err)
	}
	defer func() { _ = indexFile.Close() }()
	htmlBytes, err := io.ReadAll(indexFile)
	if err != nil {
		t.Fatalf("read embedded index.html error = %v", err)
	}
	html := string(htmlBytes)
	if len(html) == 0 || !strings.Contains(html, `<div id="app">`) {
		t.Fatalf("embedded index.html missing expected shell markup: %q", html)
	}

	mockFS := fstest.MapFS{
		"frontend/dist/index.html": &fstest.MapFile{Data: []byte("<!doctype html>")},
	}
	sub, err := embeddedFrontend(mockFS)
	if err != nil {
		t.Fatalf("embeddedFrontend(mockFS) error = %v", err)
	}
	f, err := sub.Open("index.html")
	if err != nil {
		t.Fatalf("expected index.html in mock distFS, error = %v", err)
	}
	_ = f.Close()
}
