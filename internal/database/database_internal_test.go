package database

import (
	"context"
	"database/sql"
	"path/filepath"
	"strings"
	"testing"
)

func TestVerifyPragmasRejectsMisconfiguredDB(t *testing.T) {
	ctx := context.Background()
	dbPath := filepath.Join(t.TempDir(), "pragmas.db")

	sqlDB, err := sql.Open("sqlite", dbPath)
	if err != nil {
		t.Fatalf("sql.Open() error = %v", err)
	}
	defer func() { _ = sqlDB.Close() }()
	sqlDB.SetMaxOpenConns(1)

	// foreign_keys defaults to 0.
	if err := verifyPragmas(ctx, sqlDB); err == nil || !strings.Contains(err.Error(), "foreign_keys") {
		t.Fatalf("expected foreign_keys error, got %v", err)
	}

	if _, err := sqlDB.ExecContext(ctx, "PRAGMA foreign_keys = ON;"); err != nil {
		t.Fatalf("set foreign_keys error = %v", err)
	}
	// journal_mode defaults to delete on fresh file.
	if err := verifyPragmas(ctx, sqlDB); err == nil || !strings.Contains(err.Error(), "journal_mode") {
		t.Fatalf("expected journal_mode error, got %v", err)
	}

	if _, err := sqlDB.ExecContext(ctx, "PRAGMA journal_mode = WAL;"); err != nil {
		t.Fatalf("set journal_mode error = %v", err)
	}
	// busy_timeout defaults to 0.
	if err := verifyPragmas(ctx, sqlDB); err == nil || !strings.Contains(err.Error(), "busy_timeout") {
		t.Fatalf("expected busy_timeout error, got %v", err)
	}

	if _, err := sqlDB.ExecContext(ctx, "PRAGMA busy_timeout = 5000;"); err != nil {
		t.Fatalf("set busy_timeout error = %v", err)
	}
	if err := verifyPragmas(ctx, sqlDB); err != nil {
		t.Fatalf("expected verifyPragmas to pass, got %v", err)
	}
}

func TestVerifyPragmasClosedDB(t *testing.T) {
	ctx := context.Background()
	sqlDB, err := sql.Open("sqlite", filepath.Join(t.TempDir(), "closed.db"))
	if err != nil {
		t.Fatalf("sql.Open() error = %v", err)
	}
	_ = sqlDB.Close()

	if err := verifyPragmas(ctx, sqlDB); err == nil {
		t.Fatalf("expected error on closed DB")
	}
}
