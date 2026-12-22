package appservice_test

import (
	"context"
	"errors"
	"fmt"
	"path/filepath"
	"sync"
	"testing"

	"github.com/vrajeshshah/payvault/internal/appinfo"
	"github.com/vrajeshshah/payvault/internal/appservice"
	"github.com/vrajeshshah/payvault/internal/database"
	"github.com/vrajeshshah/payvault/internal/settings"
)

func newTestService(t *testing.T, dbPath string) *appservice.Service {
	t.Helper()
	db, err := database.Open(context.Background(), dbPath, nil)
	if err != nil {
		t.Fatalf("database.Open() error: %v", err)
	}
	store, err := settings.New(db.SQL(), nil)
	if err != nil {
		_ = db.Close()
		t.Fatalf("settings.New() error: %v", err)
	}
	svc, err := appservice.New(db, store, nil)
	if err != nil {
		_ = db.Close()
		t.Fatalf("appservice.New() error: %v", err)
	}
	return svc
}

func TestNewValidatesDependencies(t *testing.T) {
	t.Parallel()
	db, err := database.Open(context.Background(), filepath.Join(t.TempDir(), "pv.db"), nil)
	if err != nil {
		t.Fatalf("database.Open() error: %v", err)
	}
	t.Cleanup(func() {
		_ = db.Close()
	})
	store, err := settings.New(db.SQL(), nil)
	if err != nil {
		t.Fatalf("settings.New() error: %v", err)
	}

	if _, err := appservice.New(nil, store, nil); !errors.Is(err, appservice.ErrNilDB) {
		t.Fatalf("New(nil, store) err = %v, want ErrNilDB", err)
	}
	if _, err := appservice.New(db, nil, nil); !errors.Is(err, appservice.ErrNilStore) {
		t.Fatalf("New(db, nil) err = %v, want ErrNilStore", err)
	}
}

func TestGetAppInfoAndThemeRoundtrip(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	dbPath := filepath.Join(t.TempDir(), "payvault.db")
	svc := newTestService(t, dbPath)
	t.Cleanup(func() {
		if err := svc.Shutdown(); err != nil {
			t.Errorf("Shutdown() error: %v", err)
		}
	})

	info, err := svc.GetAppInfo(ctx)
	if err != nil {
		t.Fatalf("GetAppInfo() error: %v", err)
	}
	if info.Name != appinfo.Name {
		t.Fatalf("Name = %q, want %q", info.Name, appinfo.Name)
	}
	if info.Version != "0.1.0" {
		t.Fatalf("Version = %q, want 0.1.0", info.Version)
	}
	if info.SchemaVersion != 1 {
		t.Fatalf("SchemaVersion = %d, want 1", info.SchemaVersion)
	}
	if info.DatabasePath != dbPath {
		t.Fatalf("DatabasePath = %q, want %q", info.DatabasePath, dbPath)
	}
	if info.Theme != settings.ThemeDark {
		t.Fatalf("Theme = %q, want dark", info.Theme)
	}

	if err := svc.SetTheme(ctx, settings.ThemeLight); err != nil {
		t.Fatalf("SetTheme(light) error: %v", err)
	}
	theme, err := svc.GetTheme(ctx)
	if err != nil {
		t.Fatalf("GetTheme() error: %v", err)
	}
	if theme != settings.ThemeLight {
		t.Fatalf("GetTheme() = %q, want light", theme)
	}

	if err := svc.SetTheme(ctx, "system"); !errors.Is(err, settings.ErrInvalidTheme) {
		t.Fatalf("SetTheme(system) err = %v, want ErrInvalidTheme", err)
	}

	if err := svc.Shutdown(); err != nil {
		t.Fatalf("Shutdown() error: %v", err)
	}
	if _, err := svc.GetAppInfo(ctx); err == nil {
		t.Fatal("GetAppInfo() after Shutdown() succeeded, want error")
	}
}

func TestConcurrentDistinctServicesIsolation(t *testing.T) {
	t.Parallel()
	const workers = 6
	ctx := context.Background()
	baseDir := t.TempDir()

	var wg sync.WaitGroup
	errCh := make(chan error, workers)

	for i := range workers {
		wg.Add(1)
		go func(id int) {
			defer wg.Done()
			dbPath := filepath.Join(baseDir, fmt.Sprintf("svc-%d.db", id))
			db, err := database.Open(ctx, dbPath, nil)
			if err != nil {
				errCh <- err
				return
			}
			store, err := settings.New(db.SQL(), nil)
			if err != nil {
				_ = db.Close()
				errCh <- err
				return
			}
			svc, err := appservice.New(db, store, nil)
			if err != nil {
				_ = db.Close()
				errCh <- err
				return
			}
			defer func() {
				if closeErr := svc.Shutdown(); closeErr != nil {
					errCh <- closeErr
				}
			}()

			wantTheme := settings.ThemeDark
			if id%2 == 1 {
				wantTheme = settings.ThemeLight
			}
			if err := svc.SetTheme(ctx, wantTheme); err != nil {
				errCh <- err
				return
			}
			info, err := svc.GetAppInfo(ctx)
			if err != nil {
				errCh <- err
				return
			}
			if info.DatabasePath != dbPath || info.Theme != wantTheme || info.SchemaVersion != 1 {
				errCh <- fmt.Errorf("svc %d unexpected info: %+v", id, info)
			}
		}(i)
	}

	wg.Wait()
	close(errCh)
	for err := range errCh {
		t.Fatalf("concurrent service isolation failure: %v", err)
	}
}
