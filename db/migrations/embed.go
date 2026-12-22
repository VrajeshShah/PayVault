// Package migrations embeds PayVault's forward-only Goose SQL migrations.
package migrations

import "embed"

// FS contains all SQL migration files rooted at db/migrations.
//
//go:embed *.sql
var FS embed.FS
