package clients_test

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/vrajeshshah/payvault/internal/clients"
	"github.com/vrajeshshah/payvault/internal/database"
)

func openTestStore(t *testing.T, dbPath string) (*database.DB, *clients.Store) {
	t.Helper()
	db, err := database.Open(context.Background(), dbPath, nil)
	if err != nil {
		t.Fatalf("database.Open() error: %v", err)
	}
	store, err := clients.New(db.SQL(), nil)
	if err != nil {
		_ = db.Close()
		t.Fatalf("clients.New() error: %v", err)
	}
	return db, store
}

func TestNewRejectsNilDB(t *testing.T) {
	t.Parallel()
	if _, err := clients.New(nil, nil); !errors.Is(err, clients.ErrNilDB) {
		t.Fatalf("New(nil, nil) err = %v, want ErrNilDB", err)
	}
}

func TestClientCRUDAndStatusRoundtripAcrossReopen(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	dbPath := filepath.Join(t.TempDir(), "clients.db")

	db, store := openTestStore(t, dbPath)
	created, err := store.CreateClient(ctx, clients.ClientInput{
		Name:        "  Acme Studio  ",
		ContactName: "  Ada Lovelace ",
		Email:       "  ada@acme.example  ",
		Phone:       "  +1-555-0100 ",
		Notes:       "  Primary retainer account  ",
	})
	if err != nil {
		_ = db.Close()
		t.Fatalf("CreateClient() error: %v", err)
	}
	if len(created.ID) != 32 {
		t.Fatalf("expected 32-char hex ID, got %q", created.ID)
	}
	if created.Name != "Acme Studio" || created.ContactName != "Ada Lovelace" || created.Email != "ada@acme.example" {
		t.Fatalf("CreateClient() did not trim fields: %+v", created)
	}
	if created.Phone != "+1-555-0100" || created.Notes != "Primary retainer account" {
		t.Fatalf("CreateClient() did not trim phone/notes: %+v", created)
	}
	if created.Status != clients.StatusActive {
		t.Fatalf("CreateClient() status = %q, want active", created.Status)
	}
	if _, err := time.Parse(time.RFC3339, created.CreatedAt); err != nil {
		t.Fatalf("invalid CreatedAt timestamp %q: %v", created.CreatedAt, err)
	}

	got, err := store.GetClient(ctx, created.ID)
	if err != nil {
		_ = db.Close()
		t.Fatalf("GetClient() error: %v", err)
	}
	if got != created {
		t.Fatalf("GetClient() = %+v, want %+v", got, created)
	}

	updated, err := store.UpdateClient(ctx, created.ID, clients.ClientInput{
		Name:        "  Acme Holdings ",
		ContactName: "Grace Hopper",
		Email:       "grace@acme.example",
		Phone:       "+1-555-0199",
		Notes:       "Updated contact",
	})
	if err != nil {
		_ = db.Close()
		t.Fatalf("UpdateClient() error: %v", err)
	}
	if updated.Name != "Acme Holdings" || updated.Email != "grace@acme.example" || updated.Status != clients.StatusActive {
		t.Fatalf("UpdateClient() unexpected result: %+v", updated)
	}

	archived, err := store.SetClientStatus(ctx, created.ID, clients.StatusArchived)
	if err != nil {
		_ = db.Close()
		t.Fatalf("SetClientStatus(archived) error: %v", err)
	}
	if archived.Status != clients.StatusArchived {
		t.Fatalf("archived status = %q, want archived", archived.Status)
	}
	if err := db.Close(); err != nil {
		t.Fatalf("first Close() error: %v", err)
	}

	db2, store2 := openTestStore(t, dbPath)
	t.Cleanup(func() {
		if closeErr := db2.Close(); closeErr != nil {
			t.Errorf("second Close() error: %v", closeErr)
		}
	})
	reloaded, err := store2.GetClient(ctx, created.ID)
	if err != nil {
		t.Fatalf("reopened GetClient() error: %v", err)
	}
	if reloaded.Name != "Acme Holdings" || reloaded.Status != clients.StatusArchived {
		t.Fatalf("reopened client mismatch: %+v", reloaded)
	}

	reactivated, err := store2.SetClientStatus(ctx, created.ID, clients.StatusActive)
	if err != nil {
		t.Fatalf("SetClientStatus(active) error: %v", err)
	}
	if reactivated.Status != clients.StatusActive {
		t.Fatalf("reactivated status = %q, want active", reactivated.Status)
	}
}

