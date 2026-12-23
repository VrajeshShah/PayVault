package clients_test

import (
	"bytes"
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"path/filepath"
	"reflect"
	"strings"
	"sync"
	"testing"
	"testing/fstest"
	"time"

	"github.com/pressly/goose/v3"
	"github.com/vrajeshshah/payvault/db/migrations"
	"github.com/vrajeshshah/payvault/internal/clients"
	"github.com/vrajeshshah/payvault/internal/database"
	"github.com/vrajeshshah/payvault/internal/settings"
	_ "modernc.org/sqlite"
)

const integrationTimeout = 1500 * time.Millisecond

func openIntegrationStack(t *testing.T, dbPath string, logger *slog.Logger) (*database.DB, *settings.Store, *clients.Store) {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), integrationTimeout)
	defer cancel()

	db, err := database.Open(ctx, dbPath, logger)
	if err != nil {
		t.Fatalf("database.Open(%q) error: %v", dbPath, err)
	}
	settingsStore, err := settings.New(db.SQL(), logger)
	if err != nil {
		_ = db.Close()
		t.Fatalf("settings.New() error: %v", err)
	}
	clientStore, err := clients.New(db.SQL(), logger)
	if err != nil {
		_ = db.Close()
		t.Fatalf("clients.New() error: %v", err)
	}
	return db, settingsStore, clientStore
}

func assertUTCRFC3339(t *testing.T, label, value string) time.Time {
	t.Helper()
	if !strings.HasSuffix(value, "Z") {
		t.Fatalf("%s = %q, want UTC RFC3339 ending with Z", label, value)
	}
	parsed, err := time.Parse(time.RFC3339, value)
	if err != nil {
		t.Fatalf("%s = %q is not valid RFC3339: %v", label, value, err)
	}
	if parsed.Location() != time.UTC {
		t.Fatalf("%s location = %v, want UTC", label, parsed.Location())
	}
	return parsed
}

func countTableRows(t *testing.T, ctx context.Context, db *sql.DB, table string) int {
	t.Helper()
	var query string
	switch table {
	case "clients":
		query = "SELECT COUNT(*) FROM clients"
	case "services":
		query = "SELECT COUNT(*) FROM services"
	default:
		t.Fatalf("unsupported table %q", table)
	}
	var count int
	if err := db.QueryRowContext(ctx, query).Scan(&count); err != nil {
		t.Fatalf("count %s error: %v", table, err)
	}
	return count
}

