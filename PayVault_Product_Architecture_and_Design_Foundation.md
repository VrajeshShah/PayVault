# PayVault

## Product, Architecture & Design Foundation

**Document status:** Baseline decisions captured\
**Date:** 22 December 2026\
**Purpose:** A practical foundation for product design and
implementation. This document records decisions already made,
distinguishes them from recommendations, and lists the questions that
still need confirmation.

------------------------------------------------------------------------

# 1. Product vision

PayVault is a **single-user, local-first client payment lifecycle
manager**.

It helps the user manage clients, services, agreed payment terms,
expected payments, received payments, outstanding balances, payment
history, extensions and follow-up communication.

PayVault is deliberately **not** intended to become a CRM, accounting
suite, ERP, invoicing platform or cloud business-management service.

## Product principles

1.  **Local-first:** Core functionality works offline. The user's data
    lives locally.
2.  **Lightweight:** Minimise CPU, RAM, disk usage, startup time,
    background activity and dependencies.
3.  **User-controlled:** No mandatory account, cloud service, telemetry
    service or always-running process.
4.  **Simple workflow:** Open the app, do the work, close the app.
5.  **Historical integrity:** Changes to agreements and due dates must
    not silently rewrite payment history.
6.  **Explicit actions:** Sending messages, recording payments,
    importing data and replacing a database require clear user action.
7.  **Minimal interface:** Prioritise clarity and useful information
    over decoration and feature density.

## Non-goals

-   Multi-user collaboration or synchronisation.
-   Cloud-hosted database or mandatory online account.
-   Full accounting, tax filing, payroll or inventory management.
-   Automatic access blocking in third-party services without an
    explicit supported integration.
-   A background daemon, always-on scheduler, tray process or automatic
    startup service.
-   Complex analytics dashboards that add significant maintenance or
    runtime cost.

------------------------------------------------------------------------

# 2. Selected technology stack

`<escape>`{=html}`</escape> ┌──────────────────────────────────────────────────────┐ │                    PAYVAULT APP                      │ │                                                      │ │  ┌────────────────────────────────────────────────┐  │ │  │ Frontend                                       │  │ │  │ Svelte 5 + TypeScript + DaisyUI                │  │ │  │ Tailwind CSS + Vite                            │  │ │  └───────────────────────┬────────────────────────┘  │ │                          │ Wails bindings/events     │ │  ┌───────────────────────▼────────────────────────┐  │ │  │ Backend                                        │  │ │  │ Go                                             │  │ │  │ Application services, validation, workflows    │  │ │  └───────────────────────┬────────────────────────┘  │ │                          │                           │ │  ┌───────────────────────▼────────────────────────┐  │ │  │ Persistence                                     │  │ │  │ SQLite + Goose migrations                       │  │ │  └────────────────────────────────────────────────┘  │ │                                                      │ │  Wails desktop shell + OS-provided WebView           │ └──────────────────────────────────────────────────────┘ <escape>``</escape>`{=html}

  -----------------------------------------------------------------------
  Layer                   Selected technology     Responsibility
  ----------------------- ----------------------- -----------------------
  Desktop shell           Wails                   Native window, desktop
                                                  integration,
                                                  Go/frontend bridge

  Backend                 Go                      Business rules,
                                                  validation, application
                                                  services

  Frontend                Svelte 5 + TypeScript   UI components,
                                                  interaction and
                                                  presentation state

  CSS framework           Tailwind CSS            Utility styling and
                                                  build-time CSS
                                                  generation

  Component styling       DaisyUI                 Consistent base
                                                  component styles and
                                                  theme integration

  Frontend build          Vite                    Development server and
                                                  production asset build

  Database                SQLite                  Local persistent data

  Migrations              Goose                   Versioned SQL schema
                                                  migrations
  -----------------------------------------------------------------------

## Packaging model

-   The compiled frontend assets are embedded into the Go application.
-   The application is distributed as a platform-specific desktop
    executable/package.
