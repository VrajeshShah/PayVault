# PayVault

## Product, Architecture & Design Foundation

**Document status:** Updated baseline — Cloudflare Workers full rewrite\
**Date:** 23 December 2026\
**Supersedes:** 22 December 2026 Wails / Go / local-first desktop baseline\
**Purpose:** Single source of truth for PayVault's product scope, Cloudflare Workers architecture, best practices, security/encryption design, Go/Wails removal plan, and delivery milestones.

> **Important sequencing decisions (23 December 2026):**
> - Full rewrite to **Svelte 5 + TypeScript + Hono + Cloudflare Workers + Static Assets + Cloudflare D1** running strictly on Cloudflare's **₹0 free tier with no credit card required**.
> - **All Go, Wails, and Goose artifacts will be completely removed** in a dedicated cleanup milestone once TypeScript/Worker parity is verified.
> - **Application-level encryption (AES-256-GCM)** is designed now and implemented when handling sensitive PII fields and external API secrets.
> - **Google SSO (single sign-on)** is implemented **last** as a dedicated milestone after core features are complete.

------------------------------------------------------------------------

# 1. Product vision

PayVault is a **cloud-hosted, zero-cost client payment lifecycle manager**.

It helps track clients, services, agreed payment terms, expected payments, received payments, outstanding balances, payment history, extensions, and follow-up communication from any device with internet access.

PayVault is deliberately **not** intended to become a CRM, accounting suite, ERP, invoicing platform, or paid SaaS platform.

## Product principles

1. **Zero cost, zero credit card:** Run permanently within Cloudflare's free tier (`*.workers.dev`, Workers Static Assets, D1) and free GitHub Actions CI/CD without entering payment details.
2. **Accessible anywhere:** Web app hosted on HTTPS, usable from laptop or phone without installing OS-specific binaries or managing code signing.
3. **Lightweight and edge-friendly:** Stay well under Cloudflare Workers' **10 ms active CPU** budget and minimize dependencies, bundle size, and D1 row scans.
4. **User-owned, exportable data:** Data lives in Cloudflare D1, with automatic 7-day Time Travel recovery plus downloadable `.sql` and JSON/CSV exports.
5. **Simple workflow:** Open the URL, do the work, close the tab. No unnecessary polling or heavy background work.
6. **Historical integrity:** Changes to agreements and due dates must not silently rewrite payment history.
7. **Explicit actions:** Sending messages, recording payments, importing data, and restoring backups require clear user action.
8. **Minimal interface:** Prioritize clarity and useful information over decoration and feature density.

## Non-goals

- Paid cloud add-ons that require a credit card (Cloudflare R2, Cloudflare Zero Trust / Access, Workers Paid plan, paid managed auth).
- Offline-first / desktop WebView packaging (Wails, native installers, OS code signing).
- Full accounting, tax filing, payroll, or inventory management.
- Automatic access blocking in third-party services without an explicit supported integration.
- Password-based authentication (Google SSO only when auth is enabled).
- Complex analytics dashboards or heavy server-side PDF rendering.

------------------------------------------------------------------------

# 2. Selected technology stack

```text
┌────────────────────────────────────────────────────────────────┐
│                  CLOUDFLARE WORKERS (FREE PLAN)                │
│                 https://payvault.<subdomain>.workers.dev       │
│                                                                │
│  ┌──────────────────────────────────────────────────────────┐  │
│  │ Static Assets (unmetered, free)                          │  │
│  │ Svelte 5 + TypeScript + Tailwind CSS v4 + DaisyUI v5     │  │
│  │ Built with Vite 7 → frontend/dist                        │  │
│  └──────────────────────────┬───────────────────────────────┘  │
│                             │ Same-origin fetch('/api/...')    │
│  ┌──────────────────────────▼───────────────────────────────┐  │
│  │ Worker API (TypeScript + Hono)                           │  │
│  │ Validation (Zod), business rules, crypto, auth (last)    │  │
│  └──────────────────────────┬───────────────────────────────┘  │
│                             │ D1 binding (c.env.DB)            │
│  ┌──────────────────────────▼───────────────────────────────┐  │
│  │ Cloudflare D1 (Serverless SQLite)                        │  │
│  │ Parameterized SQL, indexes, db.batch(), Time Travel (7d) │  │
│  └──────────────────────────────────────────────────────────┘  │
│                                                                │
│  Secrets: Worker Secrets (wrangler secret put)                 │
│  CI/CD:   GitHub Actions → test → backup → migrate → deploy    │
└────────────────────────────────────────────────────────────────┘
```