func TestIntegrationUpgradeV1ToV2PreservesSettingsAndFKs(t *testing.T) {
	t.Parallel()
	ctx, cancel := context.WithTimeout(context.Background(), integrationTimeout)
	defer cancel()
	dbPath := filepath.Join(t.TempDir(), "v1-upgrade.db")

	rawDB, err := sql.Open("sqlite", dbPath)
	if err != nil {
		t.Fatalf("sql.Open() error: %v", err)
	}
	rawDB.SetMaxOpenConns(1)
	rawDB.SetMaxIdleConns(1)

	v1Data, err := migrations.FS.ReadFile("00001_initial_schema.sql")
	if err != nil {
		_ = rawDB.Close()
		t.Fatalf("read v1 migration error: %v", err)
	}
	v1FS := fstest.MapFS{
		"00001_initial_schema.sql": &fstest.MapFile{Data: v1Data},
	}
	provider, err := goose.NewProvider(goose.DialectSQLite3, rawDB, v1FS)
	if err != nil {
		_ = rawDB.Close()
		t.Fatalf("goose.NewProvider(v1) error: %v", err)
	}
	if _, err := provider.Up(ctx); err != nil {
		_ = rawDB.Close()
		t.Fatalf("apply v1 migration error: %v", err)
	}
	v1Ver, err := provider.GetDBVersion(ctx)
	if err != nil || v1Ver != 1 {
		_ = rawDB.Close()
		t.Fatalf("v1 schema version = %d, err=%v; want 1", v1Ver, err)
	}

	v1Settings, err := settings.New(rawDB, nil)
	if err != nil {
		_ = rawDB.Close()
		t.Fatalf("settings.New(v1) error: %v", err)
	}
	if err := v1Settings.SetTheme(ctx, settings.ThemeLight); err != nil {
		_ = rawDB.Close()
		t.Fatalf("SetTheme(light) on v1 db error: %v", err)
	}
	if err := rawDB.Close(); err != nil {
		t.Fatalf("close v1 db error: %v", err)
	}

	db, settingsStore, clientStore := openIntegrationStack(t, dbPath, nil)
	t.Cleanup(func() {
		if closeErr := db.Close(); closeErr != nil {
			t.Errorf("db.Close() error: %v", closeErr)
		}
	})

	ver, err := db.SchemaVersion(ctx)
	if err != nil {
		t.Fatalf("SchemaVersion() error: %v", err)
	}
	if ver != 2 {
		t.Fatalf("SchemaVersion() = %d, want 2", ver)
	}

	theme, err := settingsStore.GetTheme(ctx)
	if err != nil {
		t.Fatalf("GetTheme() after upgrade error: %v", err)
	}
	if theme != settings.ThemeLight {
		t.Fatalf("theme after upgrade = %q, want %q", theme, settings.ThemeLight)
	}

	for _, table := range []string{"clients", "services"} {
		var name string
		if err := db.SQL().QueryRowContext(
			ctx,
			`SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?`,
			table,
		).Scan(&name); err != nil || name != table {
			t.Fatalf("expected table %q after upgrade, err=%v", table, err)
		}
	}

	for _, idx := range []string{"idx_clients_status_name", "idx_services_client_id"} {
		var name string
		if err := db.SQL().QueryRowContext(
			ctx,
			`SELECT name FROM sqlite_master WHERE type = 'index' AND name = ?`,
			idx,
		).Scan(&name); err != nil || name != idx {
			t.Fatalf("expected index %q after upgrade, err=%v", idx, err)
		}
	}

	var fkEnabled int
	if err := db.SQL().QueryRowContext(ctx, "PRAGMA foreign_keys;").Scan(&fkEnabled); err != nil {
		t.Fatalf("PRAGMA foreign_keys query error: %v", err)
	}
	if fkEnabled != 1 {
		t.Fatalf("PRAGMA foreign_keys = %d, want 1", fkEnabled)
	}

	if _, err := db.SQL().ExecContext(
		ctx,
		`INSERT INTO services (id, client_id, name, created_at, updated_at) VALUES (?, ?, ?, ?, ?)`,
		"orphan-svc-id",
		"nonexistent-client-id",
		"Orphan Service",
		"2026-12-22T00:00:00Z",
		"2026-12-22T00:00:00Z",
	); err == nil {
		t.Fatal("orphan INSERT INTO services succeeded, want foreign key failure")
	}
	if got := countTableRows(t, ctx, db.SQL(), "services"); got != 0 {
		t.Fatalf("services row count after rejected orphan insert = %d, want 0", got)
	}

	// Verify ON DELETE RESTRICT prevents removing a client that still owns a service.
	c, err := clientStore.CreateClient(ctx, clients.ClientInput{Name: "Protected Client"})
	if err != nil {
		t.Fatalf("CreateClient() error: %v", err)
	}
	if _, err := clientStore.CreateService(ctx, clients.ServiceInput{ClientID: c.ID, Name: "Retainer"}); err != nil {
		t.Fatalf("CreateService() error: %v", err)
	}
	if _, err := db.SQL().ExecContext(ctx, `DELETE FROM clients WHERE id = ?`, c.ID); err == nil {
		t.Fatal("DELETE FROM clients with child service succeeded, want ON DELETE RESTRICT failure")
	}
}