func TestClientValidationAndNotFoundErrors(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	db, store := openTestStore(t, filepath.Join(t.TempDir(), "validate.db"))
	t.Cleanup(func() { _ = db.Close() })

	invalidInputs := []struct {
		name  string
		input clients.ClientInput
	}{
		{"empty name", clients.ClientInput{Name: "   "}},
		{"oversized name", clients.ClientInput{Name: strings.Repeat("a", 161)}},
		{"oversized contact", clients.ClientInput{Name: "Valid", ContactName: strings.Repeat("c", 161)}},
		{"oversized phone", clients.ClientInput{Name: "Valid", Phone: strings.Repeat("1", 41)}},
		{"oversized notes", clients.ClientInput{Name: "Valid", Notes: strings.Repeat("n", 2001)}},
		{"oversized email", clients.ClientInput{Name: "Valid", Email: strings.Repeat("e", 246) + "@test.com"}},
		{"bare email", clients.ClientInput{Name: "Valid", Email: "not-an-email"}},
		{"display name email", clients.ClientInput{Name: "Valid", Email: "Alice <a@b.com>"}},
		{"no dot domain", clients.ClientInput{Name: "Valid", Email: "alice@nodot"}},
		{"trailing dot domain", clients.ClientInput{Name: "Valid", Email: "alice@example."}},
	}
	for _, tc := range invalidInputs {
		if _, err := store.CreateClient(ctx, tc.input); !errors.Is(err, clients.ErrInvalidInput) {
			t.Fatalf("%s: CreateClient() err = %v, want ErrInvalidInput", tc.name, err)
		}
	}

	if _, err := store.GetClient(ctx, "   "); !errors.Is(err, clients.ErrInvalidInput) {
		t.Fatalf("GetClient(blank) err = %v, want ErrInvalidInput", err)
	}
	if _, err := store.GetClient(ctx, "missing-id"); !errors.Is(err, clients.ErrNotFound) {
		t.Fatalf("GetClient(missing) err = %v, want ErrNotFound", err)
	}
	if _, err := store.UpdateClient(ctx, "missing-id", clients.ClientInput{Name: "Valid"}); !errors.Is(err, clients.ErrNotFound) {
		t.Fatalf("UpdateClient(missing) err = %v, want ErrNotFound", err)
	}
	if _, err := store.UpdateClient(ctx, "", clients.ClientInput{Name: "Valid"}); !errors.Is(err, clients.ErrInvalidInput) {
		t.Fatalf("UpdateClient(blank id) err = %v, want ErrInvalidInput", err)
	}
	if _, err := store.UpdateClient(ctx, "some-id", clients.ClientInput{Name: ""}); !errors.Is(err, clients.ErrInvalidInput) {
		t.Fatalf("UpdateClient(invalid input) err = %v, want ErrInvalidInput", err)
	}
	if _, err := store.SetClientStatus(ctx, "", clients.StatusActive); !errors.Is(err, clients.ErrInvalidInput) {
		t.Fatalf("SetClientStatus(blank id) err = %v, want ErrInvalidInput", err)
	}
	if _, err := store.SetClientStatus(ctx, "missing-id", clients.StatusActive); !errors.Is(err, clients.ErrNotFound) {
		t.Fatalf("SetClientStatus(missing) err = %v, want ErrNotFound", err)
	}
	if _, err := store.SetClientStatus(ctx, "any-id", "deleted"); !errors.Is(err, clients.ErrInvalidStatus) {
		t.Fatalf("SetClientStatus(deleted) err = %v, want ErrInvalidStatus", err)
	}
	if _, err := store.ListClients(ctx, clients.ListClientsFilter{Status: "unknown"}); !errors.Is(err, clients.ErrInvalidStatus) {
		t.Fatalf("ListClients(invalid status) err = %v, want ErrInvalidStatus", err)
	}
}

