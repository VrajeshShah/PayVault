package appinfo_test

import (
	"testing"

	"github.com/vrajeshshah/payvault/internal/appinfo"
)

func TestSummary(t *testing.T) {
	got := appinfo.Summary()
	want := "PayVault v0.1.0"
	if got != want {
		t.Fatalf("Summary() = %q, want %q", got, want)
	}
}
