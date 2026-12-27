-- PayVault v0.4.0 forward migration:
--   1. Simplify clients table by dropping unused contact_name, email, and notes columns.
--      No index, trigger, CHECK constraint, or FK references these columns.
--   2. Rebuild estimates table with nullable client_id plus prospect_name and prospect_phone
--      so estimates no longer need to reference or touch the clients table.
--      Existing linked estimates preserve their client_id and snapshot prospect fields.
--   3. Recreate estimate indexes and NULL-safe trg_estimates_client_reassign_guard.
--      trg_obligations_estimate_client_insert_guard and
--      trg_obligations_estimate_client_update_guard remain attached to payment_obligations
--      and safely reject linking any NULL-client prospect estimate to an obligation.

-- Defer FK checks until D1 commits the migration transaction; PRAGMA foreign_keys = OFF
-- is ignored inside D1's implicit migration transaction.
PRAGMA defer_foreign_keys = ON;

ALTER TABLE clients DROP COLUMN contact_name;
ALTER TABLE clients DROP COLUMN email;
ALTER TABLE clients DROP COLUMN notes;

DROP TRIGGER IF EXISTS trg_estimates_client_reassign_guard;
DROP TRIGGER IF EXISTS trg_obligations_estimate_client_insert_guard;
DROP TRIGGER IF EXISTS trg_obligations_estimate_client_update_guard;

CREATE TABLE estimates_new (
    id TEXT PRIMARY KEY,
    estimate_number TEXT NOT NULL UNIQUE,
    client_id TEXT REFERENCES clients(id) ON DELETE RESTRICT,
    prospect_name TEXT NOT NULL DEFAULT '',
    prospect_phone TEXT NOT NULL DEFAULT '',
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

INSERT INTO estimates_new (
    id,
    estimate_number,
    client_id,
    prospect_name,
    prospect_phone,
    title,
    billing_term,
    custom_days,
    status,
    total_paise,
    due_date,
    notes,
    approved_at,
    created_at,
    updated_at
)
SELECT
    e.id,
    e.estimate_number,
    e.client_id,
    COALESCE(c.name, ''),
    COALESCE(c.phone, ''),
    e.title,
    e.billing_term,
    e.custom_days,
    e.status,
    e.total_paise,
    e.due_date,
    e.notes,
    e.approved_at,
    e.created_at,
    e.updated_at
FROM estimates e
LEFT JOIN clients c ON c.id = e.client_id;

DROP TABLE estimates;
ALTER TABLE estimates_new RENAME TO estimates;

CREATE INDEX IF NOT EXISTS idx_estimates_client_status
    ON estimates(client_id, status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_estimates_status_created
    ON estimates(status, created_at DESC);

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
WHEN NEW.client_id IS NOT OLD.client_id
BEGIN
    SELECT RAISE(ABORT, 'cannot reassign client on linked estimate')
    WHERE EXISTS (
        SELECT 1 FROM payment_obligations WHERE estimate_id = OLD.id AND client_id IS NOT NEW.client_id
    );
END;

PRAGMA defer_foreign_keys = OFF;
