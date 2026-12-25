-- Expand-only forward migration for PayVault MVP payment domain.
-- Monetary amounts are stored strictly as integer minor units (INR paise).
-- Dates use ISO YYYY-MM-DD; timestamps use UTC RFC 3339.

CREATE TABLE IF NOT EXISTS agreements (
    id TEXT PRIMARY KEY,
    client_id TEXT NOT NULL REFERENCES clients(id) ON DELETE RESTRICT,
    service_id TEXT REFERENCES services(id) ON DELETE RESTRICT,
    title TEXT NOT NULL,
    amount_paise INTEGER NOT NULL CHECK (amount_paise > 0),
    billing_interval TEXT NOT NULL CHECK (
        billing_interval IN ('one_time', 'weekly', 'monthly', 'quarterly', 'every_4_months', 'yearly', 'custom')
    ),
    interval_days INTEGER CHECK (interval_days IS NULL OR interval_days > 0),
    start_date TEXT NOT NULL,
    end_date TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'paused', 'ended')),
    notes TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_agreements_client_status
    ON agreements(client_id, status, start_date DESC);

CREATE TABLE IF NOT EXISTS payment_obligations (
    id TEXT PRIMARY KEY,
    client_id TEXT NOT NULL REFERENCES clients(id) ON DELETE RESTRICT,
    service_id TEXT REFERENCES services(id) ON DELETE RESTRICT,
    agreement_id TEXT REFERENCES agreements(id) ON DELETE RESTRICT,
    title TEXT NOT NULL,
    amount_paise INTEGER NOT NULL CHECK (amount_paise > 0),
    original_due_date TEXT NOT NULL,
    due_date TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'partial', 'paid', 'void')),
    notes TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_obligations_due_status
    ON payment_obligations(status, due_date ASC);

CREATE INDEX IF NOT EXISTS idx_obligations_client_status
    ON payment_obligations(client_id, status, due_date ASC);

CREATE TABLE IF NOT EXISTS transactions (
    id TEXT PRIMARY KEY,
    client_id TEXT NOT NULL REFERENCES clients(id) ON DELETE RESTRICT,
    amount_paise INTEGER NOT NULL CHECK (amount_paise > 0),
    method TEXT NOT NULL CHECK (method IN ('cash', 'bank_transfer', 'upi', 'card', 'other')),
    paid_on TEXT NOT NULL,
    reference TEXT NOT NULL DEFAULT '',
    notes TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'recorded' CHECK (status IN ('recorded', 'voided')),
    void_reason TEXT NOT NULL DEFAULT '',
    voided_at TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_transactions_client_paid
    ON transactions(client_id, status, paid_on DESC);

CREATE INDEX IF NOT EXISTS idx_transactions_paid_on
    ON transactions(status, paid_on DESC);

CREATE TABLE IF NOT EXISTS payment_allocations (
    id TEXT PRIMARY KEY,
    transaction_id TEXT NOT NULL REFERENCES transactions(id) ON DELETE RESTRICT,
    obligation_id TEXT NOT NULL REFERENCES payment_obligations(id) ON DELETE RESTRICT,
    amount_paise INTEGER NOT NULL CHECK (amount_paise > 0),
    created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_allocations_obligation
    ON payment_allocations(obligation_id);

CREATE INDEX IF NOT EXISTS idx_allocations_transaction
    ON payment_allocations(transaction_id);

CREATE TABLE IF NOT EXISTS extensions (
    id TEXT PRIMARY KEY,
    obligation_id TEXT NOT NULL REFERENCES payment_obligations(id) ON DELETE RESTRICT,
    previous_due_date TEXT NOT NULL,
    new_due_date TEXT NOT NULL,
    reason TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_extensions_obligation
    ON extensions(obligation_id, created_at DESC);
