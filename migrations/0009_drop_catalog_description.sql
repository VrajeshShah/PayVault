-- PayVault v0.6.0 forward migration:
--   Rebuild service_catalog without description, preserving all existing rows,
--   CHECK constraints, indexes, and estimate_items.catalog_service_id foreign keys.

-- Defer FK checks until D1 commits the migration transaction; PRAGMA foreign_keys = OFF
-- is ignored inside D1's implicit migration transaction.
PRAGMA defer_foreign_keys = ON;

CREATE TABLE service_catalog_new (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    default_amount_paise INTEGER NOT NULL DEFAULT 0 CHECK (default_amount_paise >= 0),
    status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'archived')),
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

INSERT INTO service_catalog_new (
    id,
    name,
    default_amount_paise,
    status,
    created_at,
    updated_at
)
SELECT
    id,
    name,
    default_amount_paise,
    status,
    created_at,
    updated_at
FROM service_catalog;

DROP TABLE service_catalog;
ALTER TABLE service_catalog_new RENAME TO service_catalog;

CREATE UNIQUE INDEX IF NOT EXISTS idx_service_catalog_name_nocase
    ON service_catalog(name COLLATE NOCASE);

CREATE INDEX IF NOT EXISTS idx_service_catalog_status
    ON service_catalog(status, name COLLATE NOCASE);

PRAGMA defer_foreign_keys = OFF;
