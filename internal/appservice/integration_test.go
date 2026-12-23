package appservice_test

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/vrajeshshah/payvault/internal/appinfo"
	"github.com/vrajeshshah/payvault/internal/appservice"
	"github.com/vrajeshshah/payvault/internal/database"
	"github.com/vrajeshshah/payvault/internal/settings"
)

const integrationTimeoutBudget = 1500 * time.Millisecond

type integrationStack struct {
	db     *database.DB
	store  *settings.Store
	svc    *appservice.Service
	logBuf *bytes.Buffer
}

func openIntegrationStack(t *testing.T, dbPath string) integrationStack {
	t.Helper()
	var buf bytes.Buffer
	logger := slog.New(slog.NewJSONHandler(&buf, &slog.HandlerOptions{Level: slog.LevelInfo}))

	db, err := database.Open(context.Background(), dbPath, logger)
	if err != nil {
		t.Fatalf("database.Open(%q) error: %v", dbPath, err)
	}
	store, err := settings.New(db.SQL(), logger)
	if err != nil {
		_ = db.Close()
		t.Fatalf("settings.New() error: %v", err)
	}
	svc, err := appservice.New(db, store, logger)
	if err != nil {
		_ = db.Close()
		t.Fatalf("appservice.New() error: %v", err)
	}
	return integrationStack{
		db:     db,
		store:  store,
		svc:    svc,
		logBuf: &buf,
	}
}

func parseJSONLogs(t *testing.T, buf *bytes.Buffer) []map[string]any {
	t.Helper()
	var entries []map[string]any
	for _, line := range strings.Split(strings.TrimSpace(buf.String()), "\n") {
		if line == "" {
			continue
		}
		var entry map[string]any
		if err := json.Unmarshal([]byte(line), &entry); err != nil {
			t.Fatalf("unmarshal log line %q: %v", line, err)
		}
		entries = append(entries, entry)
	}
	return entries
}

func assertLogContains(t *testing.T, entries []map[string]any, wantMsg string, wantFields map[string]any) {
	t.Helper()
	for _, entry := range entries {
		if entry["msg"] != wantMsg {
			continue
		}
		allMatch := true
		for k, want := range wantFields {
			if entry[k] != want {
				allMatch = false
				break
			}
		}
		if allMatch {
			return
		}
	}
	t.Fatalf("log entries missing msg=%q fields=%v; got=%v", wantMsg, wantFields, entries)
}

func assertPragmas(t *testing.T, ctx context.Context, db *database.DB) {
	t.Helper()
	var foreignKeys int
	if err := db.SQL().QueryRowContext(ctx, "PRAGMA foreign_keys;").Scan(&foreignKeys); err != nil {
		t.Fatalf("query PRAGMA foreign_keys error: %v", err)
	}
	if foreignKeys != 1 {
		t.Fatalf("PRAGMA foreign_keys = %d, want 1", foreignKeys)
	}

	var journalMode string
	if err := db.SQL().QueryRowContext(ctx, "PRAGMA journal_mode;").Scan(&journalMode); err != nil {
		t.Fatalf("query PRAGMA journal_mode error: %v", err)
	}
	if !strings.EqualFold(journalMode, "wal") {
		t.Fatalf("PRAGMA journal_mode = %q, want wal", journalMode)
	}

	var busyTimeout int
	if err := db.SQL().QueryRowContext(ctx, "PRAGMA busy_timeout;").Scan(&busyTimeout); err != nil {
		t.Fatalf("query PRAGMA busy_timeout error: %v", err)
	}
	if busyTimeout <= 0 {
		t.Fatalf("PRAGMA busy_timeout = %d, want > 0", busyTimeout)
	}
}

func assertFrontendDistPresent(t *testing.T) {
	t.Helper()
	distDir := filepath.Join("..", "..", "frontend", "dist")
	gitkeepPath := filepath.Join(distDir, ".gitkeep")
	if _, err := os.Stat(gitkeepPath); err != nil {
		t.Fatalf("frontend/dist/.gitkeep missing or unreadable: %v", err)
	}

	indexPath := filepath.Join(distDir, "index.html")
	data, err := os.ReadFile(indexPath)
	if err != nil {
		t.Fatalf("read %q error: %v", indexPath, err)
	}
	html := string(data)
	if !strings.Contains(html, `data-theme="dark"`) || !strings.Contains(html, `<div id="app">`) {
		t.Fatalf("built index.html missing expected shell markers: %q", html)
	}
	assets, err := os.ReadDir(filepath.Join(distDir, "assets"))
	if err != nil || len(assets) == 0 {
		t.Fatalf("frontend/dist/assets must be non-empty when index.html is built; err=%v len=%d", err, len(assets))
	}
}