-   Node.js, npm and the Svelte compiler are development/build-time
    tools only. They are not required on the user's machine at runtime.
-   Wails uses the operating system's WebView. PayVault does not bundle
    Chromium.
-   The application should not start a separate frontend server or a
    separate Go backend process.
-   The SQLite database is user data and must remain outside the
    embedded application binary.

**Important:** A single embedded application does not mean one identical
executable works on every operating system. Build and package separately
for each supported OS and architecture. The system WebView and native
dependencies vary by platform.

## Technology decision boundaries

-   Use Wails-generated Go/TypeScript bindings for normal backend calls.
-   Use Wails events only for genuine asynchronous progress or
    notifications that need to reach the UI.
-   Do not introduce HTMX, Templ, a separate HTTP application server or
    a second frontend framework.
-   Do not introduce SvelteKit; PayVault is a desktop application, not a
    server-rendered website.
-   Do not add Redux, MobX, TanStack Query or another
    state-management/data-fetching framework without a demonstrated
    need.
-   Keep business rules and authoritative validation in Go. Frontend
    validation is for immediate user feedback, not a substitute for
    backend validation.

------------------------------------------------------------------------

# 3. Performance and resource philosophy

Performance is a product requirement, not a final optimisation phase.

## Runtime principles

1.  **No background daemon:** Closing PayVault must stop
    application-owned work.
2.  **No polling by default:** Do not continuously poll the database or
    run periodic frontend refresh loops.
3.  **No idle work:** When the user is not interacting, the application
    should be effectively idle.
4.  **No unnecessary processes:** Keep the app in one process unless a
    future requirement makes a separate process unavoidable.
5.  **No unnecessary runtime dependencies:** Prefer Go standard-library
    capabilities and small, maintained libraries where practical.
6.  **Lazy loading:** Load page data when needed. Do not load every
    client, transaction and obligation into memory at startup.
7.  **Database pagination:** Use SQL filtering, ordering and pagination
    rather than loading large datasets and filtering everything in the
    browser.
8.  **Small frontend:** Avoid large UI component suites, charting
    libraries, animation frameworks and unnecessary icons or fonts.
9.  **Efficient rendering:** Update only the UI regions that need to
    change. Avoid unnecessary reactive state and repeated expensive
    computations.
10. **Bounded work:** Use sensible limits for result sizes, attachment
    previews, imports and exports.

## Initial performance targets

These are **targets to measure**, not promises or verified results.
Establish a baseline on representative hardware and operating systems
before treating them as acceptance criteria.

  ------------------------------------------------------------------------
  Metric                              Initial target Measurement notes
  --------------------- ---------------------------- ---------------------
  Cold application                    \< 1.5 seconds Measure from launch
  startup                                            to usable first
                                                     screen

  Warm startup                           \< 1 second Measure separately
                                                     from cold startup

  Idle CPU                                   Near 0% After initial load
                                                     and settling

  Idle memory              \< 100 MB where practical Measure process and
                                                     WebView footprint;
                                                     platform varies

  Shutdown                 \< 500 ms where practical Excluding explicit
                                                     user-visible export
                                                     work

  Typical page             \< 200 ms where practical Search, navigation
  interaction                                        and ordinary UI
                                                     updates

  Large table behaviour               Bounded memory Verify with realistic
                                                     large datasets
  ------------------------------------------------------------------------

Do not distort architecture to hit an arbitrary number. Measure first,
profile the actual bottleneck, then optimise.

## Frontend performance rules

-   Use Svelte 5's built-in reactivity; avoid adding a state library by
    default.
-   Keep state local to the component or page unless it genuinely needs
    to be shared.
-   Avoid global reactive stores for data that can be fetched when a
    page opens.
-   Do not repeatedly fetch data when a local state update is
    sufficient.