| Layer | Selected technology | Responsibility |
|---|---|---|
| Hosting & runtime | **Cloudflare Workers (Free)** | Edge API runtime, permanent `*.workers.dev` HTTPS URL, no card required |
| Static hosting | **Workers Static Assets** | Unmetered delivery of compiled Svelte 5 assets (same origin as API) |
| Backend framework | **TypeScript + Hono** | Routing, middleware, typed `Bindings`, error handling, validation |
| Validation | **Zod** | Authoritative runtime request validation at every API boundary |
| Frontend | **Svelte 5 + TypeScript** | UI components, runes reactivity, presentation state (existing `frontend/`) |
| Styling | **Tailwind CSS v4 + DaisyUI v5** | Utility styling, dark/light themes, base component tokens |
| Frontend build | **Vite 7** | Dev server and production bundle to `frontend/dist` |
| Database | **Cloudflare D1** | Serverless SQLite persistence, parameterized queries, `db.batch()` atomicity |
| Migrations | **Wrangler D1 Migrations** | Versioned SQL files tracked in D1's `d1_migrations` table |
| Encryption (M7) | **Web Crypto (`crypto.subtle`)** | Native AES-256-GCM encryption for PII fields and external API secrets |
| Authentication (M9) | **Google OAuth 2.0 (OIDC)** | Sign-in with `openid email profile`, D1-backed sessions, email allowlist |
| CI/CD | **GitHub Actions** | Automated tests, typecheck, build, D1 export backup, migrate, deploy |
| Testing | **Vitest** (+ Wrangler/Miniflare pool) | Unit, API, D1 migration, and Svelte component tests |

## Deployment & billing guardrails

- **No credit card anywhere:** Only use Workers Free, Workers Static Assets, D1 Free, Worker Secrets, `*.workers.dev`, Google Cloud Console OAuth (skip Billing/Free Trial prompts), and GitHub Actions Free.
- **Avoid card-gated features:** Do **not** adopt Cloudflare R2, Cloudflare Zero Trust / Access, or Workers Paid unless billing requirements explicitly change later.
- **No custom domain required initially:** `https://payvault.<subdomain>.workers.dev` provides permanent HTTPS, automatic TLS, and browser Public Suffix List cookie isolation. A custom domain can be attached later in minutes without code changes.

## Technology decision boundaries

- Serve both static assets and `/api/*` from **one Worker** (same origin — no CORS configuration needed in production).
- Keep business rules, financial calculations, and authoritative validation in the Hono Worker backend. Frontend validation is for immediate UX feedback only.
- Use `db.batch([...])` for atomic multi-statement D1 writes (D1 does not support interactive multi-roundtrip transactions).
- Generate PDFs/printable receipts in the **browser** (0 ms Worker CPU), not with heavy server-side JS PDF libraries.
- Do **not** introduce SvelteKit SSR, heavy Node.js polyfills (`nodejs_compat` only if strictly required), global frontend state libraries (Redux/MobX/TanStack Query), or password hashing (`bcrypt`, `Argon2`, `PBKDF2`).
- Use `wrangler types` to generate accurate TypeScript bindings for `c.env` instead of hand-maintaining drift-prone ambient types.

------------------------------------------------------------------------

# 3. Cloudflare Workers free-tier limits & best practices

## Relevant free-tier caps (hard caps, no surprise bills)

| Resource | Free plan limit | Operational impact |
|---|---|---|
| Worker invocations | 100,000 requests/day | Resets at 00:00 UTC; errors if exceeded |
| Static assets | **Unmetered** | HTML/CSS/JS/icons do not burn the 100k quota |
| CPU time per request | **10 ms active CPU** | Network `fetch()` wait time and D1 wait time do **not** count |
| Memory per isolate | 128 MB | Keep queries and exports bounded/paginated |
| Subrequests per request | 50 | Covers external `fetch()` calls and D1 query limits |
| D1 databases | 10 per account | 1 primary database (`payvault-db`) |
| D1 max database size | 500 MB per DB (5 GB total) | Vastly exceeds PayVault's needs |
| D1 rows read | 5,000,000 rows/day | Counts **scanned** rows, not just returned rows |
| D1 rows written | 100,000 rows/day | Writes fail until 00:00 UTC if exceeded |
| D1 Time Travel | **7 days** | Always-on internal point-in-time recovery |
| Vars + secrets per Worker | 64 | Store dynamic/per-user secrets encrypted in D1 |

## Required Cloudflare Workers best practices

1. **No `process.env`:** Read all config, secrets, and bindings exclusively from `c.env` with strict TypeScript types generated by `wrangler types`.
2. **Pin `compatibility_date`:** Set an explicit `compatibility_date` in `wrangler.jsonc` and upgrade intentionally with tests.
3. **Respect the 10 ms CPU ceiling:**
   - Avoid CPU-heavy libraries (PDF generators, large XLSX parsers, password hashing).
   - Paginate/chunk bulk CSV/JSON exports and imports (e.g., 100–250 rows per request).
   - Rely on native `crypto.subtle` (AES-GCM, HMAC-SHA256, SHA-256) rather than pure-JS crypto libraries.
   - Outbound `fetch()` calls (WhatsApp Cloud API, email APIs, Google OAuth token exchange) wait on I/O and cost almost 0 ms CPU.
4. **Minimize D1 `rows_read`:**
   - Every list, search, and filter query must be backed by indexes matching its `WHERE` and `ORDER BY` clauses.
   - Always paginate server-side with bounded `LIMIT`/`OFFSET` (default 25, max 100) or cursor pagination.
   - Never run unbounded `SELECT *` on large tables during routine page loads.