// Criterion 1: Fresh DB startup initializes schema v2 separately from appinfo.Version "0.1.0".
func TestIntegrationFreshStartupAndVersions(t *testing.T) {
	ctx := context.Background()
	dbPath := filepath.Join(t.TempDir(), "fresh", "payvault.db")
	stack := openIntegrationStack(t, dbPath)
	t.Cleanup(func() {
		if err := stack.svc.Shutdown(); err != nil {
			t.Errorf("Shutdown() error: %v", err)
		}
	})

	dirInfo, err := os.Stat(filepath.Dir(dbPath))
	if err != nil {
		t.Fatalf("stat db directory error: %v", err)
	}
	if got := dirInfo.Mode().Perm(); got != 0o700 {
		t.Fatalf("db directory perm = %04o, want 0700", got)
	}
	fileInfo, err := os.Stat(dbPath)
	if err != nil {
		t.Fatalf("stat db file error: %v", err)
	}
	if got := fileInfo.Mode().Perm(); got != 0o600 {
		t.Fatalf("db file perm = %04o, want 0600", got)
	}

	var tableName string
	err = stack.db.SQL().QueryRowContext(
		ctx,
		`SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'application_settings'`,
	).Scan(&tableName)
	if err != nil || tableName != "application_settings" {
		t.Fatalf("application_settings table lookup got name=%q err=%v", tableName, err)
	}

	schemaVer, err := stack.db.SchemaVersion(ctx)
	if err != nil {
		t.Fatalf("SchemaVersion() error: %v", err)
	}
	if schemaVer != 2 {
		t.Fatalf("SchemaVersion() = %d, want 2", schemaVer)
	}
	if appinfo.Version != "0.1.0" {
		t.Fatalf("appinfo.Version = %q, want 0.1.0", appinfo.Version)
	}

	var gooseVer int64
	if err := stack.db.SQL().QueryRowContext(ctx, `SELECT MAX(version_id) FROM goose_db_version`).Scan(&gooseVer); err != nil {
		t.Fatalf("query goose_db_version error: %v", err)
	}
	if gooseVer != 2 {
		t.Fatalf("goose_db_version MAX(version_id) = %d, want 2", gooseVer)
	}

	info, err := stack.svc.GetAppInfo(ctx)
	if err != nil {
		t.Fatalf("GetAppInfo() error: %v", err)
	}
	if info.Name != appinfo.Name || info.Version != "0.1.0" || info.SchemaVersion != 2 {
		t.Fatalf("unexpected AppInfo identity/versions: %+v", info)
	}
	if info.DatabasePath != dbPath || info.Theme != settings.ThemeDark {
		t.Fatalf("unexpected AppInfo path/theme: %+v", info)
	}

	logs := parseJSONLogs(t, stack.logBuf)
	assertLogContains(t, logs, "database migrations checked", map[string]any{
		"applied":        float64(2),
		"schema_version": float64(2),
	})
	assertLogContains(t, logs, "database ready", map[string]any{
		"path": dbPath,
	})
}

// Criterion 2: Default theme is "dark", and explicit "light"/"dark" choices persist across reopens.
func TestIntegrationThemePersistenceAcrossReopens(t *testing.T) {
	t.Setenv("THEME", "light")
	t.Setenv("GTK_THEME", "Adwaita:light")
	t.Setenv("COLORFGBG", "0;15")

	ctx := context.Background()
	dbPath := filepath.Join(t.TempDir(), "persist.db")

	first := openIntegrationStack(t, dbPath)
	theme, err := first.svc.GetTheme(ctx)
	if err != nil || theme != settings.ThemeDark {
		t.Fatalf("first launch GetTheme() = %q, err=%v; want dark", theme, err)
	}
	if err := first.svc.SetTheme(ctx, settings.ThemeLight); err != nil {
		t.Fatalf("SetTheme(light) error: %v", err)
	}
	if err := first.svc.Shutdown(); err != nil {
		t.Fatalf("first Shutdown() error: %v", err)
	}

	t.Setenv("THEME", "dark")
	t.Setenv("GTK_THEME", "Adwaita:dark")
	t.Setenv("COLORFGBG", "15;0")

	second := openIntegrationStack(t, dbPath)
	theme, err = second.svc.GetTheme(ctx)
	if err != nil || theme != settings.ThemeLight {
		t.Fatalf("reopened GetTheme() = %q, err=%v; want light", theme, err)
	}
	info, err := second.svc.GetAppInfo(ctx)
	if err != nil || info.Theme != settings.ThemeLight {
		t.Fatalf("reopened GetAppInfo() theme=%q, err=%v; want light", info.Theme, err)
	}
	if err := second.svc.SetTheme(ctx, settings.ThemeDark); err != nil {
		t.Fatalf("SetTheme(dark) error: %v", err)
	}
	if err := second.svc.Shutdown(); err != nil {
		t.Fatalf("second Shutdown() error: %v", err)
	}

	third := openIntegrationStack(t, dbPath)
	t.Cleanup(func() {
		if err := third.svc.Shutdown(); err != nil {
			t.Errorf("third Shutdown() error: %v", err)
		}
	})
	theme, err = third.svc.GetTheme(ctx)
	if err != nil || theme != settings.ThemeDark {
		t.Fatalf("third launch GetTheme() = %q, err=%v; want dark", theme, err)
	}
}