func TestIntegrationClientLifecycleAcrossReopen(t *testing.T) {
	t.Parallel()
	ctx, cancel := context.WithTimeout(context.Background(), integrationTimeout)
	defer cancel()
	dbPath := filepath.Join(t.TempDir(), "lifecycle.db")

	db, _, store := openIntegrationStack(t, dbPath, nil)

	// Confirm clients.Store exposes no hard-delete methods.
	storeType := reflect.TypeOf(store)
	for i := range storeType.NumMethod() {
		methodName := strings.ToLower(storeType.Method(i).Name)
		for _, forbidden := range []string{"delete", "remove", "purge", "destroy"} {
			if strings.Contains(methodName, forbidden) {
				t.Fatalf("clients.Store exposes forbidden destructive method %q", storeType.Method(i).Name)
			}
		}
	}

	// Invalid create payloads fail cleanly without inserting rows.
	if _, err := store.CreateClient(ctx, clients.ClientInput{Name: "   "}); !errors.Is(err, clients.ErrInvalidInput) {
		t.Fatalf("CreateClient(blank name) err = %v, want ErrInvalidInput", err)
	}
	if _, err := store.CreateClient(ctx, clients.ClientInput{Name: "Bad Email", Email: "invalid-email"}); !errors.Is(err, clients.ErrInvalidInput) {
		t.Fatalf("CreateClient(bad email) err = %v, want ErrInvalidInput", err)
	}
	if count := countTableRows(t, ctx, db.SQL(), "clients"); count != 0 {
		t.Fatalf("clients count after invalid creates = %d, want 0", count)
	}

	created, err := store.CreateClient(ctx, clients.ClientInput{
		Name:        "  Meridian Labs  ",
		ContactName: "  Ada Lovelace  ",
		Email:       "  ada@meridian.example  ",
		Phone:       "  +1-555-0101  ",
		Notes:       "  Quarterly billing  ",
	})
	if err != nil {
		_ = db.Close()
		t.Fatalf("CreateClient() error: %v", err)
	}
	if len(created.ID) != 32 {
		t.Fatalf("client ID = %q (len %d), want 32 hex chars", created.ID, len(created.ID))
	}
	if created.Name != "Meridian Labs" ||
		created.ContactName != "Ada Lovelace" ||
		created.Email != "ada@meridian.example" ||
		created.Phone != "+1-555-0101" ||
		created.Notes != "Quarterly billing" ||
		created.Status != clients.StatusActive {
		t.Fatalf("CreateClient() unexpected fields: %+v", created)
	}
	assertUTCRFC3339(t, "created.CreatedAt", created.CreatedAt)
	assertUTCRFC3339(t, "created.UpdatedAt", created.UpdatedAt)

	got, err := store.GetClient(ctx, created.ID)
	if err != nil {
		_ = db.Close()
		t.Fatalf("GetClient() error: %v", err)
	}
	if got != created {
		t.Fatalf("GetClient() = %+v, want %+v", got, created)
	}

	updated, err := store.UpdateClient(ctx, created.ID, clients.ClientInput{
		Name:        "  Meridian Digital  ",
		ContactName: "  Grace Hopper  ",
		Email:       "  grace@meridian.example  ",
		Phone:       "  +1-555-0199  ",
		Notes:       "  Annual billing  ",
	})
	if err != nil {
		_ = db.Close()
		t.Fatalf("UpdateClient() error: %v", err)
	}
	if updated.ID != created.ID ||
		updated.Name != "Meridian Digital" ||
		updated.ContactName != "Grace Hopper" ||
		updated.Email != "grace@meridian.example" ||
		updated.Phone != "+1-555-0199" ||
		updated.Notes != "Annual billing" ||
		updated.Status != clients.StatusActive ||
		updated.CreatedAt != created.CreatedAt {
		t.Fatalf("UpdateClient() unexpected fields: %+v", updated)
	}
	assertUTCRFC3339(t, "updated.UpdatedAt", updated.UpdatedAt)

	if _, err := store.SetClientStatus(ctx, created.ID, "deleted"); !errors.Is(err, clients.ErrInvalidStatus) {
		_ = db.Close()
		t.Fatalf("SetClientStatus(deleted) err = %v, want ErrInvalidStatus", err)
	}

	archived, err := store.SetClientStatus(ctx, created.ID, clients.StatusArchived)
	if err != nil {
		_ = db.Close()
		t.Fatalf("SetClientStatus(archived) error: %v", err)
	}
	if archived.Status != clients.StatusArchived {
		t.Fatalf("archived status = %q, want %q", archived.Status, clients.StatusArchived)
	}
	assertUTCRFC3339(t, "archived.UpdatedAt", archived.UpdatedAt)

	if err := db.Close(); err != nil {
		t.Fatalf("first db.Close() error: %v", err)
	}

	// Reopen and verify archived state + all fields/timestamps persisted.
	db2, _, store2 := openIntegrationStack(t, dbPath, nil)
	reloadedArchived, err := store2.GetClient(ctx, created.ID)
	if err != nil {
		_ = db2.Close()
		t.Fatalf("reopened GetClient(archived) error: %v", err)
	}
	if reloadedArchived != archived {
		_ = db2.Close()
		t.Fatalf("reopened archived client = %+v, want %+v", reloadedArchived, archived)
	}

	reactivated, err := store2.SetClientStatus(ctx, created.ID, clients.StatusActive)
	if err != nil {
		_ = db2.Close()
		t.Fatalf("SetClientStatus(active) error: %v", err)
	}
	if reactivated.Status != clients.StatusActive {
		_ = db2.Close()
		t.Fatalf("reactivated status = %q, want %q", reactivated.Status, clients.StatusActive)
	}
	assertUTCRFC3339(t, "reactivated.UpdatedAt", reactivated.UpdatedAt)

	if err := db2.Close(); err != nil {
		t.Fatalf("second db.Close() error: %v", err)
	}

	// Reopen again and verify reactivated state persisted.
	db3, _, store3 := openIntegrationStack(t, dbPath, nil)
	t.Cleanup(func() {
		if closeErr := db3.Close(); closeErr != nil {
			t.Errorf("third db.Close() error: %v", closeErr)
		}
	})
	reloadedActive, err := store3.GetClient(ctx, created.ID)
	if err != nil {
		t.Fatalf("reopened GetClient(active) error: %v", err)
	}
	if reloadedActive != reactivated {
		t.Fatalf("reopened active client = %+v, want %+v", reloadedActive, reactivated)
	}
}

