package database_test

import (
	"context"
	"errors"
	"io"
	"log/slog"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"

	"github.com/vrajeshshah/payvault/internal/appinfo"
	"github.com/vrajeshshah/payvault/internal/database"
)

func TestOpenCreatesSchemaAndSetsVersion(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	dbPath := filepath.Join(t.TempDir(), "nested", "payvault.db")

	db, err := database.Open(ctx, dbPath, nil)
	if err != nil {
		t.Fatalf("Open() unexpected error: %v", err)
	}
	t.Cleanup(func() {
		if closeErr := db.Close(); closeErr != nil {
			t.Errorf("Close() unexpected error: %v", closeErr)
		}
	})

	if db.Path() != dbPath {
		t.Fatalf("Path() = %q, want %q", db.Path(), dbPath)
	}
	dirInfo, err := os.Stat(filepath.Dir(dbPath))
	if err != nil {
		t.Fatalf("stat db directory error: %v", err)
	}
	if dirInfo.Mode().Perm()&0o077 != 0 {
		t.Fatalf("db directory perms = %o, want owner-only (0700)", dirInfo.Mode().Perm())
	}
	fileInfo, err := os.Stat(dbPath)
	if err != nil {
		t.Fatalf("stat db file error: %v", err)
	}
	if fileInfo.Mode().Perm()&0o077 != 0 {
		t.Fatalf("db file perms = %o, want owner-only (0600)", fileInfo.Mode().Perm())
	}

	ver, err := db.SchemaVersion(ctx)
	if err != nil {
		t.Fatalf("SchemaVersion() unexpected error: %v", err)
	}
	if ver != 1 {
		t.Fatalf("SchemaVersion() = %d, want 1", ver)
	}
	if appinfo.Version != "0.1.0" {
		t.Fatalf("appinfo.Version = %q, want 0.1.0", appinfo.Version)
	}

	var tableName string
	err = db.SQL().QueryRowContext(
		ctx,
		`SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'application_settings'`,
	).Scan(&tableName)
	if err != nil {
		t.Fatalf("application_settings table missing: %v", err)
	}
}

func TestOpenEnforcesPragmasAndIdempotentClose(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	dbPath := filepath.Join(t.TempDir(), "payvault.db")

	db, err := database.Open(ctx, dbPath, nil)
	if err != nil {
		t.Fatalf("Open() unexpected error: %v", err)
	}

	var foreignKeys int
	if err := db.SQL().QueryRowContext(ctx, "PRAGMA foreign_keys;").Scan(&foreignKeys); err != nil {
		t.Fatalf("read foreign_keys pragma: %v", err)
	}
	if foreignKeys != 1 {
		t.Fatalf("foreign_keys = %d, want 1", foreignKeys)
	}

	var journalMode string
	if err := db.SQL().QueryRowContext(ctx, "PRAGMA journal_mode;").Scan(&journalMode); err != nil {
		t.Fatalf("read journal_mode pragma: %v", err)
	}
	if !strings.EqualFold(journalMode, "wal") {
		t.Fatalf("journal_mode = %q, want wal", journalMode)
	}

	var busyTimeout int
	if err := db.SQL().QueryRowContext(ctx, "PRAGMA busy_timeout;").Scan(&busyTimeout); err != nil {
		t.Fatalf("read busy_timeout pragma: %v", err)
	}
	if busyTimeout <= 0 {
		t.Fatalf("busy_timeout = %d, want > 0", busyTimeout)
	}

	if err := db.Close(); err != nil {
		t.Fatalf("first Close() error: %v", err)
	}
	if err := db.Close(); err != nil {
		t.Fatalf("second Close() should be idempotent, got: %v", err)
	}
	if err := db.SQL().PingContext(ctx); err == nil {
		t.Fatal("PingContext() after Close() succeeded, want error")
	}
	if _, err := db.SchemaVersion(ctx); err == nil {
		t.Fatal("SchemaVersion() after Close() succeeded, want error")
	}
}

func TestOpenIdempotentMigrationPreservesData(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	dbPath := filepath.Join(t.TempDir(), "payvault.db")

	first, err := database.Open(ctx, dbPath, nil)
	if err != nil {
		t.Fatalf("first Open() error: %v", err)
	}
	_, err = first.SQL().ExecContext(
		ctx,
		`INSERT INTO application_settings (key, value, updated_at) VALUES (?, ?, ?)`,
		"appearance.theme", "light", "2026-12-22T00:00:00Z",
	)
	if err != nil {
		t.Fatalf("insert setting error: %v", err)
	}
	if err := first.Close(); err != nil {
		t.Fatalf("first Close() error: %v", err)
	}

	second, err := database.Open(ctx, dbPath, nil)
	if err != nil {
		t.Fatalf("second Open() error: %v", err)
	}
	t.Cleanup(func() {
		if closeErr := second.Close(); closeErr != nil {
			t.Errorf("second Close() error: %v", closeErr)
		}
	})

	ver, err := second.SchemaVersion(ctx)
	if err != nil {
		t.Fatalf("SchemaVersion() error: %v", err)
	}
	if ver != 1 {
		t.Fatalf("SchemaVersion() = %d, want 1", ver)
	}

	var value string
	err = second.SQL().QueryRowContext(
		ctx,
		`SELECT value FROM application_settings WHERE key = ?`,
		"appearance.theme",
	).Scan(&value)
	if err != nil {
		t.Fatalf("read preserved setting error: %v", err)
	}
	if value != "light" {
		t.Fatalf("preserved value = %q, want light", value)
	}
}