-   Use debouncing for expensive search queries where appropriate.
-   Use server-side/database pagination for large lists.
-   Avoid unnecessary transitions, animation and continuously updating
    visualisations.
-   Use a small, consistent icon set and avoid loading large icon packs
    at runtime.
-   Prefer system fonts or one carefully selected bundled font over
    multiple font families and weights.

------------------------------------------------------------------------

# 4. Application structure and navigation

The main navigation should remain small and predictable.

## Primary navigation

1.  **Overview**
2.  **Clients**
3.  **Payments**
4.  **Settings**

Notifications and items requiring attention should appear in the
Overview rather than creating another primary navigation section.

## Overview

The Overview should answer:

-   What needs attention?
-   Which payments are overdue?
-   Which payments are due soon?
-   What has recently been received?
-   Which clients have outstanding balances?

Avoid turning the Overview into a large analytics dashboard. Show
actionable summaries and concise lists first.

## Clients

The Clients area should support:

-   Client list, search and filters.
-   Client details and contact information.
-   Services and active agreements.
-   Outstanding obligations.
-   Payment history.
-   Communication actions.
-   Manually recorded service restrictions/reactivations.

## Payments

The Payments area should support:

-   Expected payments and due dates.
-   Received payments.
-   Partial payments.
-   Outstanding amounts.
-   Overdue duration.
-   Payment history.
-   Extensions and revised expectations.
-   Filtering and pagination.

## Settings

Settings should include, as applicable:

-   Appearance: dark/light theme.
-   Database location and backup/import/export actions.
-   Application preferences.
-   Communication configuration.
-   About/version and database schema information.

------------------------------------------------------------------------

# 5. Visual design direction

## Design language recommendation

Use a **quiet, neutral productivity-app design language**, drawing on
familiar conventions from GitHub Primer and Linear-style desktop
productivity interfaces, without copying either product.

The goal is not to make PayVault look flashy. It should look dependable,
calm, precise and modern.

DaisyUI should provide convenient component foundations, but the
product's visual identity must come from a small set of custom design
tokens and consistent component rules.

### Visual characteristics

-   Minimal, restrained and information-focused.
-   Clear typography and hierarchy.
-   Compact but comfortable data tables.
-   Consistent spacing and alignment.
-   Subtle borders and surface differences instead of heavy shadows.
-   Small, purposeful status indicators.
-   Consistent controls, form fields, dialogs and navigation.
-   No decorative gradients.
-   No oversized illustrations.
-   No excessive cards or nested card layouts.
-   No gratuitous animations.
-   No unnecessary visual clutter.

## Theme behaviour: dark and light

**Dark mode is the first-launch default.**

The user can switch to light mode in Settings. The selected theme must
be persisted and restored on every subsequent launch.

Required behaviour:

1.  On a fresh installation, use dark mode.
2.  If the user selects light mode, save that preference persistently.
3.  On the next launch, start in light mode.
4.  If the user switches back to dark mode, persist that choice too.
5.  Do not silently override an explicit saved preference with the
    operating system's theme.
6.  Apply the selected theme consistently to every page, dialog, menu,
    table, tooltip and notification surface owned by the app.
7.  Theme changes should apply immediately without requiring an
    application restart.

Suggested setting:

-   `appearance.theme = "dark"` on first launch.
-   Allowed values: `"dark"` and `"light"`.

Persist this preference in application settings. If settings are stored
in SQLite, it should be part of the normal application settings model.

## Theme palette direction

The following are starting design tokens, not final approved colour
values. Validate contrast and appearance in the actual application.

  -----------------------------------------------------------------------
  Token                   Dark mode direction     Light mode direction
  ----------------------- ----------------------- -----------------------
  App background          Deep charcoal, not pure Soft neutral/off-white
                          black                   

  Main surface            Slightly lighter        White
                          charcoal                

  Secondary surface       Muted charcoal          Light neutral grey

  Primary text            Soft near-white         Dark charcoal

  Secondary text          Muted cool grey         Medium grey

  Border                  Subtle dark grey        Subtle light grey

  Primary accent          Restrained blue         Same accent family

  Success                 Muted green             Accessible green

  Warning                 Muted amber             Accessible amber

  Error                   Muted red               Accessible red

  Focus                   Clearly visible accent  Clearly visible accent
                          ring                    ring
  -----------------------------------------------------------------------