func TestIntegrationListClientsPaginationSearchAndBudget(t *testing.T) {
	t.Parallel()
	ctx, cancel := context.WithTimeout(context.Background(), integrationTimeout)
	defer cancel()
	dbPath := filepath.Join(t.TempDir(), "pagination.db")

	db, _, store := openIntegrationStack(t, dbPath, nil)
	t.Cleanup(func() {
		if closeErr := db.Close(); closeErr != nil {
			t.Errorf("db.Close() error: %v", closeErr)
		}
	})

	const totalClients = 115
	expectedArchived := 0
	for i := range totalClients {
		name := fmt.Sprintf("Client %03d", i)
		switch i {
		case 1:
			name = "Alpha 100% Corp"
		case 2:
			name = "Beta_Works LLC"
		}
		c, err := store.CreateClient(ctx, clients.ClientInput{
			Name:        name,
			ContactName: fmt.Sprintf("Contact %03d", i),
			Email:       fmt.Sprintf("client%03d@example.com", i),
		})
		if err != nil {
			t.Fatalf("CreateClient(%d) error: %v", i, err)
		}
		if i%3 == 0 {
			if _, err := store.SetClientStatus(ctx, c.ID, clients.StatusArchived); err != nil {
				t.Fatalf("SetClientStatus(archived, %d) error: %v", i, err)
			}
			expectedArchived++
		}
	}
	expectedActive := totalClients - expectedArchived

	start := time.Now()

	capped, err := store.ListClients(ctx, clients.ListClientsFilter{Limit: 500, Offset: -5})
	if err != nil {
		t.Fatalf("ListClients(limit=500, offset=-5) error: %v", err)
	}
	if capped.Total != totalClients || capped.Limit != clients.MaxPageLimit || capped.Offset != 0 || len(capped.Items) != clients.MaxPageLimit {
		t.Fatalf("capped page = (total=%d limit=%d offset=%d len=%d), want (%d, 100, 0, 100)",
			capped.Total, capped.Limit, capped.Offset, len(capped.Items), totalClients)
	}

	defPage, err := store.ListClients(ctx, clients.ListClientsFilter{Limit: 0, Offset: 0})
	if err != nil {
		t.Fatalf("ListClients(limit=0) error: %v", err)
	}
	if defPage.Total != totalClients || defPage.Limit != clients.DefaultPageLimit || defPage.Offset != 0 || len(defPage.Items) != clients.DefaultPageLimit {
		t.Fatalf("default page = (total=%d limit=%d offset=%d len=%d), want (%d, 25, 0, 25)",
			defPage.Total, defPage.Limit, defPage.Offset, len(defPage.Items), totalClients)
	}

	tailPage, err := store.ListClients(ctx, clients.ListClientsFilter{Limit: -10, Offset: 100})
	if err != nil {
		t.Fatalf("ListClients(limit=-10, offset=100) error: %v", err)
	}
	if tailPage.Total != totalClients || tailPage.Limit != clients.DefaultPageLimit || tailPage.Offset != 100 || len(tailPage.Items) != 15 {
		t.Fatalf("tail page = (total=%d limit=%d offset=%d len=%d), want (%d, 25, 100, 15)",
			tailPage.Total, tailPage.Limit, tailPage.Offset, len(tailPage.Items), totalClients)
	}

	pctPage, err := store.ListClients(ctx, clients.ListClientsFilter{Search: "%"})
	if err != nil {
		t.Fatalf("ListClients(search=%%) error: %v", err)
	}
	if pctPage.Total != 1 || len(pctPage.Items) != 1 || pctPage.Items[0].Name != "Alpha 100% Corp" {
		t.Fatalf("literal %% search = %+v, want only Alpha 100%% Corp", pctPage)
	}

	underscorePage, err := store.ListClients(ctx, clients.ListClientsFilter{Search: "_"})
	if err != nil {
		t.Fatalf("ListClients(search=_) error: %v", err)
	}
	if underscorePage.Total != 1 || len(underscorePage.Items) != 1 || underscorePage.Items[0].Name != "Beta_Works LLC" {
		t.Fatalf("literal _ search = %+v, want only Beta_Works LLC", underscorePage)
	}

	activePage, err := store.ListClients(ctx, clients.ListClientsFilter{Status: clients.StatusActive, Limit: 100})
	if err != nil {
		t.Fatalf("ListClients(status=active) error: %v", err)
	}
	if activePage.Total != expectedActive || len(activePage.Items) != expectedActive {
		t.Fatalf("active page = (total=%d len=%d), want %d", activePage.Total, len(activePage.Items), expectedActive)
	}

	archivedPage, err := store.ListClients(ctx, clients.ListClientsFilter{Status: clients.StatusArchived, Limit: 100})
	if err != nil {
		t.Fatalf("ListClients(status=archived) error: %v", err)
	}
	if archivedPage.Total != expectedArchived || len(archivedPage.Items) != expectedArchived {
		t.Fatalf("archived page = (total=%d len=%d), want %d", archivedPage.Total, len(archivedPage.Items), expectedArchived)
	}

	// Filtered combination: Alpha 100% Corp is active (i=1), so archived search returns 0.
	archivedPct, err := store.ListClients(ctx, clients.ListClientsFilter{Status: clients.StatusArchived, Search: "%"})
	if err != nil {
		t.Fatalf("ListClients(status=archived, search=%%) error: %v", err)
	}
	if archivedPct.Total != 0 || len(archivedPct.Items) != 0 {
		t.Fatalf("archived %% search = %+v, want empty page", archivedPct)
	}

	if elapsed := time.Since(start); elapsed >= integrationTimeout {
		t.Fatalf("ListClients queries took %v, exceeded %v budget", elapsed, integrationTimeout)
	}

	// Confirm SQLite query plans utilize the v2 indexes for status+name and client_id queries.
	var detail string
	rows, err := db.SQL().QueryContext(
		ctx,
		`EXPLAIN QUERY PLAN SELECT id FROM clients WHERE status = ? ORDER BY name COLLATE NOCASE, id LIMIT ? OFFSET ?`,
		clients.StatusActive, 25, 0,
	)
	if err != nil {
		t.Fatalf("EXPLAIN clients query error: %v", err)
	}
	var clientPlan strings.Builder
	for rows.Next() {
		var id, parent, notused int
		if scanErr := rows.Scan(&id, &parent, &notused, &detail); scanErr != nil {
			_ = rows.Close()
			t.Fatalf("scan clients EXPLAIN error: %v", scanErr)
		}
		clientPlan.WriteString(detail)
		clientPlan.WriteByte(' ')
	}
	if err := rows.Err(); err != nil {
		_ = rows.Close()
		t.Fatalf("iterate clients EXPLAIN error: %v", err)
	}
	_ = rows.Close()
	if !strings.Contains(clientPlan.String(), "idx_clients_status_name") {
		t.Fatalf("clients query plan %q did not use idx_clients_status_name", clientPlan.String())
	}

	rows, err = db.SQL().QueryContext(
		ctx,
		`EXPLAIN QUERY PLAN SELECT id FROM services WHERE client_id = ? ORDER BY name COLLATE NOCASE, id LIMIT ? OFFSET ?`,
		"any-client", 25, 0,
	)
	if err != nil {
		t.Fatalf("EXPLAIN services query error: %v", err)
	}
	var servicePlan strings.Builder
	for rows.Next() {
		var id, parent, notused int
		if scanErr := rows.Scan(&id, &parent, &notused, &detail); scanErr != nil {
			_ = rows.Close()
			t.Fatalf("scan services EXPLAIN error: %v", scanErr)
		}
		servicePlan.WriteString(detail)
		servicePlan.WriteByte(' ')
	}
	if err := rows.Err(); err != nil {
		_ = rows.Close()
		t.Fatalf("iterate services EXPLAIN error: %v", err)
	}
	_ = rows.Close()
	if !strings.Contains(servicePlan.String(), "idx_services_client_id") {
		t.Fatalf("services query plan %q did not use idx_services_client_id", servicePlan.String())
	}
}

