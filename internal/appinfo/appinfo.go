// Package appinfo exposes application metadata for PayVault.
package appinfo

// Name is the display name of the desktop application.
const Name = "PayVault"

// Version is the semantic application version, kept separate from DB schema version.
const Version = "0.1.0"

// Summary returns a single-line human-readable identifier for the application.
func Summary() string {
	return Name + " v" + Version
}