func TestListClientsPaginationFilteringAndLikeEscaping(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	db, store := openTestStore(t, filepath.Join(t.TempDir(), "list.db"))
	t.Cleanup(func() { _ = db.Close() })

	// Empty DB serializes items as [] instead of null.
	emptyPage, err := store.ListClients(ctx, clients.ListClientsFilter{})
	if err != nil {
		t.Fatalf("empty ListClients() error: %v", err)
	}
	if emptyPage.Total != 0 || emptyPage.Limit != clients.DefaultPageLimit || emptyPage.Offset != 0 {
		t.Fatalf("unexpected empty page metadata: %+v", emptyPage)
	}
	raw, err := json.Marshal(emptyPage)
	if err != nil {
		t.Fatalf("json.Marshal() error: %v", err)
	}
	if !strings.Contains(string(raw), `"items":[]`) {
		t.Fatalf("expected non-null empty items slice, got %s", raw)
	}

	const totalClients = 110
	for i := range totalClients {
		name := fmt.Sprintf("Client %03d", i)
		if i == 0 {
			name = "Special 100%_Name"
		}
		created, createErr := store.CreateClient(ctx, clients.ClientInput{
			Name:        name,
			ContactName: fmt.Sprintf("Contact %03d", i),
			Email:       fmt.Sprintf("user%03d@example.com", i),
		})
		if createErr != nil {
			t.Fatalf("CreateClient(%d) error: %v", i, createErr)
		}
		if i%5 == 0 {
			if _, statusErr := store.SetClientStatus(ctx, created.ID, clients.StatusArchived); statusErr != nil {
				t.Fatalf("SetClientStatus(archived, %d) error: %v", i, statusErr)
			}
		}
	}

	// Limit > MaxPageLimit clamped to 100; negative offset clamped to 0.
	capped, err := store.ListClients(ctx, clients.ListClientsFilter{Limit: 500, Offset: -10})
	if err != nil {
		t.Fatalf("ListClients(capped) error: %v", err)
	}
	if capped.Total != totalClients || capped.Limit != clients.MaxPageLimit || capped.Offset != 0 || len(capped.Items) != clients.MaxPageLimit {
		t.Fatalf("capped page mismatch: total=%d limit=%d offset=%d len=%d", capped.Total, capped.Limit, capped.Offset, len(capped.Items))
	}

	// Default limit when <= 0.
	defPage, err := store.ListClients(ctx, clients.ListClientsFilter{Limit: 0, Offset: 100})
	if err != nil {
		t.Fatalf("ListClients(default) error: %v", err)
	}
	if defPage.Total != totalClients || defPage.Limit != clients.DefaultPageLimit || len(defPage.Items) != 10 {
		t.Fatalf("default page mismatch: total=%d limit=%d len=%d", defPage.Total, defPage.Limit, len(defPage.Items))
	}

	// Status filter counts (110 / 5 = 22 archived, 88 active).
	archivedPage, err := store.ListClients(ctx, clients.ListClientsFilter{Status: clients.StatusArchived, Limit: 100})
	if err != nil {
		t.Fatalf("ListClients(archived) error: %v", err)
	}
	if archivedPage.Total != 22 || len(archivedPage.Items) != 22 {
		t.Fatalf("archived page mismatch: total=%d len=%d", archivedPage.Total, len(archivedPage.Items))
	}

	activePage, err := store.ListClients(ctx, clients.ListClientsFilter{Status: clients.StatusActive, Limit: 100})
	if err != nil {
		t.Fatalf("ListClients(active) error: %v", err)
	}
	if activePage.Total != 88 || len(activePage.Items) != 88 {
		t.Fatalf("active page mismatch: total=%d len=%d", activePage.Total, len(activePage.Items))
	}

	// LIKE wildcard escaping: "%_" must match only literal "Special 100%_Name".
	likePage, err := store.ListClients(ctx, clients.ListClientsFilter{Search: "100%_"})
	if err != nil {
		t.Fatalf("ListClients(search literal wildcard) error: %v", err)
	}
	if likePage.Total != 1 || likePage.Items[0].Name != "Special 100%_Name" {
		t.Fatalf("wildcard search mismatch: %+v", likePage)
	}

	// Single wildcard "%" alone must not match unrelated rows.
	pctPage, err := store.ListClients(ctx, clients.ListClientsFilter{Search: "%"})
	if err != nil {
		t.Fatalf("ListClients(search %%) error: %v", err)
	}
	if pctPage.Total != 1 {
		t.Fatalf("percent search expected 1 literal match, got %d", pctPage.Total)
	}
}