func TestIntegrationServiceCreationAndUpdate(t *testing.T) {
	t.Parallel()
	ctx, cancel := context.WithTimeout(context.Background(), integrationTimeout)
	defer cancel()
	dbPath := filepath.Join(t.TempDir(), "services.db")

	db, _, store := openIntegrationStack(t, dbPath, nil)
	t.Cleanup(func() {
		if closeErr := db.Close(); closeErr != nil {
			t.Errorf("db.Close() error: %v", closeErr)
		}
	})

	if _, err := store.CreateService(ctx, clients.ServiceInput{
		ClientID:    "missing-client-id",
		Name:        "Managed Hosting",
		Description: "Should not be persisted",
	}); !errors.Is(err, clients.ErrNotFound) {
		t.Fatalf("CreateService(missing client) err = %v, want ErrNotFound", err)
	}
	if count := countTableRows(t, ctx, db.SQL(), "services"); count != 0 {
		t.Fatalf("services row count after missing-client create = %d, want 0", count)
	}

	if _, err := store.ListServices(ctx, clients.ListServicesFilter{ClientID: "missing-client-id"}); !errors.Is(err, clients.ErrNotFound) {
		t.Fatalf("ListServices(missing client) err = %v, want ErrNotFound", err)
	}

	client, err := store.CreateClient(ctx, clients.ClientInput{Name: "Northwind Traders"})
	if err != nil {
		t.Fatalf("CreateClient() error: %v", err)
	}

	svc1, err := store.CreateService(ctx, clients.ServiceInput{
		ClientID:    client.ID,
		Name:        "  Web Hosting  ",
		Description: "  Managed VPS  ",
	})
	if err != nil {
		t.Fatalf("CreateService(1) error: %v", err)
	}
	if svc1.ClientID != client.ID || svc1.Name != "Web Hosting" || svc1.Description != "Managed VPS" || svc1.Status != clients.ServiceActive {
		t.Fatalf("unexpected svc1: %+v", svc1)
	}
	assertUTCRFC3339(t, "svc1.CreatedAt", svc1.CreatedAt)
	assertUTCRFC3339(t, "svc1.UpdatedAt", svc1.UpdatedAt)

	if _, err := store.CreateService(ctx, clients.ServiceInput{ClientID: client.ID, Name: "Email Relay"}); err != nil {
		t.Fatalf("CreateService(2) error: %v", err)
	}
	if _, err := store.CreateService(ctx, clients.ServiceInput{ClientID: client.ID, Name: "DNS Management"}); err != nil {
		t.Fatalf("CreateService(3) error: %v", err)
	}

	updated, err := store.UpdateService(ctx, svc1.ID, clients.ServiceInput{
		ClientID:    "attempted-reassignment",
		Name:        "  Cloud Hosting  ",
		Description: "  Multi-zone cluster  ",
	})
	if err != nil {
		t.Fatalf("UpdateService() error: %v", err)
	}
	if updated.ID != svc1.ID || updated.ClientID != client.ID || updated.Name != "Cloud Hosting" || updated.Description != "Multi-zone cluster" {
		t.Fatalf("unexpected updated service: %+v", updated)
	}
	assertUTCRFC3339(t, "updated.UpdatedAt", updated.UpdatedAt)

	page1, err := store.ListServices(ctx, clients.ListServicesFilter{ClientID: client.ID, Limit: 2, Offset: 0})
	if err != nil {
		t.Fatalf("ListServices(page 1) error: %v", err)
	}
	if page1.Total != 3 || page1.Limit != 2 || page1.Offset != 0 || len(page1.Items) != 2 {
		t.Fatalf("page1 metadata mismatch: %+v", page1)
	}
	if page1.Items[0].Name != "Cloud Hosting" || page1.Items[1].Name != "DNS Management" {
		t.Fatalf("page1 ordering mismatch: %+v", page1.Items)
	}

	page2, err := store.ListServices(ctx, clients.ListServicesFilter{ClientID: client.ID, Limit: 2, Offset: 2})
	if err != nil {
		t.Fatalf("ListServices(page 2) error: %v", err)
	}
	if page2.Total != 3 || page2.Limit != 2 || page2.Offset != 2 || len(page2.Items) != 1 || page2.Items[0].Name != "Email Relay" {
		t.Fatalf("page2 mismatch: %+v", page2)
	}

	clamped, err := store.ListServices(ctx, clients.ListServicesFilter{ClientID: client.ID, Limit: 500, Offset: -3})
	if err != nil {
		t.Fatalf("ListServices(clamped) error: %v", err)
	}
	if clamped.Total != 3 || clamped.Limit != clients.MaxPageLimit || clamped.Offset != 0 || len(clamped.Items) != 3 {
		t.Fatalf("clamped service page mismatch: %+v", clamped)
	}
}

