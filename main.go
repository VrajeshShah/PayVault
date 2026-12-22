package main

import (
	"context"
	"embed"
	"fmt"
	"io/fs"
	"log/slog"
	"os"
	"time"

	"github.com/vrajeshshah/payvault/internal/appinfo"
	"github.com/vrajeshshah/payvault/internal/appservice"
	"github.com/vrajeshshah/payvault/internal/database"
	"github.com/vrajeshshah/payvault/internal/settings"
	"github.com/wailsapp/wails/v3/pkg/application"
)

const startupTimeout = 5 * time.Second

// DesktopAPI exposes the frontend-safe subset of appservice.Service over Wails IPC.
// Lifecycle teardown remains Go-internal so WebView callers cannot close SQLite directly.
type DesktopAPI struct {
	svc *appservice.Service
}

// GetAppInfo returns application metadata, schema version, database path, and active theme.
func (a *DesktopAPI) GetAppInfo(ctx context.Context) (appservice.AppInfo, error) {
	return a.svc.GetAppInfo(ctx)
}

// GetTheme returns the persisted UI theme preference ("dark" or "light").
func (a *DesktopAPI) GetTheme(ctx context.Context) (string, error) {
	return a.svc.GetTheme(ctx)
}

// SetTheme validates and persists the UI theme preference.
func (a *DesktopAPI) SetTheme(ctx context.Context, theme string) error {
	return a.svc.SetTheme(ctx, theme)
}

//go:embed all:frontend/dist
var assets embed.FS

func main() {
	logger := slog.New(slog.NewTextHandler(os.Stderr, &slog.HandlerOptions{Level: slog.LevelInfo}))
	if err := run(context.Background(), logger); err != nil {
		logger.Error("payvault exited with error", "error", err)
		os.Exit(1)
	}
}

func run(ctx context.Context, logger *slog.Logger) error {
	return runWith(ctx, logger, database.DefaultDBPath, startDesktopApp)
}

func runWith(
	ctx context.Context,
	logger *slog.Logger,
	resolvePath func() (string, error),
	startApp func(application.Options, application.WebviewWindowOptions) error,
) error {
	dbPath, err := resolvePath()
	if err != nil {
		return fmt.Errorf("resolve database path: %w", err)
	}

	startupCtx, cancel := context.WithTimeout(ctx, startupTimeout)
	svc, err := initAppService(startupCtx, dbPath, logger)
	cancel()
	if err != nil {
		return err
	}
	defer shutdownService(svc, logger)

	distFS, err := embeddedFrontend(assets)
	if err != nil {
		return err
	}

	return startApp(buildAppOptions(svc, distFS, logger), mainWindowOptions())
}

func startDesktopApp(opts application.Options, winOpts application.WebviewWindowOptions) error {
	app := application.New(opts)
	app.Window.NewWithOptions(winOpts)
	return app.Run()
}

func initAppService(ctx context.Context, dbPath string, logger *slog.Logger) (*appservice.Service, error) {
	db, err := database.Open(ctx, dbPath, logger)
	if err != nil {
		return nil, fmt.Errorf("open database: %w", err)
	}

	store, err := settings.New(db.SQL(), logger)
	if err != nil {
		closeDB(db, logger, "settings init error")
		return nil, fmt.Errorf("initialize settings store: %w", err)
	}

	svc, err := appservice.New(db, store, logger)
	if err != nil {
		closeDB(db, logger, "service init error")
		return nil, fmt.Errorf("initialize app service: %w", err)
	}
	return svc, nil
}

func embeddedFrontend(fsys fs.FS) (fs.FS, error) {
	distFS, err := fs.Sub(fsys, "frontend/dist")
	if err != nil {
		return nil, fmt.Errorf("locate embedded frontend assets: %w", err)
	}
	return distFS, nil
}

func buildAppOptions(svc *appservice.Service, distFS fs.FS, logger *slog.Logger) application.Options {
	api := &DesktopAPI{svc: svc}
	return application.Options{
		Name:        appinfo.Name,
		Description: "Local-first client payment lifecycle manager",
		Logger:      logger,
		Services: []application.Service{
			application.NewService(api),
		},
		Assets: application.AssetOptions{
			Handler:        application.AssetFileServerFS(distFS),
			DisableLogging: true,
		},
		OnShutdown: func() {
			shutdownService(svc, logger)
		},
	}
}

func mainWindowOptions() application.WebviewWindowOptions {
	return application.WebviewWindowOptions{
		Title:            appinfo.Name,
		Width:            1120,
		Height:           720,
		MinWidth:         900,
		MinHeight:        560,
		BackgroundColour: application.NewRGB(15, 17, 21),
	}
}

func closeDB(db *database.DB, logger *slog.Logger, reason string) {
	if closeErr := db.Close(); closeErr != nil {
		logger.Error("failed closing database after "+reason, "error", closeErr)
	}
}

func shutdownService(svc *appservice.Service, logger *slog.Logger) {
	if err := svc.Shutdown(); err != nil {
		logger.Error("service shutdown failed", "error", err)
	}
}
