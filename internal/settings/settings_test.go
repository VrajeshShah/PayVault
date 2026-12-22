package settings_test

import (
	"context"
	"errors"
	"fmt"
	"path/filepath"
	"sync"
	"testing"

	"github.com/vrajeshshah/payvault/internal/database"
	"github.com/vrajeshshah/payvault/internal/settings"
)

func openTestStore(tb testing.TB, dbPath string) (*database.DB, *settings.Store) {
	tb.Helper()
	db, err := database.Open(context.Background(), dbPath, nil)
	if err != nil {
		tb.Fatalf("database.Open() error: %v", err)
	}
	store, err := settings.New(db.SQL(), nil)
	if err != nil {
		_ = db.Close()
		tb.Fatalf("settings.New() error: %v", err)
	}
	return db, store
}

func TestNewRejectsNilDB(t *testing.T) {
	t.Parallel()
	store, err := settings.New(nil, nil)
	if !errors.Is(err, settings.ErrNilDB) {
		t.Fatalf("New(nil) err = %v, want ErrNilDB", err)
	}
	if store != nil {
		t.Fatal("New(nil) returned non-nil store")
	}
}

func TestThemeDefaultAndPersistenceAcrossReopen(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	dbPath := filepath.Join(t.TempDir(), "payvault.db")

	db1, store1 := openTestStore(t, dbPath)
	got, err := store1.GetTheme(ctx)
	if err != nil {
		t.Fatalf("initial GetTheme() error: %v", err)
	}
	if got != settings.ThemeDark {
		t.Fatalf("initial GetTheme() = %q, want %q", got, settings.ThemeDark)
	}
	if err := store1.SetTheme(ctx, settings.ThemeLight); err != nil {
		t.Fatalf("SetTheme(light) error: %v", err)
	}
	if err := db1.Close(); err != nil {
		t.Fatalf("db1.Close() error: %v", err)
	}

	db2, store2 := openTestStore(t, dbPath)
	got, err = store2.GetTheme(ctx)
	if err != nil {
		t.Fatalf("reopened GetTheme() error: %v", err)
	}
	if got != settings.ThemeLight {
		t.Fatalf("reopened GetTheme() = %q, want %q", got, settings.ThemeLight)
	}
	if err := store2.SetTheme(ctx, settings.ThemeDark); err != nil {
		t.Fatalf("SetTheme(dark) error: %v", err)
	}
	if err := db2.Close(); err != nil {
		t.Fatalf("db2.Close() error: %v", err)
	}

	db3, store3 := openTestStore(t, dbPath)
	t.Cleanup(func() {
		if closeErr := db3.Close(); closeErr != nil {
			t.Errorf("db3.Close() error: %v", closeErr)
		}
	})
	got, err = store3.GetTheme(ctx)
	if err != nil {
		t.Fatalf("second reopen GetTheme() error: %v", err)
	}
	if got != settings.ThemeDark {
		t.Fatalf("second reopen GetTheme() = %q, want %q", got, settings.ThemeDark)
	}
}

func TestSetThemeRejectsInvalidValuesWithoutMutation(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	db, store := openTestStore(t, filepath.Join(t.TempDir(), "payvault.db"))
	t.Cleanup(func() {
		if closeErr := db.Close(); closeErr != nil {
			t.Errorf("db.Close() error: %v", closeErr)
		}
	})

	if err := store.SetTheme(ctx, settings.ThemeLight); err != nil {
		t.Fatalf("setup SetTheme(light) error: %v", err)
	}

	invalid := []string{
		"",
		" ",
		"system",
		"DARK",
		"Light",
		"blue",
		"dark ",
		" light",
		"dark\n",
		"auto",
		"default",
	}
	for _, candidate := range invalid {
		err := store.SetTheme(ctx, candidate)
		if !errors.Is(err, settings.ErrInvalidTheme) {
			t.Fatalf("SetTheme(%q) err = %v, want ErrInvalidTheme", candidate, err)
		}
		persisted, getErr := store.GetTheme(ctx)
		if getErr != nil {
			t.Fatalf("GetTheme() after rejected %q error: %v", candidate, getErr)
		}
		if persisted != settings.ThemeLight {
			t.Fatalf("persisted theme after %q = %q, want light", candidate, persisted)
		}
	}
}