func TestIntegrationServiceRestrictionLifecycle(t *testing.T) {
	t.Parallel()
	ctx, cancel := context.WithTimeout(context.Background(), integrationTimeout)
	defer cancel()
	dbPath := filepath.Join(t.TempDir(), "restriction.db")

	db, _, store := openIntegrationStack(t, dbPath, nil)
	client, err := store.CreateClient(ctx, clients.ClientInput{Name: "Contoso Studio"})
	if err != nil {
		_ = db.Close()
		t.Fatalf("CreateClient() error: %v", err)
	}
	svc, err := store.CreateService(ctx, clients.ServiceInput{
		ClientID:    client.ID,
		Name:        "Analytics Portal",
		Description: "Monthly reporting access",
	})
	if err != nil {
		_ = db.Close()
		t.Fatalf("CreateService() error: %v", err)
	}
	if svc.Status != clients.ServiceActive || svc.RestrictionReason != "" || svc.RestrictedAt != "" {
		_ = db.Close()
		t.Fatalf("initial service should be active without restriction fields: %+v", svc)
	}

	restricted, err := store.SetServiceStatus(ctx, svc.ID, clients.ServiceRestricted, "overdue invoice")
	if err != nil {
		_ = db.Close()
		t.Fatalf("SetServiceStatus(restricted) error: %v", err)
	}
	if restricted.Status != clients.ServiceRestricted || restricted.RestrictionReason != "overdue invoice" {
		_ = db.Close()
		t.Fatalf("restricted service mismatch: %+v", restricted)
	}
	assertUTCRFC3339(t, "restricted.RestrictedAt", restricted.RestrictedAt)

	if err := db.Close(); err != nil {
		t.Fatalf("first db.Close() error: %v", err)
	}

	// Reopen and verify restriction state survived intact.
	db2, _, store2 := openIntegrationStack(t, dbPath, nil)
	page, err := store2.ListServices(ctx, clients.ListServicesFilter{ClientID: client.ID})
	if err != nil {
		_ = db2.Close()
		t.Fatalf("reopened ListServices() error: %v", err)
	}
	if page.Total != 1 || page.Items[0] != restricted {
		_ = db2.Close()
		t.Fatalf("reopened restricted service = %+v, want %+v", page.Items, restricted)
	}

	reactivated, err := store2.SetServiceStatus(ctx, svc.ID, clients.ServiceActive, "")
	if err != nil {
		_ = db2.Close()
		t.Fatalf("SetServiceStatus(active) error: %v", err)
	}
	if reactivated.Status != clients.ServiceActive || reactivated.RestrictionReason != "" || reactivated.RestrictedAt != "" {
		_ = db2.Close()
		t.Fatalf("reactivated service should clear restriction fields: %+v", reactivated)
	}
	assertUTCRFC3339(t, "reactivated.UpdatedAt", reactivated.UpdatedAt)

	if err := db2.Close(); err != nil {
		t.Fatalf("second db.Close() error: %v", err)
	}

	// Reopen again and verify cleared restriction fields survived intact.
	db3, _, store3 := openIntegrationStack(t, dbPath, nil)
	t.Cleanup(func() {
		if closeErr := db3.Close(); closeErr != nil {
			t.Errorf("third db.Close() error: %v", closeErr)
		}
	})
	pageAfter, err := store3.ListServices(ctx, clients.ListServicesFilter{ClientID: client.ID})
	if err != nil {
		t.Fatalf("third ListServices() error: %v", err)
	}
	if pageAfter.Total != 1 || pageAfter.Items[0] != reactivated {
		t.Fatalf("reopened reactivated service = %+v, want %+v", pageAfter.Items, reactivated)
	}
}