func TestOpenWithCustomLoggerAndErrorPaths(t *testing.T) {
	t.Parallel()
	logger := slog.New(slog.NewTextHandler(io.Discard, nil))

	// Valid open with explicit logger.
	validPath := filepath.Join(t.TempDir(), "logged.db")
	db, err := database.Open(context.Background(), validPath, logger)
	if err != nil {
		t.Fatalf("Open() with logger error: %v", err)
	}
	if err := db.Close(); err != nil {
		t.Fatalf("Close() error: %v", err)
	}

	// Parent path is a regular file so MkdirAll fails cleanly.
	blockingFile := filepath.Join(t.TempDir(), "not-a-dir")
	if err := os.WriteFile(blockingFile, []byte("x"), 0o600); err != nil {
		t.Fatalf("WriteFile() error: %v", err)
	}
	if _, err := database.Open(context.Background(), filepath.Join(blockingFile, "payvault.db"), logger); err == nil {
		t.Fatal("Open() with file-blocked parent succeeded, want error")
	}

	// Canceled context fails PingContext cleanly.
	canceledCtx, cancel := context.WithCancel(context.Background())
	cancel()
	if _, err := database.Open(canceledCtx, filepath.Join(t.TempDir(), "canceled.db"), logger); err == nil {
		t.Fatal("Open() with canceled context succeeded, want error")
	}

	// Corrupt non-SQLite file fails pragma verification or migrations cleanly.
	corruptPath := filepath.Join(t.TempDir(), "corrupt.db")
	if err := os.WriteFile(corruptPath, []byte("this is definitely not a valid sqlite database file"), 0o600); err != nil {
		t.Fatalf("WriteFile(corrupt) error: %v", err)
	}
	if _, err := database.Open(context.Background(), corruptPath, logger); err == nil {
		t.Fatal("Open() on corrupt file succeeded, want error")
	}
}

func TestOpenRejectsEmptyPath(t *testing.T) {
	t.Parallel()
	for _, input := range []string{"", "   ", "\t\n"} {
		db, err := database.Open(context.Background(), input, nil)
		if !errors.Is(err, database.ErrEmptyPath) {
			t.Fatalf("Open(%q) err = %v, want ErrEmptyPath", input, err)
		}
		if db != nil {
			_ = db.Close()
			t.Fatalf("Open(%q) returned non-nil DB", input)
		}
	}
}

func TestDefaultDBPath(t *testing.T) {
	t.Parallel()
	path, err := database.DefaultDBPath()
	if err != nil {
		t.Fatalf("DefaultDBPath() unexpected error: %v", err)
	}
	if strings.TrimSpace(path) == "" {
		t.Fatal("DefaultDBPath() returned empty path")
	}
	if !strings.HasSuffix(path, filepath.Join("PayVault", "payvault.db")) {
		t.Fatalf("DefaultDBPath() = %q, expected PayVault/payvault.db suffix", path)
	}
}

func TestConcurrentDistinctDatabasesIsolation(t *testing.T) {
	t.Parallel()
	const workers = 8
	ctx := context.Background()
	baseDir := t.TempDir()

	var wg sync.WaitGroup
	errCh := make(chan error, workers)

	for i := range workers {
		wg.Add(1)
		go func(id int) {
			defer wg.Done()
			dbPath := filepath.Join(baseDir, "tenant", string(rune('a'+id)), "payvault.db")
			db, err := database.Open(ctx, dbPath, nil)
			if err != nil {
				errCh <- err
				return
			}
			defer func() {
				if closeErr := db.Close(); closeErr != nil {
					errCh <- closeErr
				}
			}()
			expected := string(rune('A' + id))
			if _, err := db.SQL().ExecContext(
				ctx,
				`INSERT INTO application_settings (key, value, updated_at) VALUES (?, ?, ?)`,
				"marker", expected, "2026-12-22T00:00:00Z",
			); err != nil {
				errCh <- err
				return
			}
			var got string
			if err := db.SQL().QueryRowContext(
				ctx,
				`SELECT value FROM application_settings WHERE key = ?`,
				"marker",
			).Scan(&got); err != nil {
				errCh <- err
				return
			}
			if got != expected {
				errCh <- errors.New("cross-database value mismatch")
			}
		}(i)
	}

	wg.Wait()
	close(errCh)
	for err := range errCh {
		t.Fatalf("concurrent isolation failure: %v", err)
	}
}