// Criterion 3: Invalid theme values return ErrInvalidTheme and leave persisted state unchanged.
func TestIntegrationRejectsInvalidThemes(t *testing.T) {
	ctx := context.Background()
	dbPath := filepath.Join(t.TempDir(), "invalid-theme.db")
	stack := openIntegrationStack(t, dbPath)
	t.Cleanup(func() {
		if err := stack.svc.Shutdown(); err != nil {
			t.Errorf("Shutdown() error: %v", err)
		}
	})

	if err := stack.svc.SetTheme(ctx, settings.ThemeLight); err != nil {
		t.Fatalf("SetTheme(light) error: %v", err)
	}

	invalidThemes := []string{"", "system", "DARK", "blue", " dark "}
	for _, candidate := range invalidThemes {
		if err := stack.svc.SetTheme(ctx, candidate); !errors.Is(err, settings.ErrInvalidTheme) {
			t.Fatalf("SetTheme(%q) err = %v, want wrapping ErrInvalidTheme", candidate, err)
		}
		got, err := stack.svc.GetTheme(ctx)
		if err != nil || got != settings.ThemeLight {
			t.Fatalf("after invalid SetTheme(%q), GetTheme() = %q err=%v; want light", candidate, got, err)
		}
	}

	var stored string
	err := stack.db.SQL().QueryRowContext(
		ctx,
		`SELECT value FROM application_settings WHERE key = ?`,
		settings.KeyTheme,
	).Scan(&stored)
	if err != nil || stored != settings.ThemeLight {
		t.Fatalf("stored theme in SQLite = %q err=%v; want light", stored, err)
	}

	logs := parseJSONLogs(t, stack.logBuf)
	assertLogContains(t, logs, "rejected invalid theme value", map[string]any{
		"theme": "system",
	})
}

// Criterion 4: Required PRAGMAs are active, Shutdown closes cleanly, queries fail, and no goroutines leak.
func TestIntegrationPragmasAndCleanShutdown(t *testing.T) {
	ctx := context.Background()

	dbPath := filepath.Join(t.TempDir(), "pragmas.db")
	stack := openIntegrationStack(t, dbPath)
	assertPragmas(t, ctx, stack.db)

	if err := stack.svc.Shutdown(); err != nil {
		t.Fatalf("Shutdown() error: %v", err)
	}
	if err := stack.svc.Shutdown(); err != nil {
		t.Fatalf("second Shutdown() error: %v", err)
	}

	if _, err := stack.svc.GetAppInfo(ctx); err == nil {
		t.Fatal("GetAppInfo() after Shutdown() succeeded, want error")
	}
	if _, err := stack.svc.GetTheme(ctx); err == nil {
		t.Fatal("GetTheme() after Shutdown() succeeded, want error")
	}
	if err := stack.svc.SetTheme(ctx, settings.ThemeLight); err == nil {
		t.Fatal("SetTheme() after Shutdown() succeeded, want error")
	}
	if err := stack.db.SQL().PingContext(ctx); err == nil {
		t.Fatal("PingContext() after Shutdown() succeeded, want error")
	}

	assertNoLeakedBackgroundGoroutines(t)
}

func assertNoLeakedBackgroundGoroutines(t *testing.T) {
	t.Helper()
	stackBuf := make([]byte, 32768)
	var snapshot string
	for i := 0; i < 64; i++ {
		n := runtime.Stack(stackBuf, true)
		snapshot = string(stackBuf[:n])
		if !strings.Contains(snapshot, "database/sql.(*DB).connectionOpener") &&
			!strings.Contains(snapshot, "internal/database.") &&
			!strings.Contains(snapshot, "internal/settings.") {
			return
		}
		runtime.Gosched()
	}
	t.Fatalf("background database/service goroutine still running after Shutdown:\n%s", snapshot)
}