### Semantic colour rules

-   **Success:** payment received, active/complete state.
-   **Warning:** due soon, needs attention.
-   **Error:** overdue, failed operation, destructive action.
-   **Neutral:** draft, inactive, informational state.
-   Never communicate status using colour alone. Include text or an
    appropriate icon.
-   Keep status colours consistent throughout the application.

## Typography

-   Use one primary font family.
-   Prefer a clean system font stack initially to reduce bundled assets.
-   Use a small, consistent type scale.
-   Use tabular numerals for currency, amounts, dates and other aligned
    numeric data where supported.
-   Avoid tiny text in tables and forms.
-   Use font weight and spacing for hierarchy rather than many font
    sizes.

## Spacing and layout

Adopt a consistent spacing scale, for example:

`4, 8, 12, 16, 20, 24, 32, 40, 48 px`

Use it consistently for:

-   Page margins.
-   Sidebar spacing.
-   Form field gaps.
-   Table row padding.
-   Dialog padding.
-   Section separation.

Avoid arbitrary one-off spacing values unless there is a clear visual
reason.

## Tables and forms

Tables are central to PayVault. Prioritise:

-   Readable column labels.
-   Consistent row heights.
-   Clear alignment of dates and currency.
-   Visible but subtle row separators.
-   Useful empty states.
-   Search and filtering that do not overwhelm the layout.
-   Pagination for large datasets.
-   Clear hover, selected and keyboard-focus states.

Forms should have:

-   Explicit labels.
-   Clear required/optional indicators.
-   Inline validation messages.
-   Sensible defaults.
-   Clear save/cancel actions.
-   Confirmation for destructive or irreversible actions.
-   No validation communicated only through colour.

## Accessibility and usability

-   Maintain sufficient text/background contrast.
-   Support keyboard navigation for primary workflows.
-   Provide visible focus indicators.
-   Use semantic labels and accessible names.
-   Do not rely only on colour, hover or icons to convey meaning.
-   Respect system-level reduced-motion preferences if motion is
    introduced.
-   Keep click targets comfortable, especially for important actions.

------------------------------------------------------------------------

# 6. Core payment domain model

The data model must preserve the distinction between what was agreed,
what is expected and what was actually paid.

## Core concepts

### Client

A person or organisation receiving a service.

### Service

The service provided to a client.

### Agreement

The commercial terms agreed with the client, including price, billing
interval and effective dates.

### Payment obligation

An expected payment generated from an agreement or created manually. It
has a due date, expected amount and settlement state.

### Transaction

An actual money movement recorded by the user. A transaction is not the
same thing as an expected payment.

### Payment allocation

Connects a received transaction to one or more payment obligations. This
supports partial payments and payments covering multiple obligations.

### Extension

Records an approved change to the expected payment date or arrangement.
Preserve the original due date and the reason/history; do not silently
overwrite the historical record.

## Suggested entities

The initial schema may include:

-   `clients`
-   `services`
-   `agreements`
-   `payment_obligations`
-   `transactions`
-   `payment_allocations`
-   `extensions`
-   `notifications`
-   `message_templates`
-   `communication_logs`
-   `restrictions`
-   `attachments` or attachment metadata
-   `application_settings`

This is a starting domain model, not a mandate to create every table
before the workflows are understood. Keep the schema normalised where it
improves integrity, but avoid speculative abstraction.

## Billing schedule flexibility

Support:

