import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type {
  Agreement,
  Client,
  Extension,
  Obligation,
  ObligationPage,
  OverviewSummary,
  Transaction,
  TransactionPage
} from '../shared/types';
import type { Bindings } from './env';
import { app } from './index';
import { addDaysISO, computeScheduleDates, diffDaysISO, todayISODate } from './lib/recurrence';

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
    '0004_ledger_integrity_triggers.sql'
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
      meta: {
        duration: 0,
        changes: Number(info.changes),
        last_row_id: Number(info.lastInsertRowid)
      }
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
    APP_VERSION: '0.1.0',
    DATABASE_LABEL: 'cloudflare-d1:payvault-db'
  } as unknown as Bindings;
}

describe('Recurrence calculations', () => {
  it('handles month-end anchoring, leap years, custom intervals, and end dates', () => {
    expect(
      computeScheduleDates({ startDate: '2026-01-31', billingInterval: 'monthly', count: 4 })
    ).toEqual(['2026-01-31', '2026-02-28', '2026-03-31', '2026-04-30']);

    expect(
      computeScheduleDates({ startDate: '2024-02-29', billingInterval: 'yearly', count: 2 })
    ).toEqual(['2024-02-29', '2025-02-28']);

    expect(
      computeScheduleDates({ startDate: '2026-01-01', billingInterval: 'quarterly', count: 3, endDate: '2026-05-01' })
    ).toEqual(['2026-01-01', '2026-04-01']);

    expect(
      computeScheduleDates({ startDate: '2026-01-01', billingInterval: 'every_4_months', count: 2 })
    ).toEqual(['2026-01-01', '2026-05-01']);

    expect(
      computeScheduleDates({ startDate: '2026-01-01', billingInterval: 'weekly', count: 3 })
    ).toEqual(['2026-01-01', '2026-01-08', '2026-01-15']);

    expect(
      computeScheduleDates({ startDate: '2026-01-01', billingInterval: 'custom', intervalDays: 10, count: 3 })
    ).toEqual(['2026-01-01', '2026-01-11', '2026-01-21']);

    expect(
      computeScheduleDates({ startDate: '2026-01-15', billingInterval: 'one_time', count: 5 })
    ).toEqual(['2026-01-15']);

    expect(diffDaysISO('2026-01-10', '2026-01-01')).toBe(9);
  });

  it('rejects invalid calendar dates and missing custom interval days', () => {
    expect(() => computeScheduleDates({ startDate: '2025-02-29', billingInterval: 'monthly' })).toThrow();
    expect(() => computeScheduleDates({ startDate: '2026-03-01', endDate: '2026-02-01', billingInterval: 'monthly' })).toThrow();
    expect(() => computeScheduleDates({ startDate: '2026-01-01', billingInterval: 'custom', count: 2 })).toThrow();
    expect(() => computeScheduleDates({ startDate: '0001-01-01', billingInterval: 'monthly', count: 2 })).toThrow();
    expect(() => computeScheduleDates({ startDate: '9999-12-31', billingInterval: 'monthly', count: 2 })).toThrow();
  });
});

