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
import { app } from './index';
import { addDaysISO, diffDaysISO, todayISODate } from './lib/dates';

function loadMigration(name: string): string {
  return readFileSync(fileURLToPath(new URL(`../migrations/${name}`, import.meta.url)), 'utf8');
}

interface MockD1 extends D1Database {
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
    '0006_client_blocking.sql'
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

  return {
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
}

function makeEnv(db: D1Database): Bindings {
  return {
    DB: db,
    APP_ENV: 'test',
    APP_VERSION: '0.3.0',
    DATABASE_LABEL: 'cloudflare-d1:payvault-db'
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

    // Create reusable catalog services (recurring | one_time).
    const svc1Res = await app.request(
      '/api/catalog',
      jsonReq('POST', { name: 'GST Filing', description: 'GST compliance', defaultAmountPaise: 150000, billingType: 'recurring' }),
      env
    );
    expect(svc1Res.status).toBe(201);
    const svc1 = (await svc1Res.json()) as CatalogService;

    expect((await app.request('/api/catalog', jsonReq('POST', { name: 'gst filing', billingType: 'recurring' }), env)).status).toBe(409);
    expect((await app.request('/api/catalog', jsonReq('POST', { name: 'Bad', billingType: 'monthly' }), env)).status).toBe(400);

    const svc2 = (await (
      await app.request('/api/catalog', jsonReq('POST', { name: 'ITR Filing', defaultAmountPaise: 0, billingType: 'one_time' }), env)
    ).json()) as CatalogService;
    expect((await app.request(`/api/catalog/${svc2.id}`, jsonReq('PUT', { name: 'ITR Filing', description: 'Annual return', defaultAmountPaise: 200000, billingType: 'one_time' }), env)).status).toBe(200);
    expect((await app.request(`/api/catalog/${svc2.id}/status`, jsonReq('PATCH', { status: 'archived' }), env)).status).toBe(200);
    expect((await app.request(`/api/catalog/${svc2.id}/status`, jsonReq('PATCH', { status: 'active' }), env)).status).toBe(200);

    const c1 = (await (await app.request('/api/clients', jsonReq('POST', { name: 'Acme Studio', contactName: 'Ada', email: 'ada@acme.in', phone: '+91 9876543210', notes: '' }), env)).json()) as Client;
    const c2 = (await (await app.request('/api/clients', jsonReq('POST', { name: 'Beacon Co', contactName: '', email: '', phone: '', notes: '' }), env)).json()) as Client;

    // Create smart package estimate (1_year term at estimate level).
    const estRes = await app.request(
      '/api/estimates',
      jsonReq('POST', {
        clientId: c1.id,
        title: 'Annual Compliance Package',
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
    const est = (await estRes.json()) as Estimate;
    expect(est.billingTerm).toBe('1_year');
    expect(est.totalPaise).toBe(100000);
    expect(est.status).toBe('draft');

    // Convert endpoint removed.
    expect((await app.request(`/api/estimates/${est.id}/convert`, jsonReq('POST', {}), env)).status).toBe(404);

    // Edit & approve estimate.
    expect((await app.request(`/api/estimates/${est.id}`, jsonReq('PUT', {
      clientId: c1.id,
      title: 'Annual Compliance Package',
      billingTerm: '1_year',
      dueDate: pastDue,
      notes: 'Updated note',
      items: [
        { catalogServiceId: svc1.id, serviceName: 'GST Filing', amountPaise: 60000 },
        { catalogServiceId: svc2.id, serviceName: 'ITR Filing', amountPaise: 40000 }
      ]
    }), env)).status).toBe(200);

    const approveRes = await app.request(`/api/estimates/${est.id}/status`, jsonReq('PATCH', { status: 'approved' }), env);
    expect(approveRes.status).toBe(200);
    expect(((await approveRes.json()) as Estimate).approvedAt).toBeTruthy();

    const estList = (await (await app.request(`/api/estimates?clientId=${c1.id}&status=approved`, {}, env)).json()) as EstimatePage;
    expect(estList.total).toBe(1);

    // Reject cross-client estimate reference on payment creation.
    expect((await app.request('/api/payments/obligations', jsonReq('POST', { clientId: c2.id, estimateId: est.id, title: 'Wrong client', amountPaise: 5000, dueDate: soonDue }), env)).status).toBe(409);

    // Reject control characters in periodTags (both embedded and leading/trailing whitespace-like).
    expect((await app.request('/api/payments/obligations', jsonReq('POST', { clientId: c1.id, title: 'Bad tag', amountPaise: 5000, dueDate: soonDue, periodTags: ['Jan\x002027'] }), env)).status).toBe(400);
    expect((await app.request('/api/payments/obligations', jsonReq('POST', { clientId: c1.id, title: 'Trailing newline tag', amountPaise: 5000, dueDate: soonDue, periodTags: ['Jan 2027\n'] }), env)).status).toBe(400);
    // Reject trailing control characters in catalog name and estimate title before trimming.
    expect((await app.request('/api/catalog', jsonReq('POST', { name: 'Audit\t', billingType: 'recurring' }), env)).status).toBe(400);
    expect((await app.request('/api/estimates', jsonReq('POST', { clientId: c1.id, title: 'Pkg\n', billingTerm: '1_year', items: [{ serviceName: 'GST', amountPaise: 1000 }] }), env)).status).toBe(400);

    // Create decoupled payment linked to estimate with multi-month tags!
    const ob1Res = await app.request(
      '/api/payments/obligations',
      jsonReq('POST', {
        clientId: c1.id,
        estimateId: est.id,
        title: 'Q1 Compliance Installment',
        amountPaise: 100000,
        dueDate: pastDue,
        periodTags: ['Jan 2027', 'Feb 2027', 'Mar 2027', 'jan 2027'] // duplicate case-insensitive deduped
      }),
      env
    );
    expect(ob1Res.status).toBe(201);
    const ob1 = (await ob1Res.json()) as Obligation;
    expect(ob1.estimateId).toBe(est.id);
    expect(ob1.estimateNumber).toBe(est.estimateNumber);
    expect(ob1.periodTags).toEqual(['Jan 2027', 'Feb 2027', 'Mar 2027']);
    expect(ob1.breakdown.length).toBe(2);

    // Multiple payments can independently reference the SAME estimate!
    const obExtraRes = await app.request(
      '/api/payments/obligations',
      jsonReq('POST', {
        clientId: c1.id,
        estimateId: est.id,
        title: 'Q2 Compliance Installment',
        amountPaise: 50000,
        dueDate: addDaysISO(today, 30),
        periodTags: ['Apr 2027', 'May 2027', 'Jun 2027']
      }),
      env
    );
    expect(obExtraRes.status).toBe(201);

    // Disallow reassigning estimate to another client once linked to existing payments (SEC-001).
    const reassignRes = await app.request(`/api/estimates/${est.id}`, jsonReq('PUT', {
      clientId: c2.id,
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
    const ob2 = (await (await app.request('/api/payments/obligations', jsonReq('POST', { clientId: c2.id, title: 'DNS Setup', amountPaise: 50000, dueDate: soonDue }), env)).json()) as Obligation;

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

    const summary = (await (await app.request('/api/overview', {}, env)).json()) as OverviewSummary;
    expect(summary.overdueCount).toBe(1);
    expect(summary.overduePaise).toBe(40000);
    expect(summary.recentReceivedPaise).toBe(60000);
    expect(summary.pendingEstimatesCount).toBe(1);

    // 12-allocation query budget check.
    const ids: string[] = [];
    for (let i = 0; i < 12; i++) {
      const ob = (await (await app.request('/api/payments/obligations', jsonReq('POST', { clientId: c2.id, title: `Item ${i}`, amountPaise: 1000, dueDate: addDaysISO(today, 20) }), env)).json()) as Obligation;
      ids.push(ob.id);
    }
    db.resetQueryCount();
    const bulkPayRes = await app.request(
      '/api/payments/transactions',
      jsonReq('POST', { clientId: c2.id, amountPaise: 12000, method: 'upi', paidOn: today, allocations: ids.map((obligationId) => ({ obligationId, amountPaise: 1000 })) }),
      env
    );
    expect(bulkPayRes.status).toBe(201);
    expect(db.queryCount).toBeLessThanOrEqual(3);

    expect(((await (await app.request('/api/payments/transactions', {}, env)).json()) as TransactionPage).total).toBe(3);

    const tooLongId = '0'.repeat(129);
    for (const path of ['/api/estimates', '/api/payments/obligations', '/api/payments/transactions']) {
      expect((await app.request(`${path}?clientId=${tooLongId}`, {}, env)).status).toBe(400);
    }
  });
});