func TestIntegrationTimeoutBudgetAndParallelIsolation(t *testing.T) {
	t.Parallel()
	const workers = 8
	baseDir := t.TempDir()

	var wg sync.WaitGroup
	errCh := make(chan error, workers)

	for i := range workers {
		wg.Add(1)
		go func(id int) {
			defer wg.Done()
			ctx, cancel := context.WithTimeout(context.Background(), integrationTimeout)
			defer cancel()

			var logBuf bytes.Buffer
			logger := slog.New(slog.NewJSONHandler(&logBuf, nil))
			dbPath := filepath.Join(baseDir, fmt.Sprintf("worker-%d.db", id))

			db, err := database.Open(ctx, dbPath, logger)
			if err != nil {
				errCh <- fmt.Errorf("worker %d Open: %w", id, err)
				return
			}
			defer func() {
				if closeErr := db.Close(); closeErr != nil {
					errCh <- fmt.Errorf("worker %d Close: %w", id, closeErr)
				}
			}()

			store, err := clients.New(db.SQL(), logger)
			if err != nil {
				errCh <- fmt.Errorf("worker %d clients.New: %w", id, err)
				return
			}

			clientName := fmt.Sprintf("Parallel Client %d", id)
			clientEmail := fmt.Sprintf("pii-worker-%d@secret.example", id)
			clientPhone := fmt.Sprintf("+1-555-019%d", id)
			clientNotes := fmt.Sprintf("confidential-note-%d", id)

			created, err := store.CreateClient(ctx, clients.ClientInput{
				Name:        clientName,
				ContactName: fmt.Sprintf("Contact %d", id),
				Email:       clientEmail,
				Phone:       clientPhone,
				Notes:       clientNotes,
			})
			if err != nil {
				errCh <- fmt.Errorf("worker %d CreateClient: %w", id, err)
				return
			}

			updatedName := fmt.Sprintf("Parallel Client %d Updated", id)
			if _, err := store.UpdateClient(ctx, created.ID, clients.ClientInput{
				Name:        updatedName,
				ContactName: fmt.Sprintf("Updated Contact %d", id),
				Email:       clientEmail,
				Phone:       clientPhone,
				Notes:       clientNotes,
			}); err != nil {
				errCh <- fmt.Errorf("worker %d UpdateClient: %w", id, err)
				return
			}

			svcName := fmt.Sprintf("Worker Service %d", id)
			svc, err := store.CreateService(ctx, clients.ServiceInput{
				ClientID:    created.ID,
				Name:        svcName,
				Description: "Isolated service",
			})
			if err != nil {
				errCh <- fmt.Errorf("worker %d CreateService: %w", id, err)
				return
			}

			if _, err := store.SetServiceStatus(ctx, svc.ID, clients.ServiceRestricted, "budget check"); err != nil {
				errCh <- fmt.Errorf("worker %d restrict service: %w", id, err)
				return
			}
			if _, err := store.SetServiceStatus(ctx, svc.ID, clients.ServiceActive, ""); err != nil {
				errCh <- fmt.Errorf("worker %d reactivate service: %w", id, err)
				return
			}

			clientPage, err := store.ListClients(ctx, clients.ListClientsFilter{})
			if err != nil {
				errCh <- fmt.Errorf("worker %d ListClients: %w", id, err)
				return
			}
			if clientPage.Total != 1 || len(clientPage.Items) != 1 || clientPage.Items[0].ID != created.ID || clientPage.Items[0].Name != updatedName {
				errCh <- fmt.Errorf("worker %d client isolation mismatch: %+v", id, clientPage)
				return
			}

			svcPage, err := store.ListServices(ctx, clients.ListServicesFilter{ClientID: created.ID})
			if err != nil {
				errCh <- fmt.Errorf("worker %d ListServices: %w", id, err)
				return
			}
			if svcPage.Total != 1 || len(svcPage.Items) != 1 || svcPage.Items[0].ID != svc.ID || svcPage.Items[0].ClientID != created.ID || svcPage.Items[0].Name != svcName || svcPage.Items[0].Status != clients.ServiceActive {
				errCh <- fmt.Errorf("worker %d service isolation mismatch: %+v", id, svcPage)
				return
			}

			rawLogs := logBuf.String()
			for _, sensitive := range []string{clientEmail, clientPhone, clientNotes} {
				if strings.Contains(rawLogs, sensitive) {
					errCh <- fmt.Errorf("worker %d structured logs leaked sensitive value %q", id, sensitive)
					return
				}
			}

			lines := strings.Split(strings.TrimSpace(rawLogs), "\n")
			if len(lines) == 0 || lines[0] == "" {
				errCh <- fmt.Errorf("worker %d expected structured JSON logs, got empty output", id)
				return
			}
			for lineIdx, line := range lines {
				var record map[string]any
				if err := json.Unmarshal([]byte(line), &record); err != nil {
					errCh <- fmt.Errorf("worker %d log line %d invalid JSON: %w", id, lineIdx, err)
					return
				}
				if _, ok := record["msg"]; !ok {
					errCh <- fmt.Errorf("worker %d log line %d missing msg field", id, lineIdx)
					return
				}
			}
		}(i)
	}

	wg.Wait()
	close(errCh)
	for err := range errCh {
		t.Fatalf("parallel integration failure: %v", err)
	}
}