func TestServicesLifecycleAndValidation(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	db, store := openTestStore(t, filepath.Join(t.TempDir(), "services.db"))
	t.Cleanup(func() { _ = db.Close() })

	// Non-existent client_id returns ErrNotFound without creating rows.
	if _, err := store.CreateService(ctx, clients.ServiceInput{
		ClientID: "does-not-exist",
		Name:     "Managed Hosting",
	}); !errors.Is(err, clients.ErrNotFound) {
		t.Fatalf("CreateService(missing client) err = %v, want ErrNotFound", err)
	}
	if _, err := store.ListServices(ctx, clients.ListServicesFilter{ClientID: "does-not-exist"}); !errors.Is(err, clients.ErrNotFound) {
		t.Fatalf("ListServices(missing client) err = %v, want ErrNotFound", err)
	}
	if _, err := store.ListServices(ctx, clients.ListServicesFilter{ClientID: "   "}); !errors.Is(err, clients.ErrInvalidInput) {
		t.Fatalf("ListServices(blank client) err = %v, want ErrInvalidInput", err)
	}

	client, err := store.CreateClient(ctx, clients.ClientInput{Name: "Northwind"})
	if err != nil {
		t.Fatalf("CreateClient() error: %v", err)
	}

	// Valid client with zero services returns empty non-nil slice.
	emptySvcs, err := store.ListServices(ctx, clients.ListServicesFilter{ClientID: client.ID})
	if err != nil {
		t.Fatalf("empty ListServices() error: %v", err)
	}
	if emptySvcs.Total != 0 || emptySvcs.Items == nil {
		t.Fatalf("unexpected empty service page: %+v", emptySvcs)
	}

	svc, err := store.CreateService(ctx, clients.ServiceInput{
		ClientID:    client.ID,
		Name:        "  Managed Hosting  ",
		Description: "  Production cluster  ",
	})
	if err != nil {
		t.Fatalf("CreateService() error: %v", err)
	}
	if svc.Name != "Managed Hosting" || svc.Description != "Production cluster" || svc.Status != clients.ServiceActive {
		t.Fatalf("CreateService() unexpected result: %+v", svc)
	}

	updated, err := store.UpdateService(ctx, svc.ID, clients.ServiceInput{
		ClientID:    "ignored-client-id",
		Name:        "Managed Cloud",
		Description: "Updated description",
	})
	if err != nil {
		t.Fatalf("UpdateService() error: %v", err)
	}
	if updated.ClientID != client.ID || updated.Name != "Managed Cloud" || updated.Description != "Updated description" {
		t.Fatalf("UpdateService() unexpected result: %+v", updated)
	}

	restricted, err := store.SetServiceStatus(ctx, svc.ID, clients.ServiceRestricted, "  Invoice overdue 14 days  ")
	if err != nil {
		t.Fatalf("SetServiceStatus(restricted) error: %v", err)
	}
	if restricted.Status != clients.ServiceRestricted || restricted.RestrictionReason != "Invoice overdue 14 days" {
		t.Fatalf("restricted service mismatch: %+v", restricted)
	}
	if _, err := time.Parse(time.RFC3339, restricted.RestrictedAt); err != nil {
		t.Fatalf("invalid RestrictedAt %q: %v", restricted.RestrictedAt, err)
	}

	inactive, err := store.SetServiceStatus(ctx, svc.ID, clients.ServiceInactive, "should be cleared")
	if err != nil {
		t.Fatalf("SetServiceStatus(inactive) error: %v", err)
	}
	if inactive.Status != clients.ServiceInactive || inactive.RestrictionReason != "" || inactive.RestrictedAt != "" {
		t.Fatalf("inactive service should clear restriction fields: %+v", inactive)
	}

	if _, err := store.SetServiceStatus(ctx, svc.ID, clients.ServiceRestricted, "Paused again"); err != nil {
		t.Fatalf("second restrict error: %v", err)
	}
	reactivated, err := store.SetServiceStatus(ctx, svc.ID, clients.ServiceActive, "")
	if err != nil {
		t.Fatalf("SetServiceStatus(active) error: %v", err)
	}
	if reactivated.Status != clients.ServiceActive || reactivated.RestrictionReason != "" || reactivated.RestrictedAt != "" {
		t.Fatalf("reactivated service should clear restriction fields: %+v", reactivated)
	}

	// Pagination check.
	if _, err := store.CreateService(ctx, clients.ServiceInput{ClientID: client.ID, Name: "DNS Hosting"}); err != nil {
		t.Fatalf("CreateService(DNS) error: %v", err)
	}
	page, err := store.ListServices(ctx, clients.ListServicesFilter{ClientID: client.ID, Limit: 1, Offset: 0})
	if err != nil {
		t.Fatalf("ListServices(page 1) error: %v", err)
	}
	if page.Total != 2 || len(page.Items) != 1 || page.Items[0].Name != "DNS Hosting" {
		t.Fatalf("unexpected service page 1: %+v", page)
	}

	// Error paths.
	if _, err := store.CreateService(ctx, clients.ServiceInput{ClientID: client.ID, Name: ""}); !errors.Is(err, clients.ErrInvalidInput) {
		t.Fatalf("CreateService(empty name) err = %v, want ErrInvalidInput", err)
	}
	if _, err := store.CreateService(ctx, clients.ServiceInput{Name: "No client"}); !errors.Is(err, clients.ErrInvalidInput) {
		t.Fatalf("CreateService(empty client) err = %v, want ErrInvalidInput", err)
	}
	if _, err := store.UpdateService(ctx, "missing-svc", clients.ServiceInput{Name: "Valid"}); !errors.Is(err, clients.ErrNotFound) {
		t.Fatalf("UpdateService(missing) err = %v, want ErrNotFound", err)
	}
	if _, err := store.UpdateService(ctx, "", clients.ServiceInput{Name: "Valid"}); !errors.Is(err, clients.ErrInvalidInput) {
		t.Fatalf("UpdateService(blank id) err = %v, want ErrInvalidInput", err)
	}
	if _, err := store.SetServiceStatus(ctx, "missing-svc", clients.ServiceActive, ""); !errors.Is(err, clients.ErrNotFound) {
		t.Fatalf("SetServiceStatus(missing) err = %v, want ErrNotFound", err)
	}
	if _, err := store.SetServiceStatus(ctx, "", clients.ServiceActive, ""); !errors.Is(err, clients.ErrInvalidInput) {
		t.Fatalf("SetServiceStatus(blank id) err = %v, want ErrInvalidInput", err)
	}
	if _, err := store.SetServiceStatus(ctx, svc.ID, "paused", ""); !errors.Is(err, clients.ErrInvalidStatus) {
		t.Fatalf("SetServiceStatus(invalid) err = %v, want ErrInvalidStatus", err)
	}
	if _, err := store.SetServiceStatus(ctx, svc.ID, clients.ServiceRestricted, strings.Repeat("r", 2001)); !errors.Is(err, clients.ErrInvalidInput) {
		t.Fatalf("SetServiceStatus(oversized reason) err = %v, want ErrInvalidInput", err)
	}
}