5. **Atomic writes via `db.batch()`:** Group related inserts/updates (e.g., recording a transaction + payment allocations + status update) inside a single `c.env.DB.batch([...])` call.
6. **Prevent N+1 queries:** Prefer SQL joins or batched reads to stay comfortably below the 50-queries-per-invocation ceiling.
7. **Single Worker for API + Assets:** Configure `assets.directory = "./frontend/dist"` and `run_worker_first` / explicit `/api/*` routing (or SPA fallback with `not_found_handling: "single-page-application"`) so static assets stay unmetered and SPA refreshes work cleanly.
8. **Secure defaults at the edge:**
   - Set security headers (`X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, `X-Frame-Options: DENY`, and a clean `Content-Security-Policy`).
   - Strict JSON body size checks and Zod schema validation on every mutating route.
   - Never reflect arbitrary `Origin` headers or trust client-supplied IDs/roles for authorization.
9. **Safe logging:** Emit structured JSON logs without secrets, API tokens, cookies, raw request bodies, SQL bind values containing PII, or encryption keys.
10. **Strict separation of environments:** Never share secrets or databases between local dev (`.dev.vars` + local Wrangler D1 state) and production (`wrangler secret put` + remote D1).

------------------------------------------------------------------------

# 4. Performance and resource philosophy

Performance is an architectural requirement shaped by edge CPU and D1 scan budgets.

## Runtime principles

1. **Zero idle cost:** Workers scale to zero between requests; the browser tab must not poll continuously.
2. **Lazy data loading:** Fetch each page's data when navigated to; do not preload all clients, transactions, and obligations on initial load.
3. **Database pagination:** Filter, sort, and paginate in SQL.
4. **Small frontend bundle:** Keep Svelte 5 + Tailwind v4 + DaisyUI v5 lean; avoid large charting suites, animation libraries, or heavy icon packs.
5. **Bounded work:** Cap list page sizes, search query lengths, import batches, and attachment metadata.
6. **Browser-side heavy work:** Do formatting, printable receipt layouts, and PDF saving in the browser to protect the Worker's 10 ms CPU cap.

## Initial performance targets (to measure, not assume)

| Metric | Target | Notes |
|---|---|---|
| Worker active CPU time (CRUD) | `< 3 ms` (hard cap `10 ms`) | Verify via Cloudflare dashboard / Wrangler tail |
| Worker API response (edge + D1) | `< 200 ms` p95 | Measure in deployed Worker, not just localhost |
| Initial static asset load | Fast, cached at edge | Keep JS bundle small; unmetered static assets |
| Queries per API request | `<= 3` typical (hard cap `50`) | Avoid N+1 loops |
| Cron tick CPU time (if added) | `< 5 ms` (hard cap `10 ms`) | Process bounded batches only |

## Frontend performance rules

- Use Svelte 5 runes (`$state`, `$derived`, `$effect`) directly; avoid external state stores by default.
- Keep state local to the page/component unless genuinely shared (theme, active session).
- Debounce search inputs before calling `/api/*`.
- Update local state after confirmed mutations instead of unnecessarily re-fetching unrelated data.
- Respect `prefers-reduced-motion` if transitions are used.

------------------------------------------------------------------------

# 5. Application structure and navigation

The navigation stays small and predictable:

1. **Overview**
2. **Clients**
3. **Payments**
4. **Settings**

*(When Google SSO is added in Milestone 9, unauthenticated visitors see a minimal Sign-In screen before accessing the four sections.)*

## Overview

- What needs attention?
- Which payments are overdue?
- Which payments are due soon?
- What has recently been received?
- Which clients have outstanding balances?

Keep it concise and actionable — not a heavy analytics dashboard.

## Clients

- Client list, search, status filters, and pagination.
- Client details and contact information (only fields explicitly marked as PII are encrypted in Milestone 7).
- Services and active agreements.
- Outstanding obligations and payment history.
- Communication actions and manually recorded service restrictions/reactivations.

## Payments

- Expected payments and due dates.
- Received payments and partial payments.
- Outstanding amounts and overdue duration.
- Payment history, extensions, and revised expectations.
- Filtering, pagination, and browser-printable receipts.

## Settings

- Appearance: dark/light theme (persisted in `application_settings`).
- Data export (JSON/CSV download) and safe import/restore workflow.
- Application preferences (e.g., due-soon threshold, reminder preferences).
- Communication configuration (WhatsApp / email — secrets encrypted via Milestone 7).
- About/version, active D1 migration status, and (in Milestone 9) sign-out / account info.

------------------------------------------------------------------------

# 6. Visual design direction

The existing visual design direction remains unchanged:

- **Quiet, neutral productivity-app design language** inspired by familiar GitHub Primer / Linear conventions without copying either product.
- Minimal, restrained, information-focused, subtle borders instead of heavy shadows, no decorative gradients, no excessive nested cards, no gratuitous animations.
- DaisyUI provides base component primitives; visual identity comes from custom design tokens in `frontend/src/styles/app.css`.

## Theme behaviour: dark and light

**Dark mode is the first-launch default.**

1. On a fresh database, use dark mode (`appearance.theme = "dark"`).
2. Explicit theme choices (`"dark"` or `"light"`) persist in D1's `application_settings` table.
3. Restore the saved preference on subsequent loads; never silently override it with OS theme.
4. Apply immediately across all pages, dialogs, tables, menus, tooltips, and notifications without reloading.

## Theme palette direction

| Token | Dark mode direction | Light mode direction |
|---|---|---|
| App background | Deep charcoal (not pure black) | Soft neutral / off-white |
| Main surface | Slightly lighter charcoal | White |
| Secondary surface | Muted charcoal | Light neutral grey |
| Primary text | Soft near-white | Dark charcoal |
| Secondary text | Muted cool grey | Medium grey |
| Border | Subtle dark grey | Subtle light grey |
| Primary accent | Restrained blue | Same accent family |
| Success | Muted green | Accessible green |
| Warning | Muted amber | Accessible amber |
| Error | Muted red | Accessible red |
| Focus | Clearly visible accent ring | Clearly visible accent ring |

- Never communicate status with colour alone — pair with text or an icon.
- Use a single clean system font stack initially, tabular numerals for amounts and dates, and a consistent spacing scale (`4, 8, 12, 16, 20, 24, 32, 40, 48 px`).
- Tables must have readable headers, subtle row separators, clear alignment, useful empty states, search/filters, pagination, and keyboard focus states.
- Forms must have explicit labels, required/optional indicators, inline validation, clear save/cancel actions, and confirmation for destructive actions.

------------------------------------------------------------------------

# 7. Core payment domain model

The data model preserves the distinction between what was agreed, what is expected, and what was actually paid.

## Core concepts

- **Client:** Person or organisation receiving a service.
- **Service:** Service provided to a client.
- **Agreement:** Commercial terms (price, billing interval, effective dates).
- **Payment obligation:** Expected payment generated from an agreement or manually, with due date, expected amount, and settlement state.
- **Transaction:** Actual money movement recorded by the user.
- **Payment allocation:** Links a transaction to one or more obligations (supports partial payments and lump-sum multi-obligation payments).
- **Extension:** Approved change to due date/arrangement while preserving original due date and reason history.

## Planned entities

- `clients`
- `services`
- `agreements`
- `payment_obligations`
- `transactions`
- `payment_allocations`
- `extensions`
- `notifications`
- `message_templates`
- `communication_logs`
- `restrictions`
- `application_settings`
- `sessions` *(added in Milestone 9 for Google SSO)*

Normalize where it protects integrity; avoid speculative abstraction. Store monetary values safely (integer minor units such as paise/cents, not floating-point) and timestamps in UTC ISO-8601 (`RFC 3339`).

## Billing schedule flexibility

Support one-time, weekly, monthly, every 3 months, every 4 months, yearly, and custom recurrence intervals, with explicit handling for month-end dates, leap years, and effective-date changes.

## Payment behaviour

- Support full and partial payments.
- Derive outstanding balances from obligations and allocations.
- Never silently delete or rewrite historical transactions; use explicit correction, reversal, or void records.
- Preserve original due dates when granting extensions.
- Agreement updates apply only to future obligations according to explicit effective-date rules.

------------------------------------------------------------------------

# 8. Notifications and communication

## In-app notifications

- Calculate due-soon and overdue states on demand when loading Overview / Payments and after relevant mutations.
- No continuous polling loops.

## WhatsApp

1. **Phase 1 (Click-to-Chat):** Build a `https://wa.me/...` link with a prefilled message for manual review and sending (0 ms Worker CPU, zero API cost).
2. **Phase 2 (optional — WhatsApp Business Cloud API):**
   - Outbound sends use `fetch()` to Meta's Graph API (wait time does not count against 10 ms CPU).
   - Inbound webhook signature verification (`X-Hub-Signature-256`) uses native `crypto.subtle` HMAC-SHA256 (< 1 ms CPU).
   - Store Meta API tokens/app secrets in **Worker Secrets** (single-user) or **AES-256-GCM encrypted in D1** (if editable/per-user).
   - *Cost note:* Worker remains ₹0, but Meta applies its own message pricing policies.

## Email

- User-initiated email actions via templates or HTTP email APIs (e.g., Resend/Brevo) using `fetch()`.
- Never store provider credentials in plaintext in D1.
- Note that sending from a custom sender address requires domain DNS verification (SPF/DKIM) later.

## Optional scheduled reminders (Cron Triggers)

- Cloudflare Workers Free includes Cron Triggers, subject to the same **10 ms CPU limit per tick**.
- Query only records due today / newly overdue with proper indexes and batch safely.

## Service restrictions

PayVault records that a service was restricted or reactivated (when and why). External access blocking requires a separate explicit API integration if ever added.

------------------------------------------------------------------------

# 9. Database, migrations, backup, secrets, encryption & auth

## Database & migrations (Cloudflare D1)

- Use one primary D1 database (`payvault-db`) configured in `wrangler.jsonc`.
- Store versioned SQL files in `migrations/` (e.g., `0001_initial_schema.sql`, `0002_clients_and_services.sql`).
- Remove Goose-specific comments (`-- +goose Up` / `-- +goose Down`).
- Wrangler applies migrations idempotently and tracks applied versions in `d1_migrations`.
- **Backward-compatible migrations only (expand-then-contract):** Add nullable columns/new tables before deploying code that uses them; remove deprecated columns in a later release so brief deploy overlap never breaks live requests.

## Backup, export & restore

Two complementary backup layers (both ₹0, no R2, no card):

1. **D1 Time Travel (automatic, internal rollback):**
   - Always enabled inside Cloudflare for the last **7 days** (to the minute).
   - Roll back bad migrations or accidental deletes with:
     `npx wrangler d1 time-travel restore payvault-db --timestamp=<ISO>`
   - **Not a downloadable file** — treat it as short-term undo, not your only backup.
2. **Downloadable backups (`.sql` and in-app JSON/CSV):**
   - CLI / CI full SQL dump:
     `npx wrangler d1 export payvault-db --remote --output ./backup.sql`
   - Run an export **automatically in GitHub Actions right before `d1 migrations apply`** (and optionally on a weekly cron), storing it encrypted (e.g., `age`/`gpg`) as a GitHub Actions artifact (free retention up to 90 days).
   - Provide a Settings-page **Export JSON/CSV** endpoint (chunked/paginated to protect 10 ms CPU).
   - **Restore safety:** Always validate schema/format, show what will be replaced, require explicit confirmation, export a fresh pre-restore backup first, and verify row counts afterward. Never silently overwrite live data.

## Secrets & configuration management

| Type | Storage location | In Git? | Access | Examples |
|---|---|---|---|---|
| Non-secret config | `wrangler.jsonc` (`vars`) | Yes | `c.env.*` | `APP_ENV`, `GOOGLE_REDIRECT_URI`, `SESSION_TTL_DAYS` |
| App-level secrets | **Cloudflare Worker Secrets** (`wrangler secret put`) | **No** | `c.env.*` | `DATA_ENCRYPTION_KEY`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `ALLOWED_EMAIL`, global `WHATSAPP_API_TOKEN` |
| Local dev secrets | `.dev.vars` (gitignored) | **No** | `c.env.*` | Same keys as production with dev values |
| Dynamic / per-user secrets | **D1**, AES-256-GCM encrypted | N/A | Decrypt in Worker | User-configured WhatsApp / email API tokens |
| App preferences | **D1** (`application_settings`) | N/A | SQL query | `appearance.theme`, due-soon days |

- Worker Secrets are **write-only** (Cloudflare does not display saved values again) and survive normal `wrangler deploy` runs. Always keep an offline backup of secrets — especially `DATA_ENCRYPTION_KEY` — in a password manager.

## Encryption architecture (implemented in Milestone 7 with PII & secrets)

- Use native Web Crypto (`crypto.subtle`) **AES-256-GCM** with a random 256-bit master key (`DATA_ENCRYPTION_KEY`, base64-encoded Worker Secret).
- Generate a **unique random 96-bit IV** for every encryption operation.
- Store ciphertext with a version prefix so future key rotation is clean:
  `v1:<base64url-iv>:<base64url-ciphertext>`
- **CPU impact:** Native AES-GCM runs in microseconds via BoringSSL — decrypting 25–100 rows on a paginated screen stays well under 1–2 ms CPU.
- **Do NOT use PBKDF2/Argon2/bcrypt on Workers** (PBKDF2 is capped at 100k iterations in production and risks breaking the 10 ms CPU budget).
- **Queryability trade-off & opt-in PII classification:** Encrypted columns cannot be searched (`LIKE`), sorted (`ORDER BY`), or aggregated in SQL.
  - **Encrypt (explicit opt-in only):** **Only** fields explicitly marked as PII when added (future sensitive fields flagged by the owner) plus all external API credentials/tokens.
  - **Keep plaintext (default):** Any field **not** explicitly marked as PII is treated as non-PII and stored normally in D1, preserving full SQL search, sort, and filtering.
- **Backup caveat:** Raw `wrangler d1 export` dumps contain **ciphertext** for encrypted columns. Losing `DATA_ENCRYPTION_KEY` makes those backups permanently unreadable.
- *(D1 already applies infrastructure encryption at rest; app-level AES-GCM additionally protects against raw SQL dump/backup exposure.)*

## Google SSO architecture (implemented LAST in Milestone 9)

- Use **Google OAuth 2.0 / OIDC** requesting minimal non-sensitive scopes only: `openid`, `email`, `profile` (no Google Cloud billing account or credit card required).
- Use Authorization Code flow with **PKCE** + random `state` stored in a short-lived `HttpOnly`, `Secure`, `SameSite=Lax` cookie to prevent login CSRF.
- Verify `email_verified === true`, check the authenticated email against the configured `ALLOWED_EMAIL` allowlist (single-owner / allowlist model; no `owner_id` multi-user scoping needed), and bind the user record to Google's immutable `sub` ID.
- Issue **PayVault's own opaque session token** stored (hashed with SHA-256) in a D1 `sessions` table and sent in an `HttpOnly`, `Secure`, `SameSite=Lax` cookie.
  - Because PayVault manages its own sessions, it does **not** need Google refresh tokens — avoiding Google's 7-day Testing-mode refresh token expiry.
  - Testing mode with your email as a Test User works cleanly on `*.workers.dev` for personal use. (Public verification to remove the "unverified app" screen for strangers requires a custom domain.)
- Protect all state-changing `/api/*` requests with `Origin` header validation (CSRF defense) and enforce auth middleware globally on `/api/*` except `/api/auth/*` and `/api/health`.

## CI/CD pipeline (GitHub Actions)

On push to `main` (and PR checks on pull requests):

1. `npm ci` (workspace/frontend/worker)
2. Lint, `tsc --noEmit`, `svelte-check`, and `vitest run`
3. `npm run build` (compile Svelte 5 to `frontend/dist`)
4. Pre-migration backup: `npx wrangler d1 export payvault-db --remote --output backup.sql` (encrypted + uploaded as artifact)
5. `npx wrangler d1 migrations apply payvault-db --remote`
6. `npx wrangler deploy`

Required GitHub Actions secrets: **only** `CLOUDFLARE_API_TOKEN` (scoped to Workers Scripts Edit + D1 Edit) and `CLOUDFLARE_ACCOUNT_ID`.

------------------------------------------------------------------------

# 10. Target repository structure

After Milestone 3 removes all Go/Wails files:

```text
PayVault/
├── .github/
│   └── workflows/
│       └── deploy.yml          # CI tests, backup, D1 migrate, Worker deploy
├── migrations/
│   ├── 0001_initial_schema.sql
│   └── 0002_clients_and_services.sql
├── src/
│   ├── index.ts                # Hono app entry, security headers, /api mount
│   ├── env.ts                  # Typed Bindings (aligned with wrangler types)
│   ├── middleware/
│   │   ├── errors.ts           # Consistent JSON error responses
│   │   └── auth.ts             # Session guard (added in M9)
│   ├── lib/
│   │   ├── db.ts               # D1 helpers & pagination normalization
│   │   ├── crypto.ts           # AES-256-GCM + HMAC-SHA256 (added in M7)
│   │   └── validation.ts       # Shared Zod helpers
│   ├── routes/
│   │   ├── health.ts
│   │   ├── appInfo.ts
│   │   ├── settings.ts
│   │   ├── clients.ts
│   │   ├── services.ts
│   │   ├── agreements.ts       # M5
│   │   ├── payments.ts         # M5
│   │   ├── backup.ts           # M6
│   │   ├── comms.ts            # M8
│   │   └── auth.ts             # M9
│   └── services/               # Domain logic decoupled from HTTP handlers
├── frontend/
│   ├── src/
│   │   ├── components/
│   │   ├── pages/
│   │   │   ├── Overview.svelte
│   │   │   ├── Clients.svelte
│   │   │   ├── Payments.svelte
│   │   │   ├── Settings.svelte
│   │   │   └── Login.svelte    # M9
│   │   ├── lib/
│   │   │   └── api.ts          # fetch('/api/...') client
│   │   ├── styles/
│   │   │   └── app.css
│   │   ├── App.svelte
│   │   └── main.ts
│   ├── dist/                   # Static Assets output served by Worker
│   ├── package.json
│   ├── tsconfig.json
│   └── vite.config.ts
├── shared/                     # Optional shared TypeScript API DTO types
├── wrangler.jsonc              # Worker, Static Assets, D1 binding, vars
├── .dev.vars.example           # Documented local dev secret keys (no values)
├── package.json
├── tsconfig.json
└── PayVault_Product_Architecture_and_Design_Foundation.md
```

Keep the structure proportional — do not create empty placeholder files before a milestone needs them.

------------------------------------------------------------------------

# 11. Engineering rules & testing

## Backend (TypeScript + Hono + D1)

- Keep HTTP routing thin and domain rules in `src/services/`.
- Validate every input at the API boundary with Zod.
- Parameterize 100% of SQL queries (`.bind(...)`). Never interpolate user input into SQL.
- Use `db.batch([...])` for multi-step financial mutations.
- Return structured, consistent error shapes (`{ error: { code, message } }`) without leaking stack traces or SQL internals.
- Store money in integer minor units; store timestamps in UTC ISO-8601.
- Never log secrets, tokens, cookies, or decrypted PII.

## Frontend (Svelte 5 + TypeScript)

- Talk to the backend exclusively through `frontend/src/lib/api.ts` using same-origin `/api/*` calls.
- Share DTO types between backend and frontend (or derive via Hono RPC / shared types) to avoid contract drift.
- Keep presentation state in Svelte; keep financial math and authoritative validation in the Worker.
- No global state library or unnecessary runtime dependencies.

## Testing priorities

- Billing recurrence and calendar edge cases (month-end, leap year, schedule changes).
- Partial payments, multi-obligation allocations, corrections/reversals.
- Extensions and preserved original due-date history.
- Agreement changes and future-only obligation generation.
- Outstanding and overdue calculations.
- D1 migrations applied cleanly from scratch and upgraded across versions.
- Pagination bounds, validation errors, and index usage.
- Backup export/import validation and failure safety.
- Theme persistence across reloads.
- *(M7)* AES-256-GCM round-trip, unique IV enforcement, tampered ciphertext rejection, version prefix handling, missing key failure.
- *(M8)* WhatsApp webhook HMAC-SHA256 verification (valid/invalid/replay).
- *(M9)* OAuth `state`/PKCE validation, unverified/non-allowlisted email rejection, session expiry/logout, CSRF `Origin` checks, default-deny auth middleware on `/api/*`.

------------------------------------------------------------------------

# 12. Decisions already made

| Decision | Status |
|---|---|
| Rewrite PayVault onto **Cloudflare Workers Free** (₹0, no credit card) | Decided |
| Use **Workers Static Assets** for unmetered frontend hosting | Decided |
| Backend in **TypeScript + Hono + Zod** | Decided |
| Database in **Cloudflare D1** (serverless SQLite) | Decided |
| Migrations managed by **Wrangler D1 migrations** | Decided |
| Keep **Svelte 5 + TypeScript + Tailwind CSS v4 + DaisyUI v5 + Vite 7** | Decided |
| Dark mode default; explicit theme persisted in `application_settings` | Decided |
| Minimal, neutral productivity-app design direction | Decided |
| Single Worker serving both static assets and `/api/*` on `*.workers.dev` | Decided |
| Avoid card-gated services (R2, Zero Trust Access, Workers Paid) | Decided |
| Automated CI/CD + backup + D1 migration via **GitHub Actions** | Decided |
| **Remove all Go, Wails, and Goose files** in dedicated Milestone 3 | Decided |
| **AES-256-GCM (`crypto.subtle`) encryption** added with PII/secrets (M7) | Decided |
| **Google SSO (`openid email profile` + D1 sessions) with allowlist** implemented **last** (M9) | Decided |
| **Opt-in PII classification:** Only explicitly marked PII fields (plus API secrets) are encrypted; all unmarked fields are non-PII | Decided |
| Browser-side PDF/receipt generation to stay under 10 ms CPU cap | Decided |
| Retain core payment domain model & Click-to-Chat WhatsApp first | Decided |

------------------------------------------------------------------------

# 13. Remaining questions (deferred to their milestone)

The items below do **not** block starting Milestones 1–3; decide each when picking up its milestone:

1. **(M4)** **Off-platform backup destination:** Keep encrypted pre-migration/weekly `.sql` backups in GitHub Actions artifacts (90-day retention), or also push copies elsewhere (e.g., private backup repo or manual download)?
2. **(M8/M9)** **Custom domain later:** Stay on `*.workers.dev` indefinitely (sufficient for personal use) or plan to attach a domain later for public OAuth verification / custom sender email / extra WAF rules?
3. **(M5)** **Payment methods:** Initial list (cash, bank transfer, UPI, card, other)?
4. **(M5)** **Corrections workflow:** Exact reversal/void rules for wrongly recorded payments?
5. **(M5)** **Extensions:** Allow multiple extensions per obligation, and what required reason fields?
6. **(M5)** **Agreement changes:** Behavior for already-generated future obligations when an agreement changes?
7. **(M5/M8)** **Due-soon rule:** Default number of days before due date, and whether configurable in Settings?
8. **(M5)** **Currency & minor units:** Single default currency (e.g., INR) or multi-currency support per agreement/client?
9. **(M6)** **Accent colour & font:** Restrained blue accent + system font stack?
10. **(M6)** **Table density & minimum viewport:** Compact vs. comfortable density, and mobile viewport support target?

------------------------------------------------------------------------

# 14. Implementation milestones

### Milestone 1 — Scaffold Cloudflare Worker & D1 foundation
- Add root `package.json`, `tsconfig.json`, `wrangler.jsonc` (pinned `compatibility_date`, `assets.directory = "./frontend/dist"`, D1 binding `DB`, non-secret `vars`), and `.dev.vars.example`.
- Set up minimal Hono app (`src/index.ts`) with `/api/health`, security headers, structured error handler, and SPA static asset fallback.
- Provision free `payvault-db` D1 database and verify `wrangler dev` serves both UI and `/api/*` locally.
- Generate typed `Env`/`Bindings` with `wrangler types`.

### Milestone 2 — Port schema & existing backend parity to D1 + Hono
- Translate existing SQLite schema (`db/migrations/00001_initial_schema.sql`, `db/migrations/00002_clients_and_services.sql`) into Wrangler D1 migrations under `migrations/` (without `-- +goose` directives).
- Implement Hono routes + Zod validation + D1 queries for:
  - `GET /api/app-info`
  - `GET /api/settings/theme`, `PUT /api/settings/theme`
  - `GET/POST/PUT /api/clients`, `PATCH /api/clients/:id/status`
  - `GET/POST/PUT /api/services`, `PATCH /api/services/:id/status`
- Replace Wails calls in `frontend/src/lib/api.ts` with same-origin `fetch('/api/...')` calls and shared TypeScript DTO types.
- Verify theme persistence and full Clients/Services CRUD parity in Vitest + local `wrangler dev` before deleting Go code.

### Milestone 3 — Remove every Go, Wails, and Goose artifact
Clean the repository completely so PayVault is a pure TypeScript + Cloudflare Workers codebase with zero Go/Wails toolchain dependencies:
- **Delete Go backend & Wails entrypoints:**
  - `main.go`, `main_test.go`
  - `go.mod`, `go.sum`
  - `internal/` (`appinfo/`, `appservice/`, `clients/`, `database/`, `settings/`)
  - `db/migrations/embed.go` (and `db/` once migrations live in `migrations/`)
  - Compiled binary `bin/payvault` (and `bin/` if empty)
- **Remove Wails frontend coupling:**
  - Delete `frontend/bindings/`
  - Remove `@wailsio/runtime` from `frontend/package.json` and regenerate `frontend/package-lock.json`
  - Remove `"bindings/**/*.ts"` from `frontend/tsconfig.json`
  - Remove any Wails-only Vite plugins/references (e.g., review `preserveGitkeep` in `frontend/vite.config.ts`)
- **Remove Goose & Go tool configuration:**
  - Ensure no `-- +goose` annotations remain in any SQL migration file
  - Remove `"go:github.com/wailsapp/wails/v3/cmd/wails3"` from `mise.toml` (replace with Node/Wrangler if desired, or remove file)
  - Update or replace `rtam.yaml` (currently configured for `stack: go`, `**/*_test.go`, `go-json`, `go.mod`/`go.sum`) to match TypeScript/Vitest
- **Verify clean repo:**
  - Search repo for remaining `go`, `wails`, `goose`, `modernc`, `@wailsio` references
  - Confirm `npm ci`, `npm run check`, `npm test`, `npm run build`, and `wrangler deploy --dry-run` all succeed with no Go installed

### Milestone 4 — End-to-end GitHub Actions CI/CD & first live deploy
- Add `.github/workflows/deploy.yml`: test → typecheck → build → encrypted pre-migration `wrangler d1 export` backup artifact → `wrangler d1 migrations apply payvault-db --remote` → `wrangler deploy`.
- Configure `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` in GitHub Secrets.
- Verify live app on `https://payvault.<subdomain>.workers.dev` and confirm D1 Time Travel is active.

### Milestone 5 — Core payment domain (D1 + Hono)
- Add D1 migrations and services for `agreements`, `payment_obligations`, `transactions`, `payment_allocations`, `extensions`, and `restrictions`.
- Implement recurrence calculations (one-time, weekly, monthly, 3m, 4m, yearly, custom; month-end and leap-year edge cases).
- Use `db.batch()` for atomic partial payments, multi-obligation allocations, reversals/voids, and extensions preserving original due dates.
- Add thorough unit and local D1 integration tests.

### Milestone 6 — Overview, Payments UI & backup/export workflows
- Build Overview (overdue, due soon, recent receipts, outstanding balances) and Payments screens (expected/received/partial, allocations, extensions, filters, pagination).
- Implement browser-side printable receipt/PDF export (0 ms Worker CPU).
- Implement Settings **Export JSON/CSV** (chunked/paginated) and protected **Import/Restore** workflow with validation, confirmation, and pre-restore safety backup.

### Milestone 7 — Application-level encryption (AES-256-GCM) for PII & secrets
- Implement `src/lib/crypto.ts` using native `crypto.subtle` AES-256-GCM with `v1:<iv>:<ciphertext>` versioned format and random 96-bit IVs.
- Provision `DATA_ENCRYPTION_KEY` (random 256-bit base64) via `wrangler secret put` (plus `.dev.vars` for local dev and offline password-manager backup).
- Encrypt **only** fields explicitly marked as PII when added (unmarked fields remain non-PII plaintext in D1) and prepare encrypted storage for external API credentials (WhatsApp/email tokens).
- Add one-time migration/backfill script for any existing plaintext rows created before Milestone 7 and verify CPU stays well under 10 ms on paginated reads.

### Milestone 8 — Notifications & communication workflows
- In-app due-soon/overdue notification summaries on Overview.
- WhatsApp Click-to-Chat templates and manual `communication_logs`.
- Optional HTTP email API integration (credentials encrypted via Milestone 7).
- Optional WhatsApp Business Cloud API integration (`fetch()` outbound + `crypto.subtle` HMAC-SHA256 webhook verification) and optional Cron Triggers (bounded batch < 10 ms CPU).

### Milestone 9 — Google SSO & session security *(implemented last)*
- Create Google Cloud Console OAuth 2.0 Client ID (`openid email profile` only — no billing/card required).
- Store `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, and `ALLOWED_EMAIL` in Worker Secrets (`.dev.vars` locally).
- Add D1 migration for `sessions` (hashed opaque tokens, `user_sub`, expiry, metadata).
- Implement `/api/auth/login`, `/api/auth/callback` (PKCE + `state` validation, `email_verified` + allowlist check, `sub` binding), `/api/auth/me`, and `/api/auth/logout` with `HttpOnly`, `Secure`, `SameSite=Lax` cookies.
- Enable global default-deny auth middleware on `/api/*` (exempting `/api/health` and `/api/auth/*`) plus CSRF `Origin` checks on mutating routes.
- Add `Login.svelte` and Settings Sign-Out button.

### Milestone 10 — Free-tier hardening, verification & launch readiness
- Benchmark active Worker CPU time (`< 10 ms` ceiling) across CRUD, paginated lists, encryption/decryption, exports, and webhooks.
- Audit D1 query plans and `rows_read` counts under realistic datasets.
- Run a full disaster-recovery drill: `wrangler d1 export --remote` → restore into a fresh test D1 database → verify data integrity (including decrypting M7 fields with `DATA_ENCRYPTION_KEY`).
- Final security review (headers, secrets hygiene, auth bypass checks, logging redaction).

------------------------------------------------------------------------

# 15. Definition of success

PayVault succeeds when it runs permanently online at **₹0 with no credit card**, loads quickly from any device, keeps Go/Wails completely out of the repo, deploys cleanly via GitHub Actions with automatic D1 migrations and downloadable backups, protects PII and external secrets with fast native AES-256-GCM encryption, locks down access with Google SSO, and stays calm, minimal, and accurate for day-to-day payment management.

**The guiding rule: build the smallest dependable edge-native application that solves the payment-management problem well.**