-   One-time payments.
-   Weekly.
-   Monthly.
-   Every 3 months.
-   Every 4 months.
-   Yearly.
-   Custom intervals where the user defines the recurrence.

The recurrence model must define how dates are calculated, especially
for month-end dates, leap years, schedule changes and agreement
start/end dates.

## Payment behaviour

-   Support full and partial payments.
-   Calculate outstanding amounts from obligations and allocations.
-   Preserve transaction history.
-   Avoid deleting or rewriting historical payment records to represent
    corrections.
-   Define explicit correction, reversal or void workflows.
-   Track due dates and overdue duration.
-   Preserve the original due date when an extension is granted.
-   Agreement changes should affect future obligations according to
    explicit effective-date rules, not rewrite past obligations.

------------------------------------------------------------------------

# 7. Notifications and communication

## Notifications and backup reminders

PayVault does not run a background service.

-   Calculate due-soon and overdue states when the app starts and when
    relevant data changes.
-   While the app is open, show relevant in-app notifications.
-   Optional native desktop notifications may be used while the
    application is running.
-   Do not promise delivery while the application is closed.
-   Do not introduce periodic polling unless a concrete requirement
    justifies it.

## WhatsApp

Initial approach:

-   Use WhatsApp Click-to-Chat to open a conversation with a prefilled
    message.
-   The user reviews and manually sends the message.
-   Do not claim that a normal Click-to-Chat link can silently send a
    message or attachment.
-   Official WhatsApp Business Platform integration can be considered
    later if the product needs automated sending and the user accepts
    its operational requirements.

## Email

-   Support user-initiated email actions.
-   Use templates where useful.
-   Attachments may be supported where practical.
-   Keep provider credentials out of plaintext database fields.
-   Do not send messages automatically without an explicit
    user-configured workflow and clear consent.

## Service restrictions

PayVault may record that a service was restricted or reactivated and
when/why it happened. It cannot actually block access in an external
service unless a future integration with that service's API is
implemented.

------------------------------------------------------------------------

# 8. Database, backup and migration safety

## Database

-   Use one primary SQLite database file for application data.
-   Keep it in an appropriate per-user application data directory.
-   Do not store the database inside the application bundle or
    executable directory.
-   Use transactions for multi-step financial data changes.
-   Add indexes based on real query patterns.
-   Use parameterised SQL.
-   Enable and configure SQLite features deliberately, including foreign
    keys and journal mode.
-   Avoid loading large datasets into memory unnecessarily.

## Export and backup

The user owns the database and must be able to export it to a location
of their choice.

-   Provide a manual export/backup action.
-   Produce a consistent, restorable database snapshot.
-   Use SQLite's backup API or an appropriately safe checkpoint/snapshot
    process.
-   Do not blindly copy a live database file while WAL mode is active.
-   Make the export destination clear.
-   Report success or failure explicitly.

## Import and restore

Import must be a deliberate, protected workflow:

1.  Select the database backup.
2.  Validate that it is a supported PayVault database.
3.  Check schema/application compatibility.
4.  Show the user what will be replaced.
5.  Require explicit confirmation.
6.  Create and verify a backup of the current database.
7.  Restore the selected database safely.
8.  Reopen and validate the restored database.
9.  Report the result clearly.

Never silently replace the current database.

## Schema migrations

Use Goose with embedded SQL migrations.

On startup:

1.  Open the database safely.
2.  Read the current schema version.
3.  Determine whether migrations are required.
4.  Present relevant migration information to the user.
5.  Create and verify a backup before a potentially destructive
    migration.
6.  Apply migrations in order and transactionally where supported.
7.  Verify the resulting schema.
8.  Update the recorded schema version.
9.  Continue application startup only if the database is in a valid
    state.

Keep the application version separate from the database schema version.
Test upgrades from every supported previous schema version.

A failed migration must not leave the user with an apparently successful
but inconsistent database.

## Credentials and secrets

-   Do not store provider passwords, API keys or access tokens in
    plaintext in SQLite.
