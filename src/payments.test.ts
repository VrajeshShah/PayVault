import { createHmac } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type {
  BusinessProfile,
  CatalogService,
  Client,
  Estimate,
  EstimatePage,
  Extension,
  Obligation,
  ObligationPage,
  OverviewSummary,
  Transaction,
  TransactionPage
} from '../shared/types';
import type { Bindings } from './env';
import { app as rawApp } from './index';
import { addDaysISO, diffDaysISO, todayISODate } from './lib/dates';

const TEST_SESSION_SECRET = 'payments-session-secret-must-be-at-least-32-bytes';
const TEST_AUTH_ENV = {
  GOOGLE_CLIENT_ID: 'payments-client.apps.googleusercontent.com',
  GOOGLE_CLIENT_SECRET: 'payments-secret',
  SESSION_SECRET: TEST_SESSION_SECRET,
  ALLOWED_EMAILS: 'owner@example.com'
};
function makeTestSessionCookie(email = 'owner@example.com'): string {
  const nowSec = Math.floor(Date.now() / 1000);
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const payload = Buffer.from(
    JSON.stringify({ sub: email, email, name: 'Owner', picture: '', iat: nowSec, exp: nowSec + 604800 })
  ).toString('base64url');
  const sig = createHmac('sha256', TEST_SESSION_SECRET).update(`${header}.${payload}`).digest('base64url');
  return `pv_session=${header}.${payload}.${sig}`;
}
const paymentCookies = new WeakMap<D1Database, string>();
const app = {
  request(input: RequestInfo | URL, init?: RequestInit, env?: Bindings) {
    const cookie = env?.DB ? paymentCookies.get(env.DB) : undefined;
    const headers = new Headers(init?.headers);
    if (cookie && !headers.has('Cookie')) headers.set('Cookie', cookie);
    return rawApp.request(input, { ...init, headers }, env);
  }
};

function loadMigration(name: string): string {
  return readFileSync(fileURLToPath(new URL(`../migrations/${name}`, import.meta.url)), 'utf8');
}

interface MockD1 extends D1Database {
  raw: DatabaseSync;
  queryCount: number;
  resetQueryCount: () => void;
}

function jsonReq(method: string, body: unknown): RequestInit {
  return {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  };
}

function createMemoryD1(): MockD1 {
  const raw = new DatabaseSync(':memory:');
  raw.exec('PRAGMA foreign_keys = ON;');
  raw.exec(`
    CREATE TABLE IF NOT EXISTS d1_migrations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT UNIQUE,
      applied_at TEXT DEFAULT CURRENT_TIMESTAMP
    );
  `);
  for (const file of [
    '0001_initial_schema.sql',
    '0002_clients_and_services.sql',
    '0003_payments_mvp.sql',
    '0004_ledger_integrity_triggers.sql',
    '0005_catalog_and_estimates.sql',
    '0006_client_blocking.sql',
    '0007_simplify_clients_and_prospect_estimates.sql',
    '0008_auth_and_catalog_cleanup.sql',
    '0009_drop_catalog_description.sql',
    '0010_payment_obligation_items.sql'
  ]) {
    raw.exec(loadMigration(file));
    raw.prepare('INSERT INTO d1_migrations (name) VALUES (?)').run(file);
  }

  let queryCount = 0;

  const execSyncRun = (sql: string, bound: unknown[]): D1Result => {
    const info = raw.prepare(sql).run(...(bound as never[]));
    return {
      results: [],
      success: true,
      meta: { duration: 0, changes: Number(info.changes), last_row_id: Number(info.lastInsertRowid) }
    } as D1Result;
  };

  const makeStatement = (sql: string, bound: unknown[] = []): D1PreparedStatement => {
    return {
      __sql: sql,
      __bound: bound,
      bind(...values: unknown[]) {
        return makeStatement(sql, values);
      },
      async first<T = Record<string, unknown>>(): Promise<T | null> {
        queryCount += 1;
        const row = raw.prepare(sql).get(...(bound as never[]));
        return (row ?? null) as T | null;
      },
      async all<T = Record<string, unknown>>(): Promise<D1Result<T>> {
        queryCount += 1;
        const rows = raw.prepare(sql).all(...(bound as never[]));
        return { results: rows as T[], success: true, meta: { duration: 0 } } as D1Result<T>;
      },
      async run(): Promise<D1Result> {
        queryCount += 1;
        return execSyncRun(sql, bound);
      }
    } as unknown as D1PreparedStatement;
  };

  const mockDb = {
    raw,
    get queryCount() {
      return queryCount;
    },
    resetQueryCount() {
      queryCount = 0;
    },
    prepare(sql: string) {
      return makeStatement(sql);
    },
    async batch(statements: D1PreparedStatement[]) {
      queryCount += 1;
      raw.exec('BEGIN IMMEDIATE;');
      try {
        const out: D1Result[] = [];
        for (const s of statements) {
          const inner = s as unknown as { __sql: string; __bound: unknown[] };
          out.push(execSyncRun(inner.__sql, inner.__bound));
        }
        raw.exec('COMMIT;');
        return out;
      } catch (err) {
        raw.exec('ROLLBACK;');
        throw err;
      }
    },
    async exec(sql: string) {
      raw.exec(sql);
      return { count: 1, duration: 0 };
    },
    async dump() {
      return new ArrayBuffer(0);
    }
  } as unknown as MockD1;
  paymentCookies.set(mockDb, makeTestSessionCookie());
  return mockDb;
}

