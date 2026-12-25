-- Expand-only forward migration for PayVault v0.2.0:
--   - Global reusable service_catalog (one_time | recurring)
--   - Decoupled smart-package estimates (billing term at estimate level)
--   - Optional estimate_id reference + period_tags (JSON array of month tags) on payment_obligations
-- Note: Legacy agreements/services tables remain in D1 to preserve existing FK-referenced
-- history (payment_obligations.agreement_id) and N-1 deploy safety; their API/UI are removed.

CREATE TABLE IF NOT EXISTS service_catalog (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    default_amount_paise INTEGER NOT NULL DEFAULT 0 CHECK (default_amount_paise >= 0),
    billing_type TEXT NOT NULL DEFAULT 'recurring' CHECK (
        billing_type IN ('one_time', 'recurring')
    ),
    status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'archived')),
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_service_catalog_name_nocase
    ON service_catalog(name COLLATE NOCASE);

CREATE INDEX IF NOT EXISTS idx_service_catalog_status
    ON service_catalog(status, name COLLATE NOCASE);

CREATE TABLE IF NOT EXISTS estimates (
    id TEXT PRIMARY KEY,
    estimate_number TEXT NOT NULL UNIQUE,
    client_id TEXT NOT NULL REFERENCES clients(id) ON DELETE RESTRICT,
    title TEXT NOT NULL,
    billing_term TEXT NOT NULL DEFAULT '1_year' CHECK (
        billing_term IN ('one_time', '1_month', '3_months', '6_months', '1_year', 'custom_days')
    ),
    custom_days INTEGER CHECK (custom_days IS NULL OR (custom_days >= 1 AND custom_days <= 3650)),
    status TEXT NOT NULL DEFAULT 'draft' CHECK (
        status IN ('draft', 'sent', 'approved', 'declined')
    ),
    total_paise INTEGER NOT NULL CHECK (total_paise > 0),
    due_date TEXT NOT NULL DEFAULT '',
    notes TEXT NOT NULL DEFAULT '',
    approved_at TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_estimates_client_status
    ON estimates(client_id, status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_estimates_status_created
    ON estimates(status, created_at DESC);

CREATE TABLE IF NOT EXISTS estimate_items (
    id TEXT PRIMARY KEY,
    estimate_id TEXT NOT NULL REFERENCES estimates(id) ON DELETE RESTRICT,
    catalog_service_id TEXT REFERENCES service_catalog(id) ON DELETE RESTRICT,
    service_name TEXT NOT NULL,
    amount_paise INTEGER NOT NULL CHECK (amount_paise > 0),
    sort_order INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_estimate_items_estimate
    ON estimate_items(estimate_id, sort_order ASC);

ALTER TABLE payment_obligations ADD COLUMN estimate_id TEXT;
ALTER TABLE payment_obligations ADD COLUMN period_tags TEXT NOT NULL DEFAULT '[]';

CREATE INDEX IF NOT EXISTS idx_obligations_estimate
    ON payment_obligations(estimate_id);

-- Enforce cross-client ownership integrity between payment_obligations and estimates.
CREATE TRIGGER IF NOT EXISTS trg_obligations_estimate_client_insert_guard
BEFORE INSERT ON payment_obligations
WHEN NEW.estimate_id IS NOT NULL
BEGIN
    SELECT RAISE(ABORT, 'estimate does not belong to client')
    WHERE NOT EXISTS (
        SELECT 1 FROM estimates WHERE id = NEW.estimate_id AND client_id = NEW.client_id
    );
END;

CREATE TRIGGER IF NOT EXISTS trg_obligations_estimate_client_update_guard
BEFORE UPDATE OF estimate_id, client_id ON payment_obligations
WHEN NEW.estimate_id IS NOT NULL
BEGIN
    SELECT RAISE(ABORT, 'estimate does not belong to client')
    WHERE NOT EXISTS (
        SELECT 1 FROM estimates WHERE id = NEW.estimate_id AND client_id = NEW.client_id
    );
END;

CREATE TRIGGER IF NOT EXISTS trg_estimates_client_reassign_guard
BEFORE UPDATE OF client_id ON estimates
WHEN NEW.client_id != OLD.client_id
BEGIN
    SELECT RAISE(ABORT, 'cannot reassign client on linked estimate')
    WHERE EXISTS (
        SELECT 1 FROM payment_obligations WHERE estimate_id = OLD.id AND client_id != NEW.client_id
    );
END;
