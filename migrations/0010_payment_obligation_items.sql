-- PayVault v0.6.0 forward migration:
--   Store per-payment service breakdown items directly on payment_obligations
--   with ON DELETE CASCADE for obligation cleanup and ON DELETE SET NULL for catalog deletes.
--   Preserves payment_obligations.estimate_id and existing ownership triggers for legacy rows.

CREATE TABLE IF NOT EXISTS payment_obligation_items (
    id TEXT PRIMARY KEY,
    obligation_id TEXT NOT NULL REFERENCES payment_obligations(id) ON DELETE CASCADE,
    catalog_service_id TEXT REFERENCES service_catalog(id) ON DELETE SET NULL,
    service_name TEXT NOT NULL,
    amount_paise INTEGER NOT NULL CHECK (amount_paise > 0),
    sort_order INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_obligation_items_obligation
    ON payment_obligation_items(obligation_id, sort_order);
