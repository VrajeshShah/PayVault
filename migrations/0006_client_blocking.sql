-- Expand-only forward migration for PayVault v0.3.0: manual client blocking & unblocking.
-- Preserves clients.status CHECK (status IN ('active', 'archived')), all foreign keys,
-- and existing ledger integrity triggers (trg_payment_allocations_guard, trg_transactions_no_revoid,
-- trg_extensions_guard). Client extensions reuse the existing extensions table.

ALTER TABLE clients ADD COLUMN is_blocked INTEGER NOT NULL DEFAULT 0 CHECK (is_blocked IN (0, 1));
ALTER TABLE clients ADD COLUMN blocked_at TEXT NOT NULL DEFAULT '';
ALTER TABLE clients ADD COLUMN block_reason TEXT NOT NULL DEFAULT '';

CREATE INDEX IF NOT EXISTS idx_clients_blocked_status
    ON clients(is_blocked, status, name COLLATE NOCASE);
