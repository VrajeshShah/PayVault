// Package clients persists validated client and service records in SQLite.
package clients

import (
	"context"
	"crypto/rand"
	"database/sql"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/mail"
	"strings"
	"time"
	"unicode/utf8"
)

const (
	// StatusActive marks an active client record.
	StatusActive = "active"
	// StatusArchived marks an archived (soft-hidden) client record.
	StatusArchived = "archived"

	// ServiceActive marks an active service record.
	ServiceActive = "active"
	// ServiceRestricted marks a locally restricted service record.
	ServiceRestricted = "restricted"
	// ServiceInactive marks an inactive service record.
	ServiceInactive = "inactive"

	// DefaultPageLimit is applied when a caller omits or passes a non-positive limit.
	DefaultPageLimit = 25
	// MaxPageLimit caps the maximum number of items returned in one page.
	MaxPageLimit = 100

	idBytes     = 16
	maxNameLen  = 160
	maxEmailLen = 254
	maxPhoneLen = 40
	maxTextLen  = 2000
)

var (
	// ErrNilDB is returned when constructing a Store without a database handle.
	ErrNilDB = errors.New("clients database handle must not be nil")
	// ErrNotFound is returned when a referenced client or service does not exist.
	ErrNotFound = errors.New("record not found")
	// ErrInvalidInput is returned when a client or service payload fails validation.
	ErrInvalidInput = errors.New("invalid input")
	// ErrInvalidStatus is returned when a status value or filter is unsupported.
	ErrInvalidStatus = errors.New("invalid status")
)

// Client represents a persisted client record.
type Client struct {
	ID          string `json:"id"`
	Name        string `json:"name"`
	ContactName string `json:"contactName"`
	Email       string `json:"email"`
	Phone       string `json:"phone"`
	Notes       string `json:"notes"`
	Status      string `json:"status"`
	CreatedAt   string `json:"createdAt"`
	UpdatedAt   string `json:"updatedAt"`
}

// ClientInput carries editable fields for creating or updating a client.
type ClientInput struct {
	Name        string `json:"name"`
	ContactName string `json:"contactName"`
	Email       string `json:"email"`
	Phone       string `json:"phone"`
	Notes       string `json:"notes"`
}

// ListClientsFilter specifies optional search, status filter, and pagination bounds.
type ListClientsFilter struct {
	Search string `json:"search"`
	Status string `json:"status"`
	Limit  int    `json:"limit"`
	Offset int    `json:"offset"`
}

// ClientPage returns a bounded page of clients alongside the total matching count.
type ClientPage struct {
	Items  []Client `json:"items"`
	Total  int      `json:"total"`
	Limit  int      `json:"limit"`
	Offset int      `json:"offset"`
}

// Service represents a persisted service associated with a single client.
type Service struct {
	ID                string `json:"id"`
	ClientID          string `json:"clientId"`
	Name              string `json:"name"`
	Description       string `json:"description"`
	Status            string `json:"status"`
	RestrictionReason string `json:"restrictionReason"`
	RestrictedAt      string `json:"restrictedAt"`
	CreatedAt         string `json:"createdAt"`
	UpdatedAt         string `json:"updatedAt"`
}

// ServiceInput carries editable fields for creating or updating a service.
type ServiceInput struct {
	ClientID    string `json:"clientId"`
	Name        string `json:"name"`
	Description string `json:"description"`
}

// ListServicesFilter specifies the client ID and pagination bounds for listing services.
type ListServicesFilter struct {
	ClientID string `json:"clientId"`
	Limit    int    `json:"limit"`
	Offset   int    `json:"offset"`
}

// ServicePage returns a bounded page of services alongside the total count for the client.
type ServicePage struct {
	Items  []Service `json:"items"`
	Total  int       `json:"total"`
	Limit  int       `json:"limit"`
	Offset int       `json:"offset"`
}

// Store manages client and service records using parameterized SQL queries.
type Store struct {
	db     *sql.DB
	logger *slog.Logger
}