func TestGetThemeRejectsCorruptedStoredValue(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	db, store := openTestStore(t, filepath.Join(t.TempDir(), "payvault.db"))
	t.Cleanup(func() {
		if closeErr := db.Close(); closeErr != nil {
			t.Errorf("db.Close() error: %v", closeErr)
		}
	})

	if err := store.Set(ctx, settings.KeyTheme, "solarized"); err != nil {
		t.Fatalf("Set corrupted theme error: %v", err)
	}
	if _, err := store.GetTheme(ctx); !errors.Is(err, settings.ErrInvalidTheme) {
		t.Fatalf("GetTheme() err = %v, want ErrInvalidTheme", err)
	}
}

func TestKeyValidation(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	db, store := openTestStore(t, filepath.Join(t.TempDir(), "payvault.db"))
	t.Cleanup(func() {
		if closeErr := db.Close(); closeErr != nil {
			t.Errorf("db.Close() error: %v", closeErr)
		}
	})

	if _, _, err := store.Get(ctx, "  "); !errors.Is(err, settings.ErrEmptyKey) {
		t.Fatalf("Get(blank) err = %v, want ErrEmptyKey", err)
	}
	if err := store.Set(ctx, "", "value"); !errors.Is(err, settings.ErrEmptyKey) {
		t.Fatalf("Set(empty) err = %v, want ErrEmptyKey", err)
	}
}

func FuzzSetThemeValidation(f *testing.F) {
	for _, seed := range []string{"", "dark", "light", "system", "DARK", "Light", " dark", "blue"} {
		f.Add(seed)
	}
	ctx := context.Background()
	db, store := openTestStore(f, filepath.Join(f.TempDir(), "fuzz.db"))
	f.Cleanup(func() {
		_ = db.Close()
	})

	f.Fuzz(func(t *testing.T, input string) {
		err := store.SetTheme(ctx, input)
		isValid := input == settings.ThemeDark || input == settings.ThemeLight
		if isValid && err != nil {
			t.Fatalf("valid input %q returned error: %v", input, err)
		}
		if !isValid && !errors.Is(err, settings.ErrInvalidTheme) {
			t.Fatalf("invalid input %q returned %v, want ErrInvalidTheme", input, err)
		}
	})
}

func TestConcurrentDistinctStoresIsolation(t *testing.T) {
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
			dbPath := filepath.Join(baseDir, fmt.Sprintf("store-%d.db", id))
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
			store, err := settings.New(db.SQL(), nil)
			if err != nil {
				errCh <- err
				return
			}
			wantTheme := settings.ThemeDark
			if id%2 == 1 {
				wantTheme = settings.ThemeLight
			}
			if err := store.SetTheme(ctx, wantTheme); err != nil {
				errCh <- err
				return
			}
			gotTheme, err := store.GetTheme(ctx)
			if err != nil {
				errCh <- err
				return
			}
			if gotTheme != wantTheme {
				errCh <- fmt.Errorf("store %d theme = %q, want %q", id, gotTheme, wantTheme)
			}
			key := "tenant.id"
			wantVal := fmt.Sprintf("user-%d", id)
			if err := store.Set(ctx, key, wantVal); err != nil {
				errCh <- err
				return
			}
			gotVal, ok, err := store.Get(ctx, key)
			if err != nil || !ok || gotVal != wantVal {
				errCh <- fmt.Errorf("store %d key = (%q, %v, %v), want %q", id, gotVal, ok, err, wantVal)
			}
		}(i)
	}

	wg.Wait()
	close(errCh)
	for err := range errCh {
		t.Fatalf("concurrent store isolation failure: %v", err)
	}
}

func TestStoreErrorsOnClosedDBAndCanceledCtx(t *testing.T) {
	db, store := openTestStore(t, filepath.Join(t.TempDir(), "errors.db"))
	canceled, cancel := context.WithCancel(context.Background())
	cancel()

	if err := store.Set(canceled, "k", "v"); err == nil {
		t.Fatalf("expected Set error on canceled ctx")
	}
	if _, _, err := store.Get(canceled, "k"); err == nil {
		t.Fatalf("expected Get error on canceled ctx")
	}
	if _, err := store.GetTheme(canceled); err == nil {
		t.Fatalf("expected GetTheme error on canceled ctx")
	}
	if err := store.SetTheme(canceled, settings.ThemeLight); err == nil {
		t.Fatalf("expected SetTheme error on canceled ctx")
	}

	if err := db.Close(); err != nil {
		t.Fatalf("db.Close() error = %v", err)
	}
	if err := store.Set(context.Background(), "k", "v"); err == nil {
		t.Fatalf("expected Set error on closed db")
	}
}
