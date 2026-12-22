// Package settings persists validated application preferences in SQLite.
package settings

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"strings"
	"time"
)

const (
	// KeyTheme stores the explicit UI appearance preference.
	KeyTheme = "appearance.theme"
	// ThemeDark is the first-launch default theme.
	ThemeDark = "dark"
	// ThemeLight is the optional light theme.
	ThemeLight = "light"
)

var (
	// ErrNilDB is returned when constructing a Store without a database handle.
	ErrNilDB = errors.New("settings database handle must not be nil")
	// ErrInvalidTheme is returned when attempting to save or read an unsupported theme value.
	ErrInvalidTheme = errors.New("theme must be \"dark\" or \"light\"")
	// ErrEmptyKey is returned when a setting key is empty or whitespace-only.
	ErrEmptyKey = errors.New("setting key must not be empty")
)

// Store reads and writes application settings using parameterized SQL queries.
type Store struct {
	db     *sql.DB
	logger *slog.Logger
}

// New constructs a Store backed by db. It returns ErrNilDB if db is nil.
func New(db *sql.DB, logger *slog.Logger) (*Store, error) {
	if db == nil {
		return nil, ErrNilDB
	}
	log := logger
	if log == nil {
		log = slog.New(slog.NewTextHandler(io.Discard, nil))
	}
	return &Store{db: db, logger: log}, nil
}

// GetTheme returns the saved appearance theme, defaulting to ThemeDark when unset.
func (s *Store) GetTheme(ctx context.Context) (string, error) {
	value, ok, err := s.Get(ctx, KeyTheme)
	if err != nil {
		return "", err
	}
	if !ok {
		return ThemeDark, nil
	}
	if !isValidTheme(value) {
		return "", fmt.Errorf("%w: stored value %q", ErrInvalidTheme, value)
	}
	return value, nil
}

// SetTheme validates theme strictly ("dark" or "light") and persists it.
// Invalid values return ErrInvalidTheme without modifying the database.
func (s *Store) SetTheme(ctx context.Context, theme string) error {
	if !isValidTheme(theme) {
		s.logger.Warn("rejected invalid theme value", "theme", theme)
		return ErrInvalidTheme
	}
	if err := s.Set(ctx, KeyTheme, theme); err != nil {
		return err
	}
	s.logger.Info("theme preference updated", "theme", theme)
	return nil
}

// Get fetches a single setting value by key.
func (s *Store) Get(ctx context.Context, key string) (string, bool, error) {
	if strings.TrimSpace(key) == "" {
		return "", false, ErrEmptyKey
	}
	var value string
	err := s.db.QueryRowContext(
		ctx,
		`SELECT value FROM application_settings WHERE key = ?`,
		key,
	).Scan(&value)
	if errors.Is(err, sql.ErrNoRows) {
		return "", false, nil
	}
	if err != nil {
		return "", false, fmt.Errorf("read setting %q: %w", key, err)
	}
	return value, true, nil
}

// Set upserts a setting key/value pair inside a transaction with a UTC RFC3339 timestamp.
func (s *Store) Set(ctx context.Context, key, value string) error {
	if strings.TrimSpace(key) == "" {
		return ErrEmptyKey
	}
	now := time.Now().UTC().Format(time.RFC3339)

	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("begin setting transaction: %w", err)
	}
	defer func() {
		_ = tx.Rollback()
	}()

	_, err = tx.ExecContext(
		ctx,
		`INSERT INTO application_settings (key, value, updated_at)
		 VALUES (?, ?, ?)
		 ON CONFLICT(key) DO UPDATE SET
		     value = excluded.value,
		     updated_at = excluded.updated_at`,
		key,
		value,
		now,
	)
	if err != nil {
		return fmt.Errorf("upsert setting %q: %w", key, err)
	}
	if err := tx.Commit(); err != nil {
		return fmt.Errorf("commit setting %q: %w", key, err)
	}
	return nil
}

func isValidTheme(theme string) bool {
	return theme == ThemeDark || theme == ThemeLight
}