type rowScanner interface {
	Scan(dest ...any) error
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

// CreateClient validates input and persists a new active client record.
func (s *Store) CreateClient(ctx context.Context, input ClientInput) (Client, error) {
	clean, err := validateClientInput(input)
	if err != nil {
		return Client{}, err
	}
	id, err := generateID()
	if err != nil {
		return Client{}, fmt.Errorf("generate client id: %w", err)
	}
	now := utcNow()

	client := Client{
		ID:          id,
		Name:        clean.Name,
		ContactName: clean.ContactName,
		Email:       clean.Email,
		Phone:       clean.Phone,
		Notes:       clean.Notes,
		Status:      StatusActive,
		CreatedAt:   now,
		UpdatedAt:   now,
	}

	_, err = s.db.ExecContext(
		ctx,
		`INSERT INTO clients (
			id, name, contact_name, email, phone, notes, status, created_at, updated_at
		) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
		client.ID,
		client.Name,
		client.ContactName,
		client.Email,
		client.Phone,
		client.Notes,
		client.Status,
		client.CreatedAt,
		client.UpdatedAt,
	)
	if err != nil {
		return Client{}, fmt.Errorf("insert client: %w", err)
	}
	s.logger.Info("client created", "client_id", client.ID)
	return client, nil
}

// GetClient retrieves a single client by ID, returning ErrNotFound if absent.
func (s *Store) GetClient(ctx context.Context, id string) (Client, error) {
	trimmedID := strings.TrimSpace(id)
	if trimmedID == "" {
		return Client{}, fmt.Errorf("%w: client id is required", ErrInvalidInput)
	}
	row := s.db.QueryRowContext(
		ctx,
		`SELECT id, name, contact_name, email, phone, notes, status, created_at, updated_at
		 FROM clients
		 WHERE id = ?`,
		trimmedID,
	)
	client, err := scanClient(row)
	if errors.Is(err, sql.ErrNoRows) {
		return Client{}, ErrNotFound
	}
	if err != nil {
		return Client{}, fmt.Errorf("get client: %w", err)
	}
	return client, nil
}

// UpdateClient validates input and updates editable fields of an existing client.
func (s *Store) UpdateClient(ctx context.Context, id string, input ClientInput) (Client, error) {
	trimmedID := strings.TrimSpace(id)
	if trimmedID == "" {
		return Client{}, fmt.Errorf("%w: client id is required", ErrInvalidInput)
	}
	clean, err := validateClientInput(input)
	if err != nil {
		return Client{}, err
	}
	now := utcNow()

	row := s.db.QueryRowContext(
		ctx,
		`UPDATE clients
		 SET name = ?, contact_name = ?, email = ?, phone = ?, notes = ?, updated_at = ?
		 WHERE id = ?
		 RETURNING id, name, contact_name, email, phone, notes, status, created_at, updated_at`,
		clean.Name,
		clean.ContactName,
		clean.Email,
		clean.Phone,
		clean.Notes,
		now,
		trimmedID,
	)
	client, err := scanClient(row)
	if errors.Is(err, sql.ErrNoRows) {
		return Client{}, ErrNotFound
	}
	if err != nil {
		return Client{}, fmt.Errorf("update client: %w", err)
	}
	s.logger.Info("client updated", "client_id", client.ID)
	return client, nil
}

// ListClients returns a bounded, filtered page of clients using at most two SQL queries.
func (s *Store) ListClients(ctx context.Context, filter ListClientsFilter) (ClientPage, error) {
	whereClause, args, err := buildListClientsWhere(filter)
	if err != nil {
		return ClientPage{}, err
	}
	limit, offset := normalizePagination(filter.Limit, filter.Offset)

	var total int
	countQuery := `SELECT COUNT(*) FROM clients` + whereClause
	if err := s.db.QueryRowContext(ctx, countQuery, args...).Scan(&total); err != nil {
		return ClientPage{}, fmt.Errorf("count clients: %w", err)
	}

	page := ClientPage{
		Items:  make([]Client, 0),
		Total:  total,
		Limit:  limit,
		Offset: offset,
	}
	if total == 0 {
		return page, nil
	}

	listQuery := `SELECT id, name, contact_name, email, phone, notes, status, created_at, updated_at
		FROM clients` + whereClause + `
		ORDER BY name COLLATE NOCASE, id
		LIMIT ? OFFSET ?`
	queryArgs := append(append([]any{}, args...), limit, offset)

	rows, err := s.db.QueryContext(ctx, listQuery, queryArgs...)
	if err != nil {
		return ClientPage{}, fmt.Errorf("list clients: %w", err)
	}
	defer func() {
		_ = rows.Close()
	}()

	for rows.Next() {
		client, scanErr := scanClient(rows)
		if scanErr != nil {
			return ClientPage{}, fmt.Errorf("scan client: %w", scanErr)
		}
		page.Items = append(page.Items, client)
	}
	if err := rows.Err(); err != nil {
		return ClientPage{}, fmt.Errorf("iterate clients: %w", err)
	}
	return page, nil
}

// SetClientStatus transitions a client between active and archived states.
func (s *Store) SetClientStatus(ctx context.Context, id string, status string) (Client, error) {
	trimmedID := strings.TrimSpace(id)
	if trimmedID == "" {
		return Client{}, fmt.Errorf("%w: client id is required", ErrInvalidInput)
	}
	trimmedStatus := strings.TrimSpace(status)
	if !isValidClientStatus(trimmedStatus) {
		s.logger.Warn("rejected invalid client status", "client_id", trimmedID)
		return Client{}, fmt.Errorf("%w: client status must be %q or %q", ErrInvalidStatus, StatusActive, StatusArchived)
	}
	now := utcNow()

	row := s.db.QueryRowContext(
		ctx,
		`UPDATE clients
		 SET status = ?, updated_at = ?
		 WHERE id = ?
		 RETURNING id, name, contact_name, email, phone, notes, status, created_at, updated_at`,
		trimmedStatus,
		now,
		trimmedID,
	)
	client, err := scanClient(row)
	if errors.Is(err, sql.ErrNoRows) {
		return Client{}, ErrNotFound
	}
	if err != nil {
		return Client{}, fmt.Errorf("set client status: %w", err)
	}
	s.logger.Info("client status updated", "client_id", client.ID, "status", client.Status)
	return client, nil
}

// CreateService validates input, verifies client existence, and inserts a new active service.
func (s *Store) CreateService(ctx context.Context, input ServiceInput) (Service, error) {
	clean, err := validateServiceInput(input, true)
	if err != nil {
		return Service{}, err
	}
	id, err := generateID()
	if err != nil {
		return Service{}, fmt.Errorf("generate service id: %w", err)
	}
	now := utcNow()

	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return Service{}, fmt.Errorf("begin create service tx: %w", err)
	}
	defer func() {
		_ = tx.Rollback()
	}()

	var exists int
	err = tx.QueryRowContext(ctx, `SELECT 1 FROM clients WHERE id = ?`, clean.ClientID).Scan(&exists)
	if errors.Is(err, sql.ErrNoRows) {
		return Service{}, ErrNotFound
	}
	if err != nil {
		return Service{}, fmt.Errorf("verify client exists: %w", err)
	}

	svc := Service{
		ID:          id,
		ClientID:    clean.ClientID,
		Name:        clean.Name,
		Description: clean.Description,
		Status:      ServiceActive,
		CreatedAt:   now,
		UpdatedAt:   now,
	}
	_, err = tx.ExecContext(
		ctx,
		`INSERT INTO services (
			id, client_id, name, description, status, restriction_reason, restricted_at, created_at, updated_at
		) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
		svc.ID,
		svc.ClientID,
		svc.Name,
		svc.Description,
		svc.Status,
		svc.RestrictionReason,
		svc.RestrictedAt,
		svc.CreatedAt,
		svc.UpdatedAt,
	)
	if err != nil {
		return Service{}, fmt.Errorf("insert service: %w", err)
	}
	if err := tx.Commit(); err != nil {
		return Service{}, fmt.Errorf("commit create service tx: %w", err)
	}
	s.logger.Info("service created", "service_id", svc.ID, "client_id", svc.ClientID)
	return svc, nil
}

// UpdateService updates editable name and description fields while keeping client_id immutable.
func (s *Store) UpdateService(ctx context.Context, id string, input ServiceInput) (Service, error) {
	trimmedID := strings.TrimSpace(id)
	if trimmedID == "" {
		return Service{}, fmt.Errorf("%w: service id is required", ErrInvalidInput)
	}
	clean, err := validateServiceInput(input, false)
	if err != nil {
		return Service{}, err
	}
	now := utcNow()

	row := s.db.QueryRowContext(
		ctx,
		`UPDATE services
		 SET name = ?, description = ?, updated_at = ?
		 WHERE id = ?
		 RETURNING id, client_id, name, description, status, restriction_reason, restricted_at, created_at, updated_at`,
		clean.Name,
		clean.Description,
		now,
		trimmedID,
	)
	svc, err := scanService(row)
	if errors.Is(err, sql.ErrNoRows) {
		return Service{}, ErrNotFound
	}
	if err != nil {
		return Service{}, fmt.Errorf("update service: %w", err)
	}
	s.logger.Info("service updated", "service_id", svc.ID, "client_id", svc.ClientID)
	return svc, nil
}

// ListServices returns a bounded page of services for a client using at most two SQL queries.
// It returns ErrNotFound if the referenced client does not exist.
func (s *Store) ListServices(ctx context.Context, filter ListServicesFilter) (ServicePage, error) {
	clientID := strings.TrimSpace(filter.ClientID)
	if clientID == "" {
		return ServicePage{}, fmt.Errorf("%w: client id is required", ErrInvalidInput)
	}
	limit, offset := normalizePagination(filter.Limit, filter.Offset)

	var clientRows, total int
	err := s.db.QueryRowContext(
		ctx,
		`SELECT COUNT(c.id), COUNT(s.id)
		 FROM clients c
		 LEFT JOIN services s ON s.client_id = c.id
		 WHERE c.id = ?`,
		clientID,
	).Scan(&clientRows, &total)
	if err != nil {
		return ServicePage{}, fmt.Errorf("count services: %w", err)
	}
	if clientRows == 0 {
		return ServicePage{}, ErrNotFound
	}

	page := ServicePage{
		Items:  make([]Service, 0),
		Total:  total,
		Limit:  limit,
		Offset: offset,
	}
	if total == 0 {
		return page, nil
	}

	rows, err := s.db.QueryContext(
		ctx,
		`SELECT id, client_id, name, description, status, restriction_reason, restricted_at, created_at, updated_at
		 FROM services
		 WHERE client_id = ?
		 ORDER BY name COLLATE NOCASE, id
		 LIMIT ? OFFSET ?`,
		clientID,
		limit,
		offset,
	)
	if err != nil {
		return ServicePage{}, fmt.Errorf("list services: %w", err)
	}
	defer func() {
		_ = rows.Close()
	}()

	for rows.Next() {
		svc, scanErr := scanService(rows)
		if scanErr != nil {
			return ServicePage{}, fmt.Errorf("scan service: %w", scanErr)
		}
		page.Items = append(page.Items, svc)
	}
	if err := rows.Err(); err != nil {
		return ServicePage{}, fmt.Errorf("iterate services: %w", err)
	}
	return page, nil
}

// SetServiceStatus transitions a service between active, restricted, and inactive states.
// Restricting stores the trimmed reason and UTC RFC3339 timestamp; other states clear both.
func (s *Store) SetServiceStatus(ctx context.Context, id string, status string, reason string) (Service, error) {
	trimmedID := strings.TrimSpace(id)
	if trimmedID == "" {
		return Service{}, fmt.Errorf("%w: service id is required", ErrInvalidInput)
	}
	trimmedStatus := strings.TrimSpace(status)
	if !isValidServiceStatus(trimmedStatus) {
		s.logger.Warn("rejected invalid service status", "service_id", trimmedID)
		return Service{}, fmt.Errorf(
			"%w: service status must be %q, %q, or %q",
			ErrInvalidStatus,
			ServiceActive,
			ServiceRestricted,
			ServiceInactive,
		)
	}

	trimmedReason := strings.TrimSpace(reason)
	if utf8.RuneCountInString(trimmedReason) > maxTextLen {
		return Service{}, fmt.Errorf("%w: restriction reason exceeds %d characters", ErrInvalidInput, maxTextLen)
	}

	now := utcNow()
	storedReason := ""
	restrictedAt := ""
	if trimmedStatus == ServiceRestricted {
		storedReason = trimmedReason
		restrictedAt = now
	}

	row := s.db.QueryRowContext(
		ctx,
		`UPDATE services
		 SET status = ?, restriction_reason = ?, restricted_at = ?, updated_at = ?
		 WHERE id = ?
		 RETURNING id, client_id, name, description, status, restriction_reason, restricted_at, created_at, updated_at`,
		trimmedStatus,
		storedReason,
		restrictedAt,
		now,
		trimmedID,
	)
	svc, err := scanService(row)
	if errors.Is(err, sql.ErrNoRows) {
		return Service{}, ErrNotFound
	}
	if err != nil {
		return Service{}, fmt.Errorf("set service status: %w", err)
	}
	s.logger.Info("service status updated", "service_id", svc.ID, "client_id", svc.ClientID, "status", svc.Status)
	return svc, nil
}

func validateClientInput(input ClientInput) (ClientInput, error) {
	clean := ClientInput{
		Name:        strings.TrimSpace(input.Name),
		ContactName: strings.TrimSpace(input.ContactName),
		Email:       strings.TrimSpace(input.Email),
		Phone:       strings.TrimSpace(input.Phone),
		Notes:       strings.TrimSpace(input.Notes),
	}
	if clean.Name == "" {
		return ClientInput{}, fmt.Errorf("%w: client name is required", ErrInvalidInput)
	}
	if err := checkMaxLen("client name", clean.Name, maxNameLen); err != nil {
		return ClientInput{}, err
	}
	if err := checkMaxLen("contact name", clean.ContactName, maxNameLen); err != nil {
		return ClientInput{}, err
	}
	if err := checkMaxLen("phone", clean.Phone, maxPhoneLen); err != nil {
		return ClientInput{}, err
	}
	if err := checkMaxLen("notes", clean.Notes, maxTextLen); err != nil {
		return ClientInput{}, err
	}
	if clean.Email != "" {
		if err := validateEmail(clean.Email); err != nil {
			return ClientInput{}, err
		}
	}
	return clean, nil
}

func validateEmail(email string) error {
	if len(email) > maxEmailLen {
		return fmt.Errorf("%w: email exceeds %d characters", ErrInvalidInput, maxEmailLen)
	}
	parsed, err := mail.ParseAddress(email)
	if err != nil || parsed.Address != email {
		return fmt.Errorf("%w: email format is invalid", ErrInvalidInput)
	}
	at := strings.LastIndex(email, "@")
	if at <= 0 || at == len(email)-1 {
		return fmt.Errorf("%w: email format is invalid", ErrInvalidInput)
	}
	domain := email[at+1:]
	if !strings.Contains(domain, ".") || strings.HasPrefix(domain, ".") || strings.HasSuffix(domain, ".") {
		return fmt.Errorf("%w: email format is invalid", ErrInvalidInput)
	}
	return nil
}

func validateServiceInput(input ServiceInput, requireClientID bool) (ServiceInput, error) {
	clean := ServiceInput{
		ClientID:    strings.TrimSpace(input.ClientID),
		Name:        strings.TrimSpace(input.Name),
		Description: strings.TrimSpace(input.Description),
	}
	if requireClientID && clean.ClientID == "" {
		return ServiceInput{}, fmt.Errorf("%w: client id is required", ErrInvalidInput)
	}
	if clean.Name == "" {
		return ServiceInput{}, fmt.Errorf("%w: service name is required", ErrInvalidInput)
	}
	if err := checkMaxLen("service name", clean.Name, maxNameLen); err != nil {
		return ServiceInput{}, err
	}
	if err := checkMaxLen("service description", clean.Description, maxTextLen); err != nil {
		return ServiceInput{}, err
	}
	return clean, nil
}

func checkMaxLen(field, value string, limit int) error {
	if utf8.RuneCountInString(value) > limit {
		return fmt.Errorf("%w: %s exceeds %d characters", ErrInvalidInput, field, limit)
	}
	return nil
}

func buildListClientsWhere(filter ListClientsFilter) (string, []any, error) {
	status, err := normalizeClientStatusFilter(filter.Status)
	if err != nil {
		return "", nil, err
	}
	clauses := make([]string, 0, 2)
	args := make([]any, 0, 4)

	if status != "" {
		clauses = append(clauses, "status = ?")
		args = append(args, status)
	}
	search := strings.TrimSpace(filter.Search)
	if search != "" {
		pattern := "%" + escapeLike(search) + "%"
		clauses = append(clauses, "(name LIKE ? ESCAPE '\\' COLLATE NOCASE OR contact_name LIKE ? ESCAPE '\\' COLLATE NOCASE OR email LIKE ? ESCAPE '\\' COLLATE NOCASE)")
		args = append(args, pattern, pattern, pattern)
	}
	if len(clauses) == 0 {
		return "", args, nil
	}
	return " WHERE " + strings.Join(clauses, " AND "), args, nil
}

func normalizeClientStatusFilter(status string) (string, error) {
	trimmed := strings.TrimSpace(status)
	if trimmed == "" || trimmed == "all" {
		return "", nil
	}
	if isValidClientStatus(trimmed) {
		return trimmed, nil
	}
	return "", fmt.Errorf("%w: client status filter must be \"all\", %q, or %q", ErrInvalidStatus, StatusActive, StatusArchived)
}

func normalizePagination(limit, offset int) (int, int) {
	if limit <= 0 {
		limit = DefaultPageLimit
	}
	if limit > MaxPageLimit {
		limit = MaxPageLimit
	}
	if offset < 0 {
		offset = 0
	}
	return limit, offset
}

func escapeLike(s string) string {
	replacer := strings.NewReplacer(
		`\`, `\\`,
		`%`, `\%`,
		`_`, `\_`,
	)
	return replacer.Replace(s)
}

func isValidClientStatus(status string) bool {
	return status == StatusActive || status == StatusArchived
}

func isValidServiceStatus(status string) bool {
	return status == ServiceActive || status == ServiceRestricted || status == ServiceInactive
}

func scanClient(scanner rowScanner) (Client, error) {
	var c Client
	err := scanner.Scan(
		&c.ID,
		&c.Name,
		&c.ContactName,
		&c.Email,
		&c.Phone,
		&c.Notes,
		&c.Status,
		&c.CreatedAt,
		&c.UpdatedAt,
	)
	return c, err
}

func scanService(scanner rowScanner) (Service, error) {
	var s Service
	err := scanner.Scan(
		&s.ID,
		&s.ClientID,
		&s.Name,
		&s.Description,
		&s.Status,
		&s.RestrictionReason,
		&s.RestrictedAt,
		&s.CreatedAt,
		&s.UpdatedAt,
	)
	return s, err
}

func generateID() (string, error) {
	buf := make([]byte, idBytes)
	if _, err := rand.Read(buf); err != nil {
		return "", err
	}
	return hex.EncodeToString(buf), nil
}

func utcNow() string {
	return time.Now().UTC().Format(time.RFC3339)
}
