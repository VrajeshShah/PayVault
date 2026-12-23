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
	"github.com/vrajeshshah/payvault/internal/clients"
	"github.com/vrajeshshah/payvault/internal/database"
	"github.com/vrajeshshah/payvault/internal/settings"
	"github.com/wailsapp/wails/v3/pkg/application"
)

const (
	startupTimeout = 5 * time.Second
	rpcTimeout     = 1500 * time.Millisecond
)

// DesktopAPI exposes the frontend-safe application methods over Wails IPC.
// Lifecycle teardown remains Go-internal so WebView callers cannot close SQLite directly.
type DesktopAPI struct {
	svc     *appservice.Service
	clients *clients.Store
}

func withRPCTimeout(ctx context.Context) (context.Context, context.CancelFunc) {
	return context.WithTimeout(ctx, rpcTimeout)
}

// GetAppInfo returns application metadata, schema version, database path, and active theme.
func (a *DesktopAPI) GetAppInfo(ctx context.Context) (appservice.AppInfo, error) {
	callCtx, cancel := withRPCTimeout(ctx)
	defer cancel()
	return a.svc.GetAppInfo(callCtx)
}

// GetTheme returns the persisted UI theme preference ("dark" or "light").
func (a *DesktopAPI) GetTheme(ctx context.Context) (string, error) {
	callCtx, cancel := withRPCTimeout(ctx)
	defer cancel()
	return a.svc.GetTheme(callCtx)
}

// SetTheme validates and persists the UI theme preference.
func (a *DesktopAPI) SetTheme(ctx context.Context, theme string) error {
	callCtx, cancel := withRPCTimeout(ctx)
	defer cancel()
	return a.svc.SetTheme(callCtx, theme)
}

// ListClients returns a bounded, filtered page of clients.
func (a *DesktopAPI) ListClients(ctx context.Context, filter clients.ListClientsFilter) (clients.ClientPage, error) {
	callCtx, cancel := withRPCTimeout(ctx)
	defer cancel()
	return a.clients.ListClients(callCtx, filter)
}

// GetClient retrieves a single client by ID.
func (a *DesktopAPI) GetClient(ctx context.Context, id string) (clients.Client, error) {
	callCtx, cancel := withRPCTimeout(ctx)
	defer cancel()
	return a.clients.GetClient(callCtx, id)
}

// CreateClient validates and persists a new active client record.
func (a *DesktopAPI) CreateClient(ctx context.Context, input clients.ClientInput) (clients.Client, error) {
	callCtx, cancel := withRPCTimeout(ctx)
	defer cancel()
	return a.clients.CreateClient(callCtx, input)
}

// UpdateClient validates and updates editable fields of an existing client.
func (a *DesktopAPI) UpdateClient(ctx context.Context, id string, input clients.ClientInput) (clients.Client, error) {
	callCtx, cancel := withRPCTimeout(ctx)
	defer cancel()
	return a.clients.UpdateClient(callCtx, id, input)
}

// SetClientStatus transitions a client between active and archived states.
func (a *DesktopAPI) SetClientStatus(ctx context.Context, id string, status string) (clients.Client, error) {
	callCtx, cancel := withRPCTimeout(ctx)
	defer cancel()
	return a.clients.SetClientStatus(callCtx, id, status)
}

// ListServices returns a bounded page of services for a client.
func (a *DesktopAPI) ListServices(ctx context.Context, filter clients.ListServicesFilter) (clients.ServicePage, error) {
	callCtx, cancel := withRPCTimeout(ctx)
	defer cancel()
	return a.clients.ListServices(callCtx, filter)
}

// CreateService validates and persists a new service belonging to an existing client.
func (a *DesktopAPI) CreateService(ctx context.Context, input clients.ServiceInput) (clients.Service, error) {
	callCtx, cancel := withRPCTimeout(ctx)
	defer cancel()
	return a.clients.CreateService(callCtx, input)
}

// UpdateService validates and updates a service's editable fields.
func (a *DesktopAPI) UpdateService(ctx context.Context, id string, input clients.ServiceInput) (clients.Service, error) {
	callCtx, cancel := withRPCTimeout(ctx)
	defer cancel()
	return a.clients.UpdateService(callCtx, id, input)
}

// SetServiceStatus transitions a service between active, restricted, and inactive states.
func (a *DesktopAPI) SetServiceStatus(ctx context.Context, id string, status string, reason string) (clients.Service, error) {
	callCtx, cancel := withRPCTimeout(ctx)
	defer cancel()
	return a.clients.SetServiceStatus(callCtx, id, status, reason)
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
	svc, clientStore, err := initAppService(startupCtx, dbPath, logger)
	cancel()
	if err != nil {
		return err
	}
	defer shutdownService(svc, logger)

	distFS, err := embeddedFrontend(assets)
	if err != nil {
		return err
	}

	return startApp(buildAppOptions(svc, clientStore, distFS, logger), mainWindowOptions())
}

func startDesktopApp(opts application.Options, winOpts application.WebviewWindowOptions) error {
	app := application.New(opts)
	app.Window.NewWithOptions(winOpts)
	return app.Run()
}

func initAppService(ctx context.Context, dbPath string, logger *slog.Logger) (*appservice.Service, *clients.Store, error) {
	db, err := database.Open(ctx, dbPath, logger)
	if err != nil {
		return nil, nil, fmt.Errorf("open database: %w", err)
	}

	store, err := settings.New(db.SQL(), logger)
	if err != nil {
		closeDB(db, logger, "settings init error")
		return nil, nil, fmt.Errorf("initialize settings store: %w", err)
	}

	clientStore, err := clients.New(db.SQL(), logger)
	if err != nil {
		closeDB(db, logger, "clients init error")
		return nil, nil, fmt.Errorf("initialize clients store: %w", err)
	}

	svc, err := appservice.New(db, store, logger)
	if err != nil {
		closeDB(db, logger, "service init error")
		return nil, nil, fmt.Errorf("initialize app service: %w", err)
	}
	return svc, clientStore, nil
}

func embeddedFrontend(fsys fs.FS) (fs.FS, error) {
	distFS, err := fs.Sub(fsys, "frontend/dist")
	if err != nil {
		return nil, fmt.Errorf("locate embedded frontend assets: %w", err)
	}
	return distFS, nil
}

func buildAppOptions(svc *appservice.Service, clientStore *clients.Store, distFS fs.FS, logger *slog.Logger) application.Options {
	api := &DesktopAPI{svc: svc, clients: clientStore}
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
