// Package appservice defines the Wails-free application service bound to the desktop UI.
package appservice

import (
	"context"
	"errors"
	"fmt"
	"io"
	"log/slog"

	"github.com/vrajeshshah/payvault/internal/appinfo"
	"github.com/vrajeshshah/payvault/internal/database"
	"github.com/vrajeshshah/payvault/internal/settings"
)

var (
	// ErrNilDB is returned when New receives a nil database handle.
	ErrNilDB = errors.New("appservice database handle must not be nil")
	// ErrNilStore is returned when New receives a nil settings store.
	ErrNilStore = errors.New("appservice settings store must not be nil")
)

// AppInfo summarizes application identity, versions, database location, and active theme.
type AppInfo struct {
	Name          string `json:"name"`
	Version       string `json:"version"`
	SchemaVersion int64  `json:"schemaVersion"`
	DatabasePath  string `json:"databasePath"`
	Theme         string `json:"theme"`
}

// Service exposes typed application use cases without coupling internal packages to Wails.
type Service struct {
	db     *database.DB
	store  *settings.Store
	logger *slog.Logger
}

// New constructs a Service with validated dependencies.
func New(db *database.DB, store *settings.Store, logger *slog.Logger) (*Service, error) {
	if db == nil {
		return nil, ErrNilDB
	}
	if store == nil {
		return nil, ErrNilStore
	}
	log := logger
	if log == nil {
		log = slog.New(slog.NewTextHandler(io.Discard, nil))
	}
	return &Service{
		db:     db,
		store:  store,
		logger: log,
	}, nil
}

// GetAppInfo returns application metadata, current DB schema version, DB file path, and saved theme.
func (s *Service) GetAppInfo(ctx context.Context) (AppInfo, error) {
	schemaVersion, err := s.db.SchemaVersion(ctx)
	if err != nil {
		return AppInfo{}, fmt.Errorf("load schema version: %w", err)
	}
	theme, err := s.store.GetTheme(ctx)
	if err != nil {
		return AppInfo{}, fmt.Errorf("load theme preference: %w", err)
	}
	return AppInfo{
		Name:          appinfo.Name,
		Version:       appinfo.Version,
		SchemaVersion: schemaVersion,
		DatabasePath:  s.db.Path(),
		Theme:         theme,
	}, nil
}

// GetTheme returns the saved appearance theme ("dark" by default).
func (s *Service) GetTheme(ctx context.Context) (string, error) {
	return s.store.GetTheme(ctx)
}

// SetTheme validates and persists the explicit appearance theme preference.
func (s *Service) SetTheme(ctx context.Context, theme string) error {
	return s.store.SetTheme(ctx, theme)
}

// Shutdown cleanly closes database resources owned by the service.
func (s *Service) Shutdown() error {
	s.logger.Info("shutting down application service")
	return s.db.Close()
}