func TestConcurrentDistinctStoresIsolation(t *testing.T) {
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
			dbPath := filepath.Join(baseDir, fmt.Sprintf("tenant-%d.db", id))
			db, store := openTestStore(t, dbPath)
			defer func() {
				if closeErr := db.Close(); closeErr != nil {
					errCh <- closeErr
				}
			}()

			name := fmt.Sprintf("Tenant Client %d", id)
			client, err := store.CreateClient(ctx, clients.ClientInput{
				Name:  name,
				Email: fmt.Sprintf("t%d@example.com", id),
			})
			if err != nil {
				errCh <- err
				return
			}
			svc, err := store.CreateService(ctx, clients.ServiceInput{
				ClientID: client.ID,
				Name:     fmt.Sprintf("Service %d", id),
			})
			if err != nil {
				errCh <- err
				return
			}
			page, err := store.ListClients(ctx, clients.ListClientsFilter{})
			if err != nil {
				errCh <- err
				return
			}
			if page.Total != 1 || page.Items[0].Name != name {
				errCh <- fmt.Errorf("worker %d client bleed: %+v", id, page)
				return
			}
			svcs, err := store.ListServices(ctx, clients.ListServicesFilter{ClientID: client.ID})
			if err != nil {
				errCh <- err
				return
			}
			if svcs.Total != 1 || svcs.Items[0].ID != svc.ID {
				errCh <- fmt.Errorf("worker %d service bleed: %+v", id, svcs)
			}
		}(i)
	}

	wg.Wait()
	close(errCh)
	for err := range errCh {
		t.Fatalf("concurrent store isolation failure: %v", err)
	}
}
