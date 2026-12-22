// Package database manages PayVault's local SQLite database lifecycle and Goose migrations.
package database

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"os"
	"path/filepath"
	"strings"
	"sync"

	"github.com/pressly/goose/v3"
	"github.com/vrajeshshah/payvault/db/migrations"
	_ "modernc.org/sqlite"
)

const (
	appDirName        = "PayVault"
	dbFileName        = "payvault.db"
	dirPerm           = 0o700
	filePerm          = 0o600
	busyTimeoutMillis = 5000
)

// ErrEmptyPath is returned when Open is given an empty or whitespace-only database path.
var ErrEmptyPath = errors.New("database path must not be empty")

// DB wraps a single local SQLite database handle and its Goose migration provider.
type DB struct {
	sqlDB    *sql.DB
	path     string
	provider *goose.Provider
	logger   *slog.Logger

	closeMu sync.Mutex
	closed  bool
}

// DefaultDBPath returns the per-user OS configuration path for PayVault's SQLite file,
// outside the application bundle or executable directory.
func DefaultDBPath() (string, error) {
	configDir, err := os.UserConfigDir()
	if err != nil {
		return "", fmt.Errorf("resolve user config directory: %w", err)
	}
	return filepath.Join(configDir, appDirName, dbFileName), nil
}

// Open initializes the parent directory, opens the SQLite database with required PRAGMAs,
// and applies embedded Goose migrations idempotently.
func Open(ctx context.Context, dbPath string, logger *slog.Logger) (*DB, error) {
	trimmed := strings.TrimSpace(dbPath)
	if trimmed == "" {
		return nil, ErrEmptyPath
	}
	cleanPath := filepath.Clean(trimmed)
	log := resolveLogger(logger)

	if err := os.MkdirAll(filepath.Dir(cleanPath), dirPerm); err != nil {
		return nil, fmt.Errorf("create database directory: %w", err)
	}

	sqlDB, err := sql.Open("sqlite", cleanPath)
	if err != nil {
		return nil, fmt.Errorf("open sqlite database: %w", err)
	}
	// Single-connection pool guarantees session PRAGMAs apply to every query
	// and avoids SQLITE_BUSY contention on local desktop writes.
	sqlDB.SetMaxOpenConns(1)
	sqlDB.SetMaxIdleConns(1)

	if err := configureAndVerify(ctx, sqlDB); err != nil {
		_ = sqlDB.Close()
		return nil, err
	}
	if err := os.Chmod(cleanPath, filePerm); err != nil {
		_ = sqlDB.Close()
		return nil, fmt.Errorf("set database file permissions: %w", err)
	}

	provider, err := goose.NewProvider(goose.DialectSQLite3, sqlDB, migrations.FS)
	if err != nil {
		_ = sqlDB.Close()
		return nil, fmt.Errorf("create migration provider: %w", err)
	}

	if err := applyMigrations(ctx, provider, log); err != nil {
		_ = sqlDB.Close()
		return nil, err
	}

	log.Info("database ready", "path", cleanPath)
	return &DB{
		sqlDB:    sqlDB,
		path:     cleanPath,
		provider: provider,
		logger:   log,
	}, nil
}

// SQL returns the underlying *sql.DB handle.
func (d *DB) SQL() *sql.DB {
	return d.sqlDB
}

// Path returns the cleaned filesystem path of the opened SQLite database.
func (d *DB) Path() string {
	return d.path
}

// SchemaVersion returns the current Goose schema version stored in the database.
func (d *DB) SchemaVersion(ctx context.Context) (int64, error) {
	ver, err := d.provider.GetDBVersion(ctx)
	if err != nil {
		return 0, fmt.Errorf("read schema version: %w", err)
	}
	return ver, nil
}

// Close closes the database handle idempotently.
func (d *DB) Close() error {
	d.closeMu.Lock()
	defer d.closeMu.Unlock()
	if d.closed {
		return nil
	}
	d.closed = true
	if err := d.sqlDB.Close(); err != nil {
		d.logger.Error("database close failed", "path", d.path, "error", err)
		return fmt.Errorf("close database: %w", err)
	}
	d.logger.Info("database closed", "path", d.path)
	return nil
}

func resolveLogger(logger *slog.Logger) *slog.Logger {
	if logger != nil {
		return logger
	}
	return slog.New(slog.NewTextHandler(io.Discard, nil))
}

func configureAndVerify(ctx context.Context, sqlDB *sql.DB) error {
	if err := sqlDB.PingContext(ctx); err != nil {
		return fmt.Errorf("ping sqlite database: %w", err)
	}

	pragmas := []string{
		"PRAGMA foreign_keys = ON;",
		"PRAGMA journal_mode = WAL;",
		fmt.Sprintf("PRAGMA busy_timeout = %d;", busyTimeoutMillis),
	}
	for _, stmt := range pragmas {
		if _, err := sqlDB.ExecContext(ctx, stmt); err != nil {
			return fmt.Errorf("apply pragma %q: %w", stmt, err)
		}
	}

	return verifyPragmas(ctx, sqlDB)
}

func verifyPragmas(ctx context.Context, sqlDB *sql.DB) error {
	var foreignKeys int
	if err := sqlDB.QueryRowContext(ctx, "PRAGMA foreign_keys;").Scan(&foreignKeys); err != nil {
		return fmt.Errorf("verify foreign_keys pragma: %w", err)
	}
	if foreignKeys != 1 {
		return fmt.Errorf("foreign_keys pragma expected 1, got %d", foreignKeys)
	}

	var journalMode string
	if err := sqlDB.QueryRowContext(ctx, "PRAGMA journal_mode;").Scan(&journalMode); err != nil {
		return fmt.Errorf("verify journal_mode pragma: %w", err)
	}
	if !strings.EqualFold(journalMode, "wal") {
		return fmt.Errorf("journal_mode pragma expected wal, got %q", journalMode)
	}

	var busyTimeout int
	if err := sqlDB.QueryRowContext(ctx, "PRAGMA busy_timeout;").Scan(&busyTimeout); err != nil {
		return fmt.Errorf("verify busy_timeout pragma: %w", err)
	}
	if busyTimeout <= 0 {
		return fmt.Errorf("busy_timeout pragma expected positive value, got %d", busyTimeout)
	}

	return nil
}

func applyMigrations(ctx context.Context, provider *goose.Provider, log *slog.Logger) error {
	results, err := provider.Up(ctx)
	if err != nil {
		return fmt.Errorf("apply database migrations: %w", err)
	}
	version, err := provider.GetDBVersion(ctx)
	if err != nil {
		return fmt.Errorf("read schema version after migration: %w", err)
	}
	log.Info("database migrations checked", "applied", len(results), "schema_version", version)
	return nil
}