-   Prefer the operating system's secure credential store.
-   Explain that credentials may need to be configured again when a
    database is moved to another machine, depending on the
    credential-storage design.

------------------------------------------------------------------------

# 9. Suggested code organisation

Keep the architecture understandable and avoid creating layers that do
not add value.

## Go backend

A possible starting structure:

`<escape>`{=html}`text</escape> backend/ ├── app/                 # Wails application lifecycle and bindings ├── internal/ │   ├── clients/         # Client workflows │   ├── payments/        # Obligations, transactions, allocations │   ├── agreements/      # Billing terms and recurrence │   ├── notifications/   # Due/overdue calculations │   ├── communications/ # Email/WhatsApp preparation and logs │   ├── database/        # SQLite connection and migrations │   ├── backup/          # Export/import/restore │   └── settings/        # Application preferences ├── migrations/          # Embedded Goose SQL migrations └── main.go <escape>``</escape>`{=html}

This is a suggested boundary, not a requirement to create empty packages
for every domain on day one.

## Frontend

`<escape>`{=html}`text</escape> frontend/ ├── src/ │   ├── components/ │   │   ├── common/ │   │   ├── clients/ │   │   ├── payments/ │   │   └── forms/ │   ├── pages/ │   │   ├── Overview.svelte │   │   ├── Clients.svelte │   │   ├── Payments.svelte │   │   └── Settings.svelte │   ├── lib/ │   │   ├── bindings/ │   │   ├── state/ │   │   └── utils/ │   ├── styles/ │   │   └── app.css │   ├── App.svelte │   └── main.ts ├── package.json ├── vite.config.ts └── tsconfig.json <escape>``</escape>`{=html}

Keep the structure proportional to the application. Do not create
abstractions, stores or utility modules until there is a real use for
them.

------------------------------------------------------------------------

# 10. Engineering rules

## Backend

-   Keep business rules in Go.
-   Validate every operation at the backend boundary.
-   Use database transactions for related financial updates.
-   Use explicit error types or structured errors where they improve UI
    handling.
-   Keep Wails-bound methods focused on application use cases.
-   Do not expose raw database operations directly to the frontend.
-   Avoid unnecessary goroutines and background workers.
-   Ensure shutdown closes database resources cleanly.

## Frontend

-   Use Svelte 5 and TypeScript.
-   Use Wails-generated bindings; do not maintain duplicate handwritten
    API contracts.
-   Keep presentation state in Svelte.
-   Keep financial calculations and authoritative validation in Go.
-   Do not add a global state-management library by default.
-   Avoid unnecessary dependencies and runtime libraries.
-   Keep components focused and reusable where reuse is real.
-   Do not put substantial business logic in Svelte components.

## Testing

Prioritise tests for:

-   Billing recurrence and date edge cases.
-   Partial payments and allocations.
-   Extensions and due-date history.
-   Agreement changes and future obligation generation.
-   Outstanding and overdue calculations.
-   Database migration from supported versions.
-   Backup and restore correctness.
-   Import validation and failure recovery.
-   Theme preference persistence across restarts.
-   Wails binding and frontend error handling.

------------------------------------------------------------------------

# 11. Decisions already made

  Decision                                                Status
  ------------------------------------------------------- --------------------
  Product is a local-first, single-user payment manager   Decided
  Go backend                                              Decided
  Wails desktop framework                                 Decided
  Svelte 5 + TypeScript frontend                          Decided
  Vite build tooling                                      Decided
  Tailwind CSS + DaisyUI                                  Decided
  SQLite database                                         Decided
  Goose migrations                                        Decided
  Embedded frontend assets                                Decided
  OS-provided WebView; no bundled Chromium                Decided
  No Node.js runtime requirement                          Decided
  No separate frontend server/process                     Decided
  Dark mode on first launch                               Decided
  Persist explicit theme choice across launches           Decided
  Light mode remains available                            Decided
  Minimal, neutral productivity-app design                Direction selected
  No background daemon or always-on scheduler             Decided
  Manual user-controlled database export/import           Decided