// Criterion 5: Re-running migrations on an already-migrated DB is idempotent and preserves data.
func TestIntegrationIdempotentRemigration(t *testing.T) {
	ctx := context.Background()
	dbPath := filepath.Join(t.TempDir(), "remigrate.db")

	first := openIntegrationStack(t, dbPath)
	if err := first.svc.SetTheme(ctx, settings.ThemeLight); err != nil {
		t.Fatalf("SetTheme(light) error: %v", err)
	}
	if err := first.svc.Shutdown(); err != nil {
		t.Fatalf("first Shutdown() error: %v", err)
	}

	second := openIntegrationStack(t, dbPath)
	t.Cleanup(func() {
		if err := second.svc.Shutdown(); err != nil {
			t.Errorf("second Shutdown() error: %v", err)
		}
	})

	schemaVer, err := second.db.SchemaVersion(ctx)
	if err != nil || schemaVer != 2 {
		t.Fatalf("SchemaVersion() after remigration = %d err=%v; want 2", schemaVer, err)
	}
	theme, err := second.svc.GetTheme(ctx)
	if err != nil || theme != settings.ThemeLight {
		t.Fatalf("GetTheme() after remigration = %q err=%v; want light", theme, err)
	}

	logs := parseJSONLogs(t, second.logBuf)
	assertLogContains(t, logs, "database migrations checked", map[string]any{
		"applied":        float64(0),
		"schema_version": float64(2),
	})
}

func runParallelWorker(ctx context.Context, dbPath, wantTheme string) error {
	db, err := database.Open(ctx, dbPath, nil)
	if err != nil {
		return err
	}
	store, err := settings.New(db.SQL(), nil)
	if err != nil {
		_ = db.Close()
		return err
	}
	svc, err := appservice.New(db, store, nil)
	if err != nil {
		_ = db.Close()
		return err
	}
	defer func() {
		_ = svc.Shutdown()
	}()

	if err := svc.SetTheme(ctx, wantTheme); err != nil {
		return err
	}
	gotTheme, err := svc.GetTheme(ctx)
	if err != nil {
		return err
	}
	info, err := svc.GetAppInfo(ctx)
	if err != nil {
		return err
	}
	if gotTheme != wantTheme || info.Theme != wantTheme || info.DatabasePath != dbPath || info.SchemaVersion != 2 || info.Version != "0.1.0" {
		return fmt.Errorf("isolation mismatch for %s: gotTheme=%q info=%+v wantTheme=%q", dbPath, gotTheme, info, wantTheme)
	}
	return nil
}

// Criterion 6 & budgets: Calls stay within the 1500ms budget, parallel instances stay isolated,
// and frontend/dist assets are present.
func TestIntegrationTimeoutBudgetAndParallelIsolation(t *testing.T) {
	ctx, cancel := context.WithTimeout(context.Background(), integrationTimeoutBudget)
	defer cancel()

	stack := openIntegrationStack(t, filepath.Join(t.TempDir(), "budget.db"))
	t.Cleanup(func() {
		if err := stack.svc.Shutdown(); err != nil {
			t.Errorf("Shutdown() error: %v", err)
		}
	})

	info, err := stack.svc.GetAppInfo(ctx)
	if err != nil {
		t.Fatalf("GetAppInfo() within %s budget error: %v", integrationTimeoutBudget, err)
	}
	theme, err := stack.svc.GetTheme(ctx)
	if err != nil {
		t.Fatalf("GetTheme() within %s budget error: %v", integrationTimeoutBudget, err)
	}
	if info.Theme != theme || ctx.Err() != nil {
		t.Fatalf("budget check mismatch: info.Theme=%q theme=%q ctxErr=%v", info.Theme, theme, ctx.Err())
	}

	const workers = 8
	baseDir := t.TempDir()
	errCh := make(chan error, workers)
	var wg sync.WaitGroup
	for id := range workers {
		wg.Add(1)
		go func(i int) {
			defer wg.Done()
			wantTheme := settings.ThemeDark
			if i%2 == 1 {
				wantTheme = settings.ThemeLight
			}
			dbPath := filepath.Join(baseDir, fmt.Sprintf("user-%d.db", i))
			if err := runParallelWorker(ctx, dbPath, wantTheme); err != nil {
				errCh <- err
			}
		}(id)
	}
	wg.Wait()
	close(errCh)
	for err := range errCh {
		t.Fatalf("parallel worker failed: %v", err)
	}

	assertFrontendDistPresent(t)
}
