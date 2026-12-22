-- +goose Up
CREATE TABLE IF NOT EXISTS application_settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

-- +goose Down
-- Forward-only migration: do not drop user data automatically.
SELECT 1;