------------------------------------------------------------------------

# 12. Remaining questions requiring confirmation

The following items are still open. They can be resolved progressively; they do not all block the initial scaffold.

## Technical and release

1. **SQLite driver:** `modernc.org/sqlite` is selected for the initial release. It avoids CGO and simplifies Windows/macOS/Linux builds. Public benchmarks show that it can trail `mattn/go-sqlite3` in bulk writes and large reads, while the gap is smaller in application-like workloads. Before release, benchmark PayVault's own CRUD, pagination, migration, backup/restore, startup and memory workloads on supported platforms. Reconsider the driver only if measured performance or memory use is inadequate.
2. **Linux support matrix:** Which distributions and minimum versions will be officially supported? Wails v3's default Linux stack requires GTK4 and WebKitGTK 6.0; older distributions may need a different build path or may be excluded.
3. **CPU architectures:** Confirm release targets: Windows amd64/arm64, macOS Intel/Apple Silicon, Linux amd64/arm64, or a narrower first set.
4. **Updates and distribution:** How will releases be distributed and updated?
5. **Code signing:** Which Windows signing and macOS notarisation requirements apply?

## Payment workflows

6. **Payment methods:** Which methods should be recorded initially (cash, bank transfer, UPI, card, other)?
7. **Corrections:** What is the workflow for correcting, voiding or reversing an incorrectly recorded payment?
8. **Extensions:** Can an obligation receive multiple extensions? What reason/history must be recorded?
9. **Agreement changes:** What happens to already-generated future obligations when a billing agreement changes?
10. **Due-soon rule:** How many days before the due date should a payment be considered due soon? Should this be configurable?
11. **Backup reminder cadence:** How often should the optional reminder appear? It must be possible to disable it.

## Design and usability

12. **Accent colour:** Is a restrained blue acceptable as the PayVault accent?
13. **Font:** Use the system font stack, or bundle one font for consistent cross-platform appearance?
14. **Table density:** Compact information density or slightly more generous row spacing?
15. **Window behaviour:** What minimum window size should be enforced, and should the last window size/position be restored?
16. **Theme options:** Keep the initial theme selector strictly Dark/Light, or include a future System option? The confirmed default remains Dark, and a saved explicit choice must persist across launches.

## Operations

17. **Logging:** What local logs are needed for troubleshooting, and what information must never be logged?
18. **Performance baseline:** Which reference machines should be used to validate startup, idle CPU, memory and large-table performance?

# 13. Recommended implementation sequence

1.  Confirm Wails version and supported platforms; initialise the
    selected `modernc.org/sqlite` driver.
2.  Create the minimal Wails + Svelte 5 + TypeScript application.
3.  Embed frontend assets and verify the production build runs without
    Node.js.
4.  Establish design tokens and implement persistent dark/light theme
    switching.
5.  Implement SQLite connection, Goose migrations and safe application
    startup.
6.  Implement clients and services.
7.  Implement agreements and recurrence rules.
8.  Implement obligations, transactions, allocations, partial payments
    and extensions.
9.  Build Overview, Clients and Payments screens.
10. Implement backup/export/import and migration recovery.
11. Add communication workflows and notifications.
12. Profile resource usage and optimise measured bottlenecks.
13. Package and test on each supported operating system.

------------------------------------------------------------------------

# 14. Definition of success

PayVault succeeds when a user can open it, quickly understand which
clients and payments need attention, record and reconcile payments
accurately, preserve the full payment history, communicate with clients
when needed, safely back up their data and close the application without
leaving background processes running.

The interface should feel calm and predictable. The application should
feel responsive. The database should remain under the user's control.

**The guiding rule: build the smallest dependable application that
solves the payment-management problem well.**