describe('PayVault MVP Payments API', () => {
  it('supports agreements, obligations, partial payments, voids, extensions, and overview totals', async () => {
    const db = createMemoryD1();
    const env = makeEnv(db);
    const today = todayISODate();
    const pastDue = addDaysISO(today, -5);
    const soonDue = addDaysISO(today, 3);

    const c1 = (await (
      await app.request(
        '/api/clients',
        jsonReq('POST', { name: 'Acme Studio', contactName: 'Ada', email: 'ada@acme.in', phone: '', notes: '' }),
        env
      )
    ).json()) as Client;

    const c2 = (await (
      await app.request(
        '/api/clients',
        jsonReq('POST', { name: 'Beacon Co', contactName: '', email: '', phone: '', notes: '' }),
        env
      )
    ).json()) as Client;

    // Create recurring agreement generating 2 obligations.
    const agRes = await app.request(
      '/api/agreements',
      jsonReq('POST', {
        clientId: c1.id,
        title: 'Monthly Retainer',
        amountPaise: 100000, // ₹1,000.00
        billingInterval: 'monthly',
        startDate: pastDue,
        generateCount: 2
      }),
      env
    );
    expect(agRes.status).toBe(201);
    const agBody = (await agRes.json()) as { agreement: Agreement; generatedObligations: number };
    expect(agBody.generatedObligations).toBe(2);

    // generateCount: 0 must still enforce endDate and custom intervalDays rules.
    const badEndZero = await app.request(
      '/api/agreements',
      jsonReq('POST', {
        clientId: c1.id,
        title: 'Zero Bad Date',
        amountPaise: 1000,
        billingInterval: 'monthly',
        startDate: today,
        endDate: 'not-a-date',
        generateCount: 0
      }),
      env
    );
    expect(badEndZero.status).toBe(400);

    const reversedZero = await app.request(
      '/api/agreements',
      jsonReq('POST', {
        clientId: c1.id,
        title: 'Zero Reversed Date',
        amountPaise: 1000,
        billingInterval: 'monthly',
        startDate: today,
        endDate: pastDue,
        generateCount: 0
      }),
      env
    );
    expect(reversedZero.status).toBe(409);

    const missingCustomZero = await app.request(
      '/api/agreements',
      jsonReq('POST', {
        clientId: c1.id,
        title: 'Zero Custom Missing Days',
        amountPaise: 1000,
        billingInterval: 'custom',
        intervalDays: null,
        startDate: today,
        generateCount: 0
      }),
      env
    );
    expect(missingCustomZero.status).toBe(400);

    // Manual due-soon obligation for client 2.
    const ob2Res = await app.request(
      '/api/payments/obligations',
      jsonReq('POST', {
        clientId: c2.id,
        title: 'DNS Setup',
        amountPaise: 50000,
        dueDate: soonDue
      }),
      env
    );
    expect(ob2Res.status).toBe(201);
    const ob2 = (await ob2Res.json()) as Obligation;

    // Composed clientId + filter query on obligations must apply both predicates.
    const c2Overdue = (await (
      await app.request(`/api/payments/obligations?clientId=${c2.id}&filter=overdue`, {}, env)
    ).json()) as ObligationPage;
    expect(c2Overdue.total).toBe(0);

    const c2DueSoon = (await (
      await app.request(`/api/payments/obligations?clientId=${c2.id}&filter=due_soon`, {}, env)
    ).json()) as ObligationPage;
    expect(c2DueSoon.total).toBe(1);

    // Verify overdue filter picks up c1's first obligation.
    const overduePage = (await (await app.request('/api/payments/obligations?filter=overdue', {}, env)).json()) as ObligationPage;
    expect(overduePage.total).toBe(1);
    const ob1 = overduePage.items[0];
    expect(ob1.overdueDays).toBe(5);

    // Partial payment ₹400.00 on ob1.
    const pay1Res = await app.request(
      '/api/payments/transactions',
      jsonReq('POST', {
        clientId: c1.id,
        amountPaise: 40000,
        method: 'upi',
        paidOn: today,
        reference: 'UPI-123',
        allocations: [{ obligationId: ob1.id, amountPaise: 40000 }]
      }),
      env
    );
    expect(pay1Res.status).toBe(201);
    const pay1 = (await pay1Res.json()) as Transaction;

    // Over-allocation (₹700.00 when ₹600.00 remains) must be rejected.
    const overPay = await app.request(
      '/api/payments/transactions',
      jsonReq('POST', {
        clientId: c1.id,
        amountPaise: 70000,
        method: 'bank_transfer',
        paidOn: today,
        allocations: [{ obligationId: ob1.id, amountPaise: 70000 }]
      }),
      env
    );
    expect(overPay.status).toBe(409);

    // Duplicate allocation and allocated sum > payment amount must return 409.
    const dupAlloc = await app.request(
      '/api/payments/transactions',
      jsonReq('POST', {
        clientId: c1.id,
        amountPaise: 20000,
        method: 'cash',
        paidOn: today,
        allocations: [
          { obligationId: ob1.id, amountPaise: 10000 },
          { obligationId: ob1.id, amountPaise: 10000 }
        ]
      }),
      env
    );
    expect(dupAlloc.status).toBe(409);

    const excessAlloc = await app.request(
      '/api/payments/transactions',
      jsonReq('POST', {
        clientId: c1.id,
        amountPaise: 1000,
        method: 'cash',
        paidOn: today,
        allocations: [{ obligationId: ob1.id, amountPaise: 2000 }]
      }),
      env
    );
    expect(excessAlloc.status).toBe(409);

    // Mismatched client allocation must be rejected.
    const wrongClient = await app.request(
      '/api/payments/transactions',
      jsonReq('POST', {
        clientId: c2.id,
        amountPaise: 10000,
        method: 'cash',
        paidOn: today,
        allocations: [{ obligationId: ob1.id, amountPaise: 10000 }]
      }),
      env
    );
    expect(wrongClient.status).toBe(409);

    // Concurrent race: two ₹600.00 payments racing on ob1 (₹600.00 remaining) -> exactly one 201, one 409.
    const [raceA, raceB] = await Promise.all([
      app.request(
        '/api/payments/transactions',
        jsonReq('POST', {
          clientId: c1.id,
          amountPaise: 60000,
          method: 'bank_transfer',
          paidOn: today,
          allocations: [{ obligationId: ob1.id, amountPaise: 60000 }]
        }),
        env
      ),
      app.request(
        '/api/payments/transactions',
        jsonReq('POST', {
          clientId: c1.id,
          amountPaise: 60000,
          method: 'bank_transfer',
          paidOn: today,
          allocations: [{ obligationId: ob1.id, amountPaise: 60000 }]
        }),
        env
      )
    ]);
    expect([raceA.status, raceB.status].sort()).toEqual([201, 409]);

    const paidPage = (await (await app.request('/api/payments/obligations?filter=paid', {}, env)).json()) as ObligationPage;
    expect(paidPage.total).toBe(1);
    expect(paidPage.items[0].outstandingPaise).toBe(0);

    // Extending a paid obligation must return 409.
    const extendPaid = await app.request(
      `/api/payments/obligations/${ob1.id}/extend`,
      jsonReq('POST', { newDueDate: addDaysISO(today, 30), reason: 'Too late' }),
      env
    );
    expect(extendPaid.status).toBe(409);

    // Concurrent void race on pay1 -> exactly one 200, one 409, original voidReason preserved.
    const [voidA, voidB] = await Promise.all([
      app.request(`/api/payments/transactions/${pay1.id}/void`, jsonReq('POST', { reason: 'Entered twice' }), env),
      app.request(`/api/payments/transactions/${pay1.id}/void`, jsonReq('POST', { reason: 'Duplicate race' }), env)
    ]);
    expect([voidA.status, voidB.status].sort()).toEqual([200, 409]);
    const winningVoid = voidA.status === 200 ? ((await voidA.json()) as Transaction) : ((await voidB.json()) as Transaction);
    expect(winningVoid.status).toBe('voided');

    const partialPage = (await (await app.request('/api/payments/obligations?filter=partial', {}, env)).json()) as ObligationPage;
    expect(partialPage.total).toBe(1);
    expect(partialPage.items[0].outstandingPaise).toBe(40000);

    // Extend ob2 due date -> non-advancing returns 409; advancing preserves originalDueDate.
    const nonAdvancingExt = await app.request(
      `/api/payments/obligations/${ob2.id}/extend`,
      jsonReq('POST', { newDueDate: soonDue, reason: 'No-op' }),
      env
    );
    expect(nonAdvancingExt.status).toBe(409);

    const newDue = addDaysISO(soonDue, 10);
    const extRes = await app.request(
      `/api/payments/obligations/${ob2.id}/extend`,
      jsonReq('POST', { newDueDate: newDue, reason: 'Client requested delay' }),
      env
    );
    expect(extRes.status).toBe(200);
    const extBody = (await extRes.json()) as { obligation: Obligation; extension: Extension };
    expect(extBody.obligation.originalDueDate).toBe(soonDue);
    expect(extBody.obligation.dueDate).toBe(newDue);
    expect(extBody.obligation.extensionCount).toBe(1);
    expect(extBody.extension.previousDueDate).toBe(soonDue);

    // Verify overview summary totals (integer paise).
    const summary = (await (await app.request('/api/overview', {}, env)).json()) as OverviewSummary;
    expect(summary.activeClientsCount).toBe(2);
    expect(summary.overdueCount).toBe(1);
    expect(summary.overduePaise).toBe(40000);
    expect(summary.dueSoonCount).toBe(0); // ob2 extended beyond 7-day window
    expect(summary.recentReceivedCount).toBe(1); // pay1 voided, winning race tx recorded
    expect(summary.recentReceivedPaise).toBe(60000);
    expect(summary.outstandingPaise).toBe(190000); // 40000 + 100000 + 50000

    const txPage = (await (await app.request('/api/payments/transactions', {}, env)).json()) as TransactionPage;
    expect(txPage.total).toBe(2);

    // Batched multi-allocation payment (12 obligations) must stay well under max_query_count=10.
    const bulkAg = (await (
      await app.request(
        '/api/agreements',
        jsonReq('POST', {
          clientId: c2.id,
          title: 'Annual Plan',
          amountPaise: 1000,
          billingInterval: 'monthly',
          startDate: today,
          generateCount: 12
        }),
        env
      )
    ).json()) as { agreement: Agreement };
    expect(bulkAg.agreement.id).toBeTruthy();

    const c2All = (await (
      await app.request(`/api/payments/obligations?clientId=${c2.id}&filter=upcoming&limit=25`, {}, env)
    ).json()) as ObligationPage;
    const bulkAllocations = c2All.items.slice(0, 12).map((item) => ({ obligationId: item.id, amountPaise: item.amountPaise }));
    const bulkTotal = bulkAllocations.reduce((sum, a) => sum + a.amountPaise, 0);

    db.resetQueryCount();
    const bulkPayRes = await app.request(
      '/api/payments/transactions',
      jsonReq('POST', {
        clientId: c2.id,
        amountPaise: bulkTotal,
        method: 'upi',
        paidOn: today,
        allocations: bulkAllocations
      }),
      env
    );
    expect(bulkPayRes.status).toBe(201);
    expect(db.queryCount).toBeLessThanOrEqual(3);

    // Oversized clientId query parameter (>128 chars) must be rejected with 400.
    const tooLongId = '0'.repeat(129);
    for (const path of ['/api/agreements', '/api/payments/obligations', '/api/payments/transactions']) {
      const res = await app.request(`${path}?clientId=${tooLongId}`, {}, env);
      expect(res.status).toBe(400);
    }
  });
});