function makeEnv(db: D1Database): Bindings {
  return {
    DB: db,
    APP_ENV: 'test',
    APP_VERSION: '0.6.0',
    DATABASE_LABEL: 'cloudflare-d1:payvault-db',
    ...TEST_AUTH_ENV
  } as unknown as Bindings;
}

describe('Date helpers', () => {
  it('computes day differences and offsets accurately', () => {
    expect(addDaysISO('2026-01-01', 10)).toBe('2026-01-11');
    expect(diffDaysISO('2026-01-10', '2026-01-01')).toBe(9);
  });
});

describe('PayVault v0.2.0 Catalog, Business QR, Decoupled Estimates & Tagged Payments API', () => {
  it('validates business profile and uploaded QR image safely', async () => {
    const db = createMemoryD1();
    const env = makeEnv(db);

    const svgRes = await app.request(
      '/api/settings/business',
      jsonReq('PUT', {
        businessName: 'Shah Advisory',
        payeeName: 'Vrajesh Shah',
        upiId: 'vrajesh@okaxis',
        qrImageDataUrl: 'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4='
      }),
      env
    );
    expect(svgRes.status).toBe(400);

    const badUpi = await app.request('/api/settings/business', jsonReq('PUT', { upiId: 'not-a-upi-id' }), env);
    expect(badUpi.status).toBe(400);

    const validQr = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
    const saveRes = await app.request(
      '/api/settings/business',
      jsonReq('PUT', { businessName: 'Shah Advisory', payeeName: 'Vrajesh Shah', upiId: 'vrajesh@okaxis', qrImageDataUrl: validQr }),
      env
    );
    expect(saveRes.status).toBe(200);
    expect(((await saveRes.json()) as BusinessProfile).qrImageDataUrl).toBe(validQr);

    const getRes = await app.request('/api/settings/business', {}, env);
    expect(getRes.status).toBe(200);
    expect(((await getRes.json()) as BusinessProfile).businessName).toBe('Shah Advisory');
  });

  it('supports catalog toggle, package estimates, decoupled tagged payments, cross-client guards, races, and deprecated /api/agreements', async () => {
    const db = createMemoryD1();
    const env = makeEnv(db);
    const today = todayISODate();
    const pastDue = addDaysISO(today, -5);
    const soonDue = addDaysISO(today, 3);

    // Legacy agreements route is deprecated (UI removed) and emits Deprecation header for N-1 safety.
    const depAgreements = await app.request('/api/agreements', {}, env);
    expect(depAgreements.status).toBe(200);
    expect(depAgreements.headers.get('Deprecation')).toBe('true');

    // Create reusable catalog services without billingType or description.
    const svc1Res = await app.request(
      '/api/catalog',
      jsonReq('POST', { name: 'GST Filing', defaultAmountPaise: 150000 }),
      env
    );
    expect(svc1Res.status).toBe(201);
    const svc1 = (await svc1Res.json()) as CatalogService;

    expect((await app.request('/api/catalog', jsonReq('POST', { name: 'gst filing' }), env)).status).toBe(409);
    expect((await app.request('/api/catalog', jsonReq('POST', { name: 'Bad', billingType: 'monthly' }), env)).status).toBe(400);
    expect((await app.request('/api/catalog', jsonReq('POST', { name: 'Bad', description: 'Nope' }), env)).status).toBe(400);

    const svc2 = (await (
      await app.request('/api/catalog', jsonReq('POST', { name: 'ITR Filing', defaultAmountPaise: 0 }), env)
    ).json()) as CatalogService;
    expect((await app.request(`/api/catalog/${svc2.id}`, jsonReq('PUT', { name: 'ITR Filing', defaultAmountPaise: 200000 }), env)).status).toBe(200);
    expect((await app.request(`/api/catalog/${svc2.id}/status`, jsonReq('PATCH', { status: 'archived' }), env)).status).toBe(200);
    expect((await app.request(`/api/catalog/${svc2.id}/status`, jsonReq('PATCH', { status: 'active' }), env)).status).toBe(200);

    // Prospect estimates NEVER create or touch the clients table, and normalize Indian phones!
    const estRes = await app.request(
      '/api/estimates',
      jsonReq('POST', {
        clientName: 'Walk-in Prospect',
        clientPhone: '9988776655',
        title: 'Prospect Annual Package',
        billingTerm: '1_year',
        dueDate: pastDue,
        notes: 'All-inclusive annual package',
        items: [
          { catalogServiceId: svc1.id, serviceName: 'GST Filing', amountPaise: 60000 },
          { catalogServiceId: svc2.id, serviceName: 'ITR Filing', amountPaise: 40000 }
        ]
      }),
      env
    );
    expect(estRes.status).toBe(201);
    const prospectEst = (await estRes.json()) as Estimate;
    expect(prospectEst.clientId).toBeNull();
    expect(prospectEst.clientName).toBe('Walk-in Prospect');
    expect(prospectEst.clientPhone).toBe('+91 9988776655');
    expect(prospectEst.billingTerm).toBe('1_year');
    expect(prospectEst.totalPaise).toBe(100000);
    expect(prospectEst.status).toBe('draft');

    // Confirm clients table is completely untouched (still 0 rows!).
    const clientCountAfterProspect = db.raw.prepare('SELECT COUNT(*) AS cnt FROM clients').get() as { cnt: number };
    expect(Number(clientCountAfterProspect.cnt)).toBe(0);

    // Confirm raw DB row persists client_id = NULL with prospect_name and prospect_phone.
    const rawProspect = db.raw
      .prepare('SELECT client_id, prospect_name, prospect_phone FROM estimates WHERE id = ?')
      .get(prospectEst.id) as { client_id: string | null; prospect_name: string; prospect_phone: string };
    expect(rawProspect).toEqual({
      client_id: null,
      prospect_name: 'Walk-in Prospect',
      prospect_phone: '+91 9988776655'
    });

    // Strict schema rejects clientId and blank clientName on POST /api/estimates.
    expect(
      (
        await app.request(
          '/api/estimates',
          jsonReq('POST', {
            clientId: 'forced-client',
            clientName: 'Should Fail',
            title: 'Pkg',
            billingTerm: '1_year',
            items: [{ serviceName: 'GST', amountPaise: 1000 }]
          }),
          env
        )
      ).status
    ).toBe(400);
    expect(
      (
        await app.request(
          '/api/estimates',
          jsonReq('POST', {
            clientName: '   ',
            title: 'Pkg',
            billingTerm: '1_year',
            items: [{ serviceName: 'GST', amountPaise: 1000 }]
          }),
          env
        )
      ).status
    ).toBe(400);

    // Edit & search prospect estimate without creating clients.
    const updProspectRes = await app.request(
      `/api/estimates/${prospectEst.id}`,
      jsonReq('PUT', {
        clientName: 'Walk-in Prospect Updated',
        clientPhone: '',
        title: 'Prospect Annual Package',
        billingTerm: '1_year',
        dueDate: pastDue,
        notes: 'Updated note',
        items: [
          { catalogServiceId: svc1.id, serviceName: 'GST Filing', amountPaise: 60000 },
          { catalogServiceId: svc2.id, serviceName: 'ITR Filing', amountPaise: 40000 }
        ]
      }),
      env
    );
    expect(updProspectRes.status).toBe(200);
    const updProspect = (await updProspectRes.json()) as Estimate;
    expect(updProspect.clientId).toBeNull();
    expect(updProspect.clientName).toBe('Walk-in Prospect Updated');
    expect(updProspect.clientPhone).toBe('');
    expect(Number((db.raw.prepare('SELECT COUNT(*) AS cnt FROM clients').get() as { cnt: number }).cnt)).toBe(0);

    // Concurrent prospect estimates must not cross-bleed.
    const [pEstA, pEstB] = await Promise.all([
      app.request('/api/estimates', jsonReq('POST', { clientName: 'Prospect Alpha', clientPhone: '111', title: 'Alpha Pkg', billingTerm: '6_months', items: [{ serviceName: 'GST', amountPaise: 1000 }] }), env).then((r) => r.json() as Promise<Estimate>),
      app.request('/api/estimates', jsonReq('POST', { clientName: 'Prospect Beta', clientPhone: '222', title: 'Beta Pkg', billingTerm: '3_months', items: [{ serviceName: 'ITR', amountPaise: 2000 }] }), env).then((r) => r.json() as Promise<Estimate>)
    ]);
    expect(pEstA.clientName).toBe('Prospect Alpha');
    expect(pEstB.clientName).toBe('Prospect Beta');
    expect(Number((db.raw.prepare('SELECT COUNT(*) AS cnt FROM clients').get() as { cnt: number }).cnt)).toBe(0);

    // Concurrent PUT /api/estimates/:id must isolate distinct prospect edits without cross-bleeding.
    await Promise.all([
      app.request(
        `/api/estimates/${pEstA.id}`,
        jsonReq('PUT', { clientName: 'Prospect Alpha Edited', clientPhone: '111-EDIT', title: 'Alpha Pkg v2', billingTerm: '6_months', items: [{ serviceName: 'GST', amountPaise: 1500 }] }),
        env
      ),
      app.request(
        `/api/estimates/${pEstB.id}`,
        jsonReq('PUT', { clientName: 'Prospect Beta Edited', clientPhone: '222-EDIT', title: 'Beta Pkg v2', billingTerm: '3_months', items: [{ serviceName: 'ITR', amountPaise: 2500 }] }),
        env
      )
    ]);
    const [reloadedA, reloadedB] = await Promise.all([
      app.request(`/api/estimates/${pEstA.id}`, {}, env).then((r) => r.json() as Promise<Estimate>),
      app.request(`/api/estimates/${pEstB.id}`, {}, env).then((r) => r.json() as Promise<Estimate>)
    ]);
    expect(reloadedA).toMatchObject({ clientId: null, clientName: 'Prospect Alpha Edited', clientPhone: '111-EDIT', title: 'Alpha Pkg v2', totalPaise: 1500 });
    expect(reloadedB).toMatchObject({ clientId: null, clientName: 'Prospect Beta Edited', clientPhone: '222-EDIT', title: 'Beta Pkg v2', totalPaise: 2500 });
    expect(Number((db.raw.prepare('SELECT COUNT(*) AS cnt FROM clients').get() as { cnt: number }).cnt)).toBe(0);

    // Search estimates by prospect name.
    const searchEst = (await (await app.request('/api/estimates?search=Alpha', {}, env)).json()) as EstimatePage;
    expect(searchEst.total).toBe(1);
    expect(searchEst.items[0]?.id).toBe(pEstA.id);

    // Now create real clients with required phone (no legacy fields).
    const c1 = (await (await app.request('/api/clients', jsonReq('POST', { name: 'Acme Studio', phone: '+91 9876543210' }), env)).json()) as Client;
    const c2 = (await (await app.request('/api/clients', jsonReq('POST', { name: 'Beacon Co', phone: '+91 9876500000' }), env)).json()) as Client;

    // Prospect estimate (clientId NULL) cannot be linked to a payment obligation.
    expect(
      (
        await app.request(
          '/api/payments/obligations',
          jsonReq('POST', {
            clientId: c1.id,
            estimateId: prospectEst.id,
            title: 'Prospect link blocked',
            amountPaise: 5000,
            dueDate: soonDue,
            items: [{ serviceName: 'GST Filing', amountPaise: 5000 }]
          }),
          env
        )
      ).status
    ).toBe(409);

    // Seed a legacy pre-v0.4.0 linked estimate directly via SQL to verify LEFT JOIN N-1 compatibility.
    const legacyEstId = 'legacy-est-1';
    db.raw
      .prepare(
        "INSERT INTO estimates (id, estimate_number, client_id, prospect_name, prospect_phone, title, billing_term, custom_days, status, total_paise, due_date, notes, approved_at, created_at, updated_at) VALUES (?, 'EST-2026-LEGACY', ?, '', '', 'Annual Compliance Package', '1_year', NULL, 'draft', 100000, ?, 'All-inclusive annual package', '', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')"
      )
      .run(legacyEstId, c1.id, pastDue);
    db.raw
      .prepare(
        "INSERT INTO estimate_items (id, estimate_id, catalog_service_id, service_name, amount_paise, sort_order) VALUES ('leg-i1', ?, ?, 'GST Filing', 60000, 0), ('leg-i2', ?, ?, 'ITR Filing', 40000, 1)"
      )
      .run(legacyEstId, svc1.id, legacyEstId, svc2.id);

    const est = (await (await app.request(`/api/estimates/${legacyEstId}`, {}, env)).json()) as Estimate;
    expect(est.clientId).toBe(c1.id);
    expect(est.clientName).toBe('Acme Studio');
    expect(est.clientPhone).toBe('+91 9876543210');
    expect(est.billingTerm).toBe('1_year');
    expect(est.totalPaise).toBe(100000);
    expect(est.status).toBe('draft');

    // Convert endpoint removed.
    expect((await app.request(`/api/estimates/${est.id}/convert`, jsonReq('POST', {}), env)).status).toBe(404);

    // Approve legacy estimate.
    const approveRes = await app.request(`/api/estimates/${est.id}/status`, jsonReq('PATCH', { status: 'approved' }), env);
    expect(approveRes.status).toBe(200);
    expect(((await approveRes.json()) as Estimate).approvedAt).toBeTruthy();

    const estList = (await (await app.request(`/api/estimates?clientId=${c1.id}&status=approved`, {}, env)).json()) as EstimatePage;
    expect(estList.total).toBe(1);

    // Reject cross-client estimate reference on payment creation.
    expect(
      (
        await app.request(
          '/api/payments/obligations',
          jsonReq('POST', {
            clientId: c2.id,
            estimateId: est.id,
            title: 'Wrong client',
            amountPaise: 5000,
            dueDate: soonDue,
            items: [{ serviceName: 'GST Filing', amountPaise: 5000 }]
          }),
          env
        )
      ).status
    ).toBe(409);

    // Reject control characters in periodTags (both embedded and leading/trailing whitespace-like).
    expect(
      (
        await app.request(
          '/api/payments/obligations',
          jsonReq('POST', {
            clientId: c1.id,
            title: 'Bad tag',
            amountPaise: 5000,
            dueDate: soonDue,
            periodTags: ['Jan\x002027'],
            items: [{ serviceName: 'GST Filing', amountPaise: 5000 }]
          }),
          env
        )
      ).status
    ).toBe(400);
    expect(
      (
        await app.request(
          '/api/payments/obligations',
          jsonReq('POST', {
            clientId: c1.id,
            title: 'Trailing newline tag',
            amountPaise: 5000,
            dueDate: soonDue,
            periodTags: ['Jan 2027\n'],
            items: [{ serviceName: 'GST Filing', amountPaise: 5000 }]
          }),
          env
        )
      ).status
    ).toBe(400);
    // Reject trailing control characters in catalog name and estimate title before trimming.
    expect((await app.request('/api/catalog', jsonReq('POST', { name: 'Audit\t' }), env)).status).toBe(400);
    expect((await app.request('/api/estimates', jsonReq('POST', { clientName: 'Pkg Client', title: 'Pkg\n', billingTerm: '1_year', items: [{ serviceName: 'GST', amountPaise: 1000 }] }), env)).status).toBe(400);

    // Create decoupled payment linked to estimate with multi-month tags and direct service items!
    const ob1Res = await app.request(
      '/api/payments/obligations',
      jsonReq('POST', {
        clientId: c1.id,
        estimateId: est.id,
        title: 'Q1 Compliance Installment',
        dueDate: pastDue,
        periodTags: ['Jan 2027', 'Feb 2027', 'Mar 2027', 'jan 2027'], // duplicate case-insensitive deduped
        items: [
          { catalogServiceId: svc1.id, serviceName: 'GST Filing', amountPaise: 60000 },
          { catalogServiceId: svc2.id, serviceName: 'ITR Filing', amountPaise: 40000 }
        ]
      }),
      env
    );
    expect(ob1Res.status).toBe(201);
    const ob1 = (await ob1Res.json()) as Obligation;
    expect(ob1.amountPaise).toBe(100000);
    expect(ob1.estimateId).toBe(est.id);
    expect(ob1.estimateNumber).toBe(est.estimateNumber);
    expect(ob1.periodTags).toEqual(['Jan 2027', 'Feb 2027', 'Mar 2027']);
    expect(ob1.breakdown).toEqual([
      { serviceName: 'GST Filing', amountPaise: 60000 },
      { serviceName: 'ITR Filing', amountPaise: 40000 }
    ]);

    // Multiple payments can independently reference the SAME estimate!
    const obExtraRes = await app.request(
      '/api/payments/obligations',
      jsonReq('POST', {
        clientId: c1.id,
        estimateId: est.id,
        title: 'Q2 Compliance Installment',
        amountPaise: 50000,
        dueDate: addDaysISO(today, 30),
        periodTags: ['Apr 2027', 'May 2027', 'Jun 2027'],
        items: [{ catalogServiceId: svc1.id, serviceName: 'GST Filing', amountPaise: 50000 }]
      }),
      env
    );
    expect(obExtraRes.status).toBe(201);

    // Disallow clearing/reassigning client_id on a legacy estimate linked to existing payments (SEC-001).
    const reassignRes = await app.request(`/api/estimates/${est.id}`, jsonReq('PUT', {
      clientName: 'Attempted hijack',
      clientPhone: '',
      title: 'Attempted hijack',
      billingTerm: '1_year',
      dueDate: pastDue,
      notes: '',
      items: [{ catalogServiceId: svc1.id, serviceName: 'GST Filing', amountPaise: 60000 }]
    }), env);
    expect(reassignRes.status).toBe(409);
    const untouchedOb = await app.request(`/api/payments/obligations?clientId=${c1.id}`, {}, env);
    expect(((await untouchedOb.json()) as ObligationPage).items[0].breakdown.length).toBe(2);

    // Manual due-soon obligation for client 2.
    const ob2 = (await (
      await app.request(
        '/api/payments/obligations',
        jsonReq('POST', {
          clientId: c2.id,
          title: 'DNS Setup',
          amountPaise: 50000,
          dueDate: soonDue,
          items: [{ serviceName: 'DNS Setup', amountPaise: 50000 }]
        }),
        env
      )
    ).json()) as Obligation;

    // trg_obligations_estimate_client_update_guard rejects linking a NULL-client prospect estimate via UPDATE.
    expect(() => {
      db.raw.prepare('UPDATE payment_obligations SET estimate_id = ? WHERE id = ?').run(prospectEst.id, ob2.id);
    }).toThrow(/estimate does not belong to client/);
    const ob2AfterGuard = db.raw.prepare('SELECT estimate_id FROM payment_obligations WHERE id = ?').get(ob2.id) as { estimate_id: string | null };
    expect(ob2AfterGuard.estimate_id).toBeNull();

    // Composed clientId + filter query.
    expect(((await (await app.request(`/api/payments/obligations?clientId=${c2.id}&filter=overdue`, {}, env)).json()) as ObligationPage).total).toBe(0);
    expect(((await (await app.request(`/api/payments/obligations?clientId=${c2.id}&filter=due_soon`, {}, env)).json()) as ObligationPage).total).toBe(1);

    // Partial payment + concurrent race checks.
    const pay1 = (await (await app.request('/api/payments/transactions', jsonReq('POST', { clientId: c1.id, amountPaise: 40000, method: 'upi', paidOn: today, reference: 'UPI-123', allocations: [{ obligationId: ob1.id, amountPaise: 40000 }] }), env)).json()) as Transaction;

    expect((await app.request('/api/payments/transactions', jsonReq('POST', { clientId: c1.id, amountPaise: 70000, method: 'upi', paidOn: today, allocations: [{ obligationId: ob1.id, amountPaise: 70000 }] }), env)).status).toBe(409);
    expect((await app.request('/api/payments/transactions', jsonReq('POST', { clientId: c1.id, amountPaise: 20000, method: 'cash', paidOn: today, allocations: [{ obligationId: ob1.id, amountPaise: 10000 }, { obligationId: ob1.id, amountPaise: 10000 }] }), env)).status).toBe(409);
    expect((await app.request('/api/payments/transactions', jsonReq('POST', { clientId: c1.id, amountPaise: 1000, method: 'cash', paidOn: today, allocations: [{ obligationId: ob1.id, amountPaise: 2000 }] }), env)).status).toBe(409);
    expect((await app.request('/api/payments/transactions', jsonReq('POST', { clientId: c2.id, amountPaise: 10000, method: 'cash', paidOn: today, allocations: [{ obligationId: ob1.id, amountPaise: 10000 }] }), env)).status).toBe(409);

    const [raceA, raceB] = await Promise.all([
      app.request('/api/payments/transactions', jsonReq('POST', { clientId: c1.id, amountPaise: 60000, method: 'bank_transfer', paidOn: today, allocations: [{ obligationId: ob1.id, amountPaise: 60000 }] }), env),
      app.request('/api/payments/transactions', jsonReq('POST', { clientId: c1.id, amountPaise: 60000, method: 'bank_transfer', paidOn: today, allocations: [{ obligationId: ob1.id, amountPaise: 60000 }] }), env)
    ]);
    expect([raceA.status, raceB.status].sort()).toEqual([201, 409]);

    expect((await app.request(`/api/payments/obligations/${ob1.id}/extend`, jsonReq('POST', { newDueDate: addDaysISO(today, 30) }), env)).status).toBe(409);

    const [voidA, voidB] = await Promise.all([
      app.request(`/api/payments/transactions/${pay1.id}/void`, jsonReq('POST', { reason: 'Entered twice' }), env),
      app.request(`/api/payments/transactions/${pay1.id}/void`, jsonReq('POST', { reason: 'Duplicate race' }), env)
    ]);
    expect([voidA.status, voidB.status].sort()).toEqual([200, 409]);

    const partialPage = (await (await app.request('/api/payments/obligations?filter=partial', {}, env)).json()) as ObligationPage;
    expect(partialPage.total).toBe(1);
    expect(partialPage.items[0].outstandingPaise).toBe(40000);

    expect((await app.request(`/api/payments/obligations/${ob2.id}/extend`, jsonReq('POST', { newDueDate: soonDue }), env)).status).toBe(409);
    const newDue = addDaysISO(soonDue, 10);
    const extBody = (await (await app.request(`/api/payments/obligations/${ob2.id}/extend`, jsonReq('POST', { newDueDate: newDue, reason: 'Delayed' }), env)).json()) as { obligation: Obligation; extension: Extension };
    expect(extBody.obligation.originalDueDate).toBe(soonDue);
    expect(extBody.extension.newDueDate).toBe(newDue);
    expect(extBody.obligation.breakdown).toEqual([{ serviceName: 'DNS Setup', amountPaise: 50000 }]);

    const summary = (await (await app.request('/api/overview', {}, env)).json()) as OverviewSummary;
    expect(summary.overdueCount).toBe(1);
    expect(summary.overduePaise).toBe(40000);
    expect(summary.recentReceivedPaise).toBe(60000);
    expect(summary.pendingEstimatesCount).toBe(4);

    // 12-allocation query budget check.
    const ids: string[] = [];
    for (let i = 0; i < 12; i++) {
      const ob = (await (
        await app.request(
          '/api/payments/obligations',
          jsonReq('POST', {
            clientId: c2.id,
            title: `Item ${i}`,
            amountPaise: 1000,
            dueDate: addDaysISO(today, 20),
            items: [{ serviceName: `Service ${i}`, amountPaise: 1000 }]
          }),
          env
        )
      ).json()) as Obligation;
      ids.push(ob.id);
    }
    db.resetQueryCount();
    const bulkPayRes = await app.request(
      '/api/payments/transactions',
      jsonReq('POST', { clientId: c2.id, amountPaise: 12000, method: 'upi', paidOn: today, allocations: ids.map((obligationId) => ({ obligationId, amountPaise: 1000 })) }),
      env
    );
    expect(bulkPayRes.status).toBe(201);
    // 1 auth session lookup + bulk payment queries <= 4.
    expect(db.queryCount).toBeLessThanOrEqual(4);

    expect(((await (await app.request('/api/payments/transactions', {}, env)).json()) as TransactionPage).total).toBe(3);

    const tooLongId = '0'.repeat(129);
    for (const path of ['/api/estimates', '/api/payments/obligations', '/api/payments/transactions']) {
      expect((await app.request(`${path}?clientId=${tooLongId}`, {}, env)).status).toBe(400);
    }
  });

  it('upgrades a populated 0001-0006 database cleanly through migration 0007 preserving legacy linked estimates and guards', async () => {
    const raw = new DatabaseSync(':memory:');
    raw.exec('PRAGMA foreign_keys = ON;');
    raw.exec(`
      CREATE TABLE IF NOT EXISTS d1_migrations (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT UNIQUE,
        applied_at TEXT DEFAULT CURRENT_TIMESTAMP
      );
    `);
    for (const file of [
      '0001_initial_schema.sql',
      '0002_clients_and_services.sql',
      '0003_payments_mvp.sql',
      '0004_ledger_integrity_triggers.sql',
      '0005_catalog_and_estimates.sql',
      '0006_client_blocking.sql'
    ]) {
      raw.exec(loadMigration(file));
      raw.prepare('INSERT INTO d1_migrations (name) VALUES (?)').run(file);
    }

    // Seed pre-v0.4.0 client (with legacy contact_name/email/notes) and legacy linked estimate + item.
    raw
      .prepare(
        "INSERT INTO clients (id, name, contact_name, phone, email, notes, status, is_blocked, blocked_at, block_reason, created_at, updated_at) VALUES ('leg-c1', 'Legacy Corp', 'Old Lead', '+91 9000000111', 'old@legacy.test', 'drop me', 'active', 0, '', '', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')"
      )
      .run();
    raw
      .prepare(
        "INSERT INTO estimates (id, estimate_number, client_id, title, billing_term, custom_days, status, total_paise, due_date, notes, approved_at, created_at, updated_at) VALUES ('leg-e1', 'EST-2026-PRE-0001', 'leg-c1', 'Pre-v040 Annual', '1_year', NULL, 'approved', 50000, '2027-01-01', 'Legacy note', '2026-01-02T00:00:00Z', '2026-01-01T00:00:00Z', '2026-01-02T00:00:00Z')"
      )
      .run();
    raw
      .prepare(
        "INSERT INTO estimate_items (id, estimate_id, catalog_service_id, service_name, amount_paise, sort_order) VALUES ('leg-ei1', 'leg-e1', NULL, 'Legacy GST', 50000, 0)"
      )
      .run();

    // Apply migration 0007 inside a transaction to match Cloudflare D1's implicit migration transaction.
    raw.exec('BEGIN;');
    try {
      raw.exec(loadMigration('0007_simplify_clients_and_prospect_estimates.sql'));
      raw.exec('COMMIT;');
    } catch (err) {
      raw.exec('ROLLBACK;');
      throw err;
    }

    const clientCols = (raw.prepare('PRAGMA table_info(clients)').all() as Array<{ name: string }>).map((c) => c.name);
    expect(clientCols).toContain('id');
    expect(clientCols).toContain('name');
    expect(clientCols).toContain('phone');
    expect(clientCols).not.toContain('contact_name');
    expect(clientCols).not.toContain('email');
    expect(clientCols).not.toContain('notes');

    expect(raw.prepare('PRAGMA foreign_key_check').all()).toEqual([]);

    const upgradedEst = raw
      .prepare('SELECT id, client_id, prospect_name, prospect_phone, total_paise FROM estimates WHERE id = ?')
      .get('leg-e1') as { id: string; client_id: string | null; prospect_name: string; prospect_phone: string; total_paise: number };
    expect(upgradedEst).toEqual({
      id: 'leg-e1',
      client_id: 'leg-c1',
      prospect_name: 'Legacy Corp',
      prospect_phone: '+91 9000000111',
      total_paise: 50000
    });

    const upgradedItems = raw.prepare('SELECT service_name, amount_paise FROM estimate_items WHERE estimate_id = ?').all('leg-e1');
    expect(upgradedItems).toEqual([{ service_name: 'Legacy GST', amount_paise: 50000 }]);

    const triggers = (raw.prepare("SELECT name FROM sqlite_master WHERE type = 'trigger'").all() as Array<{ name: string }>).map(
      (t) => t.name
    );
    expect(triggers).toContain('trg_obligations_estimate_client_insert_guard');
    expect(triggers).toContain('trg_obligations_estimate_client_update_guard');
    expect(triggers).toContain('trg_estimates_client_reassign_guard');

    // Verify API LEFT JOIN serves the upgraded legacy linked estimate.
    const upgradeDb = {
      prepare(sql: string) {
        const makeStmt = (s: string, bound: unknown[] = []): D1PreparedStatement => ({
          bind: (...values: unknown[]) => makeStmt(s, values),
          first: async <T = Record<string, unknown>>() => ((raw.prepare(s).get(...(bound as never[])) ?? null) as T | null),
          all: async <T = Record<string, unknown>>() => ({ results: raw.prepare(s).all(...(bound as never[])) as T[], success: true, meta: { duration: 0 } }) as D1Result<T>,
          run: async () => {
            const info = raw.prepare(s).run(...(bound as never[]));
            return { results: [], success: true, meta: { duration: 0, changes: Number(info.changes), last_row_id: Number(info.lastInsertRowid) } } as D1Result;
          }
        }) as unknown as D1PreparedStatement;
        return makeStmt(sql);
      }
    } as unknown as D1Database;

    // Apply migrations 0008 and 0009 and sign a stateless JWT session for the upgraded DB API check.
    raw.exec(loadMigration('0008_auth_and_catalog_cleanup.sql'));
    raw.exec(loadMigration('0009_drop_catalog_description.sql'));
    paymentCookies.set(upgradeDb, makeTestSessionCookie());

    const estRes = await app.request('/api/estimates/leg-e1', {}, makeEnv(upgradeDb));
    expect(estRes.status).toBe(200);
    const estJson = (await estRes.json()) as Estimate;
    expect(estJson).toMatchObject({
      id: 'leg-e1',
      clientId: 'leg-c1',
      clientName: 'Legacy Corp',
      clientPhone: '+91 9000000111',
      totalPaise: 50000
    });
    expect(estJson.items).toHaveLength(1);

    const badClientFilter = await app.request('/api/estimates?clientId=%0C', {}, makeEnv(upgradeDb));
    expect(badClientFilter.status).toBe(400);
  });

  it('enforces payment_obligation_items validation, direct-first breakdown with legacy fallback, and FK cascades', async () => {
    const db = createMemoryD1();
    const env = makeEnv(db);
    const today = todayISODate();

    const client = (await (
      await app.request('/api/clients', jsonReq('POST', { name: 'Breakdown Corp', phone: '+91 9876543211' }), env)
    ).json()) as Client;
    const svcA = (await (
      await app.request('/api/catalog', jsonReq('POST', { name: 'GST Filing', defaultAmountPaise: 0 }), env)
    ).json()) as CatalogService;
    const svcB = (await (
      await app.request('/api/catalog', jsonReq('POST', { name: 'Audit Support', defaultAmountPaise: 0 }), env)
    ).json()) as CatalogService;

    // Missing items or empty items -> 400
    expect(
      (await app.request('/api/payments/obligations', jsonReq('POST', { clientId: client.id, title: 'No items', dueDate: today }), env)).status
    ).toBe(400);
    expect(
      (await app.request('/api/payments/obligations', jsonReq('POST', { clientId: client.id, title: 'Empty items', dueDate: today, items: [] }), env)).status
    ).toBe(400);

    // Mismatched amountPaise -> 400 VALIDATION_ERROR
    const mismatchRes = await app.request(
      '/api/payments/obligations',
      jsonReq('POST', {
        clientId: client.id,
        title: 'Mismatch',
        amountPaise: 99999,
        dueDate: today,
        items: [{ catalogServiceId: svcA.id, serviceName: 'GST Filing', amountPaise: 50000 }]
      }),
      env
    );
    expect(mismatchRes.status).toBe(400);
    expect(((await mismatchRes.json()) as { error: { code: string } }).error.code).toBe('VALIDATION_ERROR');

    // Unknown catalogServiceId -> 404
    const missingSvcRes = await app.request(
      '/api/payments/obligations',
      jsonReq('POST', {
        clientId: client.id,
        title: 'Missing Catalog',
        dueDate: today,
        items: [{ catalogServiceId: 'does-not-exist', serviceName: 'Ghost', amountPaise: 10000 }]
      }),
      env
    );
    expect(missingSvcRes.status).toBe(404);

    // Seed legacy estimate + linked obligation with NO direct payment_obligation_items
    db.raw
      .prepare(
        "INSERT INTO estimates (id, estimate_number, client_id, prospect_name, prospect_phone, title, billing_term, custom_days, status, total_paise, due_date, notes, approved_at, created_at, updated_at) VALUES ('leg-est-fb', 'EST-2026-FB01', ?, '', '', 'Legacy Pkg', '1_year', NULL, 'approved', 80000, ?, '', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')"
      )
      .run(client.id, today);
    db.raw
      .prepare(
        "INSERT INTO estimate_items (id, estimate_id, catalog_service_id, service_name, amount_paise, sort_order) VALUES ('leg-fb-i1', 'leg-est-fb', ?, 'Legacy Service', 80000, 0)"
      )
      .run(svcA.id);
    db.raw
      .prepare(
        "INSERT INTO payment_obligations (id, client_id, service_id, agreement_id, estimate_id, title, amount_paise, original_due_date, due_date, status, notes, period_tags, created_at, updated_at) VALUES ('leg-ob-fb', ?, NULL, NULL, 'leg-est-fb', 'Legacy Payment', 80000, ?, ?, 'pending', '', '[]', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')"
      )
      .run(client.id, today, today);

    // Direct items created without amountPaise (derived server-side)
    const directRes = await app.request(
      '/api/payments/obligations',
      jsonReq('POST', {
        clientId: client.id,
        estimateId: 'leg-est-fb',
        title: 'Direct Override Payment',
        dueDate: today,
        items: [
          { catalogServiceId: svcA.id, serviceName: 'GST Filing', amountPaise: 30000 },
          { catalogServiceId: svcB.id, serviceName: 'Audit Support', amountPaise: 45000 }
        ]
      }),
      env
    );
    expect(directRes.status).toBe(201);
    const directOb = (await directRes.json()) as Obligation;
    expect(directOb.amountPaise).toBe(75000);
    expect(directOb.breakdown).toEqual([
      { serviceName: 'GST Filing', amountPaise: 30000 },
      { serviceName: 'Audit Support', amountPaise: 45000 }
    ]);

    // List returns direct items for directOb AND legacy fallback for leg-ob-fb!
    const page = (await (await app.request(`/api/payments/obligations?clientId=${client.id}`, {}, env)).json()) as ObligationPage;
    const foundDirect = page.items.find((o) => o.id === directOb.id);
    const foundLegacy = page.items.find((o) => o.id === 'leg-ob-fb');
    expect(foundDirect?.breakdown).toEqual([
      { serviceName: 'GST Filing', amountPaise: 30000 },
      { serviceName: 'Audit Support', amountPaise: 45000 }
    ]);
    expect(foundLegacy?.breakdown).toEqual([{ serviceName: 'Legacy Service', amountPaise: 80000 }]);

    // Extend returns populated breakdown for both direct and legacy obligations
    const nextDue = addDaysISO(today, 14);
    const extDirect = (await (await app.request(`/api/payments/obligations/${directOb.id}/extend`, jsonReq('POST', { newDueDate: nextDue }), env)).json()) as { obligation: Obligation };
    expect(extDirect.obligation.breakdown).toEqual([
      { serviceName: 'GST Filing', amountPaise: 30000 },
      { serviceName: 'Audit Support', amountPaise: 45000 }
    ]);

    // ON DELETE SET NULL on catalog service delete (remove estimate_items FK first)
    db.raw.prepare('DELETE FROM estimate_items WHERE catalog_service_id = ?').run(svcB.id);
    db.raw.prepare('DELETE FROM service_catalog WHERE id = ?').run(svcB.id);
    const remainingItem = db.raw
      .prepare('SELECT catalog_service_id, service_name FROM payment_obligation_items WHERE obligation_id = ? AND service_name = ?')
      .get(directOb.id, 'Audit Support') as { catalog_service_id: string | null; service_name: string };
    expect(remainingItem).toEqual({ catalog_service_id: null, service_name: 'Audit Support' });

    // ON DELETE CASCADE on obligation delete (remove extension FK first)
    db.raw.prepare('DELETE FROM extensions WHERE obligation_id = ?').run(directOb.id);
    db.raw.prepare('DELETE FROM payment_obligations WHERE id = ?').run(directOb.id);
    const cascaded = db.raw
      .prepare('SELECT COUNT(*) AS cnt FROM payment_obligation_items WHERE obligation_id = ?')
      .get(directOb.id) as { cnt: number };
    expect(Number(cascaded.cnt)).toBe(0);
  });
});
