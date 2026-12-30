import { createHmac } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type {
  Client,
  ClientPage,
  ExtendClientResult,
  Obligation,
  ObligationPage,
  Transaction,
  UnblockClientResult
} from '../shared/types';
import type { Bindings } from './env';
import { app as rawApp } from './index';
import { addDaysISO, todayISODate } from './lib/dates';

const TEST_SESSION_SECRET = 'blocking-session-secret-must-be-at-least-32-bytes';
const TEST_AUTH_ENV = {
  GOOGLE_CLIENT_ID: 'blocking-client.apps.googleusercontent.com',
  GOOGLE_CLIENT_SECRET: 'blocking-secret',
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
const blockingCookies = new WeakMap<D1Database, string>();
const app = {
  request(input: RequestInfo | URL, init?: RequestInit, env?: Bindings) {
    const cookie = env?.DB ? blockingCookies.get(env.DB) : undefined;
    const headers = new Headers(init?.headers);
    if (cookie && !headers.has('Cookie')) headers.set('Cookie', cookie);
    return rawApp.request(input, { ...init, headers }, env);
  }
};

function loadMigration(name: string): string {
  return readFileSync(fileURLToPath(new URL(`../migrations/${name}`, import.meta.url)), 'utf8');
}

function jsonReq(method: string, body: unknown): RequestInit {
  return {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  };
}

interface TestD1 extends D1Database {
  raw: DatabaseSync;
  queryCount: number;
  resetQueryCount: () => void;
  setBeforeBatchHook: (fn: (() => void) | null) => void;
}

function createMemoryD1(): TestD1 {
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
  let beforeBatchHook: (() => void) | null = null;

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
    setBeforeBatchHook(fn: (() => void) | null) {
      beforeBatchHook = fn;
    },
    prepare(sql: string) {
      return makeStatement(sql);
    },
    async batch(statements: D1PreparedStatement[]) {
      queryCount += 1;
      if (beforeBatchHook) {
        const hook = beforeBatchHook;
        beforeBatchHook = null;
        hook();
      }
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
  } as unknown as TestD1;
  blockingCookies.set(mockDb, makeTestSessionCookie());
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

async function createTestClient(env: Bindings, name: string): Promise<Client> {
  const res = await app.request(
    '/api/clients',
    jsonReq('POST', { name, phone: '+91 9876543210' }),
    env
  );
  expect(res.status).toBe(201);
  return (await res.json()) as Client;
}

async function createTestObligation(
  env: Bindings,
  clientId: string,
  title: string,
  amountPaise: number,
  dueDate: string
): Promise<Obligation> {
  const res = await app.request(
    '/api/payments/obligations',
    jsonReq('POST', {
      clientId,
      title,
      amountPaise,
      dueDate,
      items: [{ serviceName: title, amountPaise }]
    }),
    env
  );
  expect(res.status).toBe(201);
  return (await res.json()) as Obligation;
}

describe('PayVault v0.3.0 manual client blocking, unblock & extend', () => {
  it('enforces manual block preconditions and never auto-blocks or auto-unblocks', async () => {
    const env = makeEnv(createMemoryD1());
    const today = todayISODate();

    const missing = await app.request('/api/clients/does-not-exist/block', jsonReq('POST', { reason: 'late' }), env);
    expect(missing.status).toBe(404);

    const activeNoPending = await createTestClient(env, 'Zero Pending Co');
    const blockNoPending = await app.request(`/api/clients/${activeNoPending.id}/block`, jsonReq('POST', {}), env);
    expect(blockNoPending.status).toBe(409);

    const archivedClient = await createTestClient(env, 'Archived Co');
    await createTestObligation(env, archivedClient.id, 'Inv 1', 10000, today);
    await app.request(`/api/clients/${archivedClient.id}/status`, jsonReq('PATCH', { status: 'archived' }), env);
    const blockArchived = await app.request(`/api/clients/${archivedClient.id}/block`, jsonReq('POST', {}), env);
    expect(blockArchived.status).toBe(409);

    const client = await createTestClient(env, 'Pending Co');
    const ob1 = await createTestObligation(env, client.id, 'Monthly GST', 50000, today);
    const ob2 = await createTestObligation(env, client.id, 'TDS Filing', 30000, addDaysISO(today, 2));

    // Partial payment must NOT auto-block
    const partialRes = await app.request(
      '/api/payments/transactions',
      jsonReq('POST', {
        clientId: client.id,
        amountPaise: 20000,
        method: 'card',
        paidOn: today,
        reference: '',
        allocations: [{ obligationId: ob1.id, amountPaise: 20000 }]
      }),
      env
    );
    expect(partialRes.status).toBe(201);
    const afterPartial = (await (await app.request(`/api/clients/${client.id}`, {}, env)).json()) as Client;
    expect(afterPartial.isBlocked).toBe(false);
    expect(afterPartial.pendingObligationsCount).toBe(2);
    expect(afterPartial.pendingBalancePaise).toBe(60000);

    // Extending individual obligation must NOT auto-block
    const extRes = await app.request(
      `/api/payments/obligations/${ob2.id}/extend`,
      jsonReq('POST', { newDueDate: addDaysISO(today, 5), reason: 'called' }),
      env
    );
    expect(extRes.status).toBe(200);
    const afterExt = (await (await app.request(`/api/clients/${client.id}`, {}, env)).json()) as Client;
    expect(afterExt.isBlocked).toBe(false);

    // Manual block succeeds and persists
    const blockedRes = await app.request(
      `/api/clients/${client.id}/block`,
      jsonReq('POST', { reason: 'Overdue balance' }),
      env
    );
    expect(blockedRes.status).toBe(200);
    const blocked = (await blockedRes.json()) as Client;
    expect(blocked.isBlocked).toBe(true);
    expect(blocked.blockedAt).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/);
    expect(blocked.blockReason).toBe('Overdue balance');

    // Double block fails with 409
    const doubleBlock = await app.request(`/api/clients/${client.id}/block`, jsonReq('POST', {}), env);
    expect(doubleBlock.status).toBe(409);

    // Blocked filter tab returns only blocked client
    const blockedList = (await (await app.request('/api/clients?status=blocked', {}, env)).json()) as ClientPage;
    expect(blockedList.total).toBe(1);
    expect(blockedList.items[0]?.id).toBe(client.id);

    // Paying all remaining obligations via global endpoint MUST NOT auto-unblock
    const payAllGlobal = await app.request(
      '/api/payments/transactions',
      jsonReq('POST', {
        clientId: client.id,
        amountPaise: 60000,
        method: 'upi',
        paidOn: today,
        reference: '',
        allocations: [
          { obligationId: ob1.id, amountPaise: 30000 },
          { obligationId: ob2.id, amountPaise: 30000 }
        ]
      }),
      env
    );
    expect(payAllGlobal.status).toBe(201);
    const stillBlocked = (await (await app.request(`/api/clients/${client.id}`, {}, env)).json()) as Client;
    expect(stillBlocked.isBlocked).toBe(true);
    expect(stillBlocked.pendingObligationsCount).toBe(0);

    // Supplying payment when zero pending obligations remain returns 409
    const redundantPay = await app.request(
      `/api/clients/${client.id}/unblock`,
      jsonReq('POST', { payment: { method: 'cash', reference: '' } }),
      env
    );
    expect(redundantPay.status).toBe(409);

    // Manual unblock without payment succeeds once all are settled
    const unblockRes = await app.request(`/api/clients/${client.id}/unblock`, jsonReq('POST', {}), env);
    expect(unblockRes.status).toBe(200);
    const unblocked = (await unblockRes.json()) as UnblockClientResult;
    expect(unblocked.client.isBlocked).toBe(false);
    expect(unblocked.client.blockedAt).toBe('');
    expect(unblocked.client.blockReason).toBe('');
    expect(unblocked.transaction).toBeNull();

    // Unblocking again returns 409
    const alreadyUnblocked = await app.request(`/api/clients/${client.id}/unblock`, jsonReq('POST', {}), env);
    expect(alreadyUnblocked.status).toBe(409);
  });

  it('validates unblock method & reference combinations (property-style) and settles all 4 allowed methods atomically', async () => {
    const env = makeEnv(createMemoryD1());
    const today = todayISODate();

    const badClient = await createTestClient(env, 'Validation Co');
    await createTestObligation(env, badClient.id, 'Pending A', 15000, today);
    await app.request(`/api/clients/${badClient.id}/block`, jsonReq('POST', { reason: '' }), env);

    // Empty body while pending obligations remain -> 409
    const emptyUnblock = await app.request(`/api/clients/${badClient.id}/unblock`, jsonReq('POST', {}), env);
    expect(emptyUnblock.status).toBe(409);

    // Invalid method / card / bad reference matrix
    const invalidPayloads: Array<{ method: string; reference: string }> = [
      { method: 'card', reference: 'CARD-123' },
      { method: 'crypto', reference: 'TX-1' },
      { method: 'upi', reference: '' },
      { method: 'upi', reference: '   ' },
      { method: 'bank_transfer', reference: '' },
      { method: 'bank_transfer', reference: '\t  ' },
      { method: 'other', reference: '' },
      { method: 'cash', reference: 'CASH-123' },
      { method: 'upi', reference: 'bad\u0007ref' }
    ];
    for (const bad of invalidPayloads) {
      const res = await app.request(
        `/api/clients/${badClient.id}/unblock`,
        jsonReq('POST', { payment: { method: bad.method, reference: bad.reference, paidOn: today } }),
        env
      );
      expect(res.status).toBe(400);
    }

    // Verify client remained blocked throughout failed attempts
    const checkBlocked = (await (await app.request(`/api/clients/${badClient.id}`, {}, env)).json()) as Client;
    expect(checkBlocked.isBlocked).toBe(true);

    // Valid matrix across all 4 allowed methods
    const validCases: Array<{ method: 'upi' | 'cash' | 'bank_transfer' | 'other'; reference: string }> = [
      { method: 'upi', reference: 'UTR-UPI-001' },
      { method: 'cash', reference: '' },
      { method: 'bank_transfer', reference: 'NEFT-2026-88' },
      { method: 'other', reference: 'CHQ-998877' }
    ];
    for (const tc of validCases) {
      const c = await createTestClient(env, `Method ${tc.method}`);
      await createTestObligation(env, c.id, 'Fee 1', 12000, today);
      await createTestObligation(env, c.id, 'Fee 2', 8000, addDaysISO(today, 3));
      await app.request(`/api/clients/${c.id}/block`, jsonReq('POST', { reason: 'pending' }), env);

      const res = await app.request(
        `/api/clients/${c.id}/unblock`,
        jsonReq('POST', { payment: { method: tc.method, reference: tc.reference, paidOn: today, notes: 'settled' } }),
        env
      );
      expect(res.status).toBe(200);
      const body = (await res.json()) as UnblockClientResult;
      expect(body.client.isBlocked).toBe(false);
      expect(body.client.pendingObligationsCount).toBe(0);
      expect(body.client.pendingBalancePaise).toBe(0);
      expect(body.transaction?.amountPaise).toBe(20000);
      expect(body.transaction?.method).toBe(tc.method);
      expect(body.transaction?.reference).toBe(tc.reference);

      const obs = (await (await app.request(`/api/payments/obligations?clientId=${c.id}`, {}, env)).json()) as ObligationPage;
      expect(obs.items.every((o) => o.status === 'paid' && o.outstandingPaise === 0)).toBe(true);
    }

    // Historical global endpoint still allows card with empty reference
    const legacyClient = await createTestClient(env, 'Legacy Card Co');
    const legacyOb = await createTestObligation(env, legacyClient.id, 'Card Fee', 5000, today);
    const legacyTx = await app.request(
      '/api/payments/transactions',
      jsonReq('POST', {
        clientId: legacyClient.id,
        amountPaise: 5000,
        method: 'card',
        paidOn: today,
        reference: '',
        allocations: [{ obligationId: legacyOb.id, amountPaise: 5000 }]
      }),
      env
    );
    expect(legacyTx.status).toBe(201);
    expect(((await legacyTx.json()) as Transaction).method).toBe('card');
  });

  it('extends all pending obligations, preserves original_due_date, and unblocks without marking paid', async () => {
    const env = makeEnv(createMemoryD1());
    const today = todayISODate();
    const client = await createTestClient(env, 'Extend Co');
    const ob1 = await createTestObligation(env, client.id, 'Inv 1', 10000, today);
    const ob2 = await createTestObligation(env, client.id, 'Inv 2', 20000, addDaysISO(today, 2));

    // Cannot extend non-blocked client via client extend endpoint
    const notBlocked = await app.request(
      `/api/clients/${client.id}/extend`,
      jsonReq('POST', { newDueDate: addDaysISO(today, 10) }),
      env
    );
    expect(notBlocked.status).toBe(409);

    await app.request(`/api/clients/${client.id}/block`, jsonReq('POST', { reason: 'grace needed' }), env);

    // Invalid date -> 400
    const badDate = await app.request(`/api/clients/${client.id}/extend`, jsonReq('POST', { newDueDate: 'bad-date' }), env);
    expect(badDate.status).toBe(400);

    // Date <= latest due date -> 409
    const earlyDate = await app.request(
      `/api/clients/${client.id}/extend`,
      jsonReq('POST', { newDueDate: addDaysISO(today, 2), reason: 'too early' }),
      env
    );
    expect(earlyDate.status).toBe(409);

    // Valid extend unblocks client and leaves obligations pending
    const newDate = addDaysISO(today, 14);
    const extRes = await app.request(
      `/api/clients/${client.id}/extend`,
      jsonReq('POST', { newDueDate: newDate, reason: 'Promised next fortnight' }),
      env
    );
    expect(extRes.status).toBe(200);
    const body = (await extRes.json()) as ExtendClientResult;
    expect(body.client.isBlocked).toBe(false);
    expect(body.extensions).toHaveLength(2);
    expect(body.extensions.every((e) => e.newDueDate === newDate && e.reason === 'Promised next fortnight')).toBe(true);

    const obs = (await (await app.request(`/api/payments/obligations?clientId=${client.id}`, {}, env)).json()) as ObligationPage;
    expect(obs.items).toHaveLength(2);
    const loaded1 = obs.items.find((o) => o.id === ob1.id);
    const loaded2 = obs.items.find((o) => o.id === ob2.id);
    expect(loaded1?.status).toBe('pending');
    expect(loaded1?.originalDueDate).toBe(today);
    expect(loaded1?.dueDate).toBe(newDate);
    expect(loaded1?.extensionCount).toBe(1);
    expect(loaded2?.status).toBe('pending');
    expect(loaded2?.originalDueDate).toBe(addDaysISO(today, 2));
    expect(loaded2?.dueDate).toBe(newDate);
    expect(loaded2?.extensionCount).toBe(1);
  });

  it('handles concurrent distinct-client isolation, double-submit guards, and 405 responses', async () => {
    const env = makeEnv(createMemoryD1());
    const today = todayISODate();

    const c1 = await createTestClient(env, 'Iso One');
    const c2 = await createTestClient(env, 'Iso Two');
    await createTestObligation(env, c1.id, 'O1', 10000, today);
    await createTestObligation(env, c2.id, 'O2', 20000, today);

    // Parallel block on distinct clients
    const [b1, b2] = await Promise.all([
      app.request(`/api/clients/${c1.id}/block`, jsonReq('POST', { reason: 'r1' }), env),
      app.request(`/api/clients/${c2.id}/block`, jsonReq('POST', { reason: 'r2' }), env)
    ]);
    expect(b1.status).toBe(200);
    expect(b2.status).toBe(200);

    // Parallel double-block on c1 -> 409
    const dbBlock = await app.request(`/api/clients/${c1.id}/block`, jsonReq('POST', { reason: 'dup' }), env);
    expect(dbBlock.status).toBe(409);

    // Parallel double-unblock on c1 -> exactly one 200, one 409
    const [u1a, u1b] = await Promise.all([
      app.request(`/api/clients/${c1.id}/unblock`, jsonReq('POST', { payment: { method: 'upi', reference: 'REF-1' } }), env),
      app.request(`/api/clients/${c1.id}/unblock`, jsonReq('POST', { payment: { method: 'upi', reference: 'REF-2' } }), env)
    ]);
    expect([u1a.status, u1b.status].sort()).toEqual([200, 409]);

    // c2 must remain unaffected and blocked
    const c2State = (await (await app.request(`/api/clients/${c2.id}`, {}, env)).json()) as Client;
    expect(c2State.isBlocked).toBe(true);
    expect(c2State.blockReason).toBe('r2');

    // Parallel unblock vs extend on c2 -> exactly one 200, one 409
    const [u2, e2] = await Promise.all([
      app.request(`/api/clients/${c2.id}/unblock`, jsonReq('POST', { payment: { method: 'cash', reference: '' } }), env),
      app.request(`/api/clients/${c2.id}/extend`, jsonReq('POST', { newDueDate: addDaysISO(today, 10) }), env)
    ]);
    expect([u2.status, e2.status].sort()).toEqual([200, 409]);

    // Wrong HTTP methods return 405 with Allow: POST
    for (const suffix of ['block', 'unblock', 'extend']) {
      const res = await app.request(`/api/clients/${c1.id}/${suffix}`, { method: 'GET' }, env);
      expect(res.status).toBe(405);
      expect(res.headers.get('Allow')).toBe('POST');
    }
  });

  it('persists manual block across reloads and never auto-blocks on void/create/partial/extend', async () => {
    const db = createMemoryD1();
    const env = makeEnv(db);
    const today = todayISODate();

    const client = await createTestClient(env, 'Persist Check Co');
    const ob = await createTestObligation(env, client.id, 'Retainer', 40000, addDaysISO(today, -10));
    expect(((await (await app.request(`/api/clients/${client.id}`, {}, env)).json()) as Client).isBlocked).toBe(false);

    // Full pay then void must NOT auto-block
    const txRes = await app.request(
      '/api/payments/transactions',
      jsonReq('POST', {
        clientId: client.id,
        amountPaise: 40000,
        method: 'upi',
        paidOn: today,
        reference: 'TX-FULL',
        allocations: [{ obligationId: ob.id, amountPaise: 40000 }]
      }),
      env
    );
    const tx = (await txRes.json()) as Transaction;
    const voidRes = await app.request(`/api/payments/transactions/${tx.id}/void`, jsonReq('POST', { reason: 'bounced' }), env);
    expect(voidRes.status).toBe(200);
    expect(((await (await app.request(`/api/clients/${client.id}`, {}, env)).json()) as Client).isBlocked).toBe(false);

    // Manual block persists across GET /api/clients/:id and blocked+search list query
    const blockRes = await app.request(`/api/clients/${client.id}/block`, jsonReq('POST', { reason: 'Cheque bounce' }), env);
    expect(blockRes.status).toBe(200);
    const blocked = (await blockRes.json()) as Client;

    const reloaded = (await (await app.request(`/api/clients/${client.id}`, {}, env)).json()) as Client;
    expect(reloaded.isBlocked).toBe(true);
    expect(reloaded.blockedAt).toBe(blocked.blockedAt);
    expect(reloaded.blockReason).toBe('Cheque bounce');

    const filtered = (await (await app.request('/api/clients?status=blocked&search=Persist', {}, env)).json()) as ClientPage;
    expect(filtered.total).toBe(1);
    expect(filtered.items[0]?.id).toBe(client.id);
    expect(filtered.items[0]?.isBlocked).toBe(true);
  });

  it('settles exact remaining balance on partial obligations, ignores void obligations, and preserves full history', async () => {
    const db = createMemoryD1();
    const env = makeEnv(db);
    const today = todayISODate();

    const client = await createTestClient(env, 'Partial Settle Co');
    const obPartial = await createTestObligation(env, client.id, 'Annual Fee', 100000, addDaysISO(today, -5));
    const obPending = await createTestObligation(env, client.id, 'Audit Addon', 25000, today);
    const obVoid = await createTestObligation(env, client.id, 'Cancelled Item', 40000, today);

    // Prior partial payment of 35000 via legacy card
    const priorTxRes = await app.request(
      '/api/payments/transactions',
      jsonReq('POST', {
        clientId: client.id,
        amountPaise: 35000,
        method: 'card',
        paidOn: addDaysISO(today, -2),
        reference: '',
        allocations: [{ obligationId: obPartial.id, amountPaise: 35000 }]
      }),
      env
    );
    expect(priorTxRes.status).toBe(201);
    const priorTx = (await priorTxRes.json()) as Transaction;

    // Void the cancelled obligation directly in SQLite
    db.raw.prepare("UPDATE payment_obligations SET status = 'void' WHERE id = ?").run(obVoid.id);

    await app.request(`/api/clients/${client.id}/block`, jsonReq('POST', { reason: 'partial due' }), env);
    const preBlockState = (await (await app.request(`/api/clients/${client.id}`, {}, env)).json()) as Client;
    expect(preBlockState.pendingObligationsCount).toBe(2);
    expect(preBlockState.pendingBalancePaise).toBe(90000);

    // Unblock must record exact remaining 65000 + 25000 = 90000 (not 125000 or 165000)
    const unblockRes = await app.request(
      `/api/clients/${client.id}/unblock`,
      jsonReq('POST', { payment: { method: 'upi', reference: 'UTR-PARTIAL-900', paidOn: today, notes: 'balance cleared' } }),
      env
    );
    expect(unblockRes.status).toBe(200);
    const result = (await unblockRes.json()) as UnblockClientResult;
    expect(result.client.isBlocked).toBe(false);
    expect(result.client.pendingObligationsCount).toBe(0);
    expect(result.client.pendingBalancePaise).toBe(0);
    expect(result.transaction?.amountPaise).toBe(90000);
    expect(result.transaction?.method).toBe('upi');
    expect(result.transaction?.reference).toBe('UTR-PARTIAL-900');

    // Full transaction history preserved
    const txHistory = (await (
      await app.request(`/api/payments/transactions?clientId=${client.id}`, {}, env)
    ).json()) as { items: Transaction[]; total: number };
    expect(txHistory.total).toBe(2);
    expect(txHistory.items.map((t) => t.id).sort()).toEqual([priorTx.id, result.transaction!.id].sort());

    // Verify obligation statuses and void untouched
    const obs = (await (await app.request(`/api/payments/obligations?clientId=${client.id}`, {}, env)).json()) as ObligationPage;
    expect(obs.items.find((o) => o.id === obPartial.id)).toMatchObject({ status: 'paid', paidPaise: 100000, outstandingPaise: 0 });
    expect(obs.items.find((o) => o.id === obPending.id)).toMatchObject({ status: 'paid', paidPaise: 25000, outstandingPaise: 0 });
    expect(obs.items.find((o) => o.id === obVoid.id)).toMatchObject({ status: 'void', paidPaise: 0, outstandingPaise: 0 });
  });

  it('rejects additional invalid unblock inputs (whitespace other, bad date, overlong ref/notes, strict unknown field)', async () => {
    const db = createMemoryD1();
    const env = makeEnv(db);
    const today = todayISODate();

    const c = await createTestClient(env, 'Strict Validation Co');
    await createTestObligation(env, c.id, 'Fee', 10000, today);
    await app.request(`/api/clients/${c.id}/block`, jsonReq('POST', { reason: '' }), env);

    const badRequests = [
      { payment: { method: 'other', reference: '   ', paidOn: today } },
      { payment: { method: 'upi', reference: 'UTR-1', paidOn: 'not-a-date' } },
      { payment: { method: 'upi', reference: 'X'.repeat(161), paidOn: today } },
      { payment: { method: 'upi', reference: 'UTR-1', paidOn: today, notes: 'N'.repeat(2001) } },
      { payment: { method: 'upi', reference: 'UTR-1', paidOn: today, unexpected: true } },
      { extraField: 'nope' }
    ];
    for (const payload of badRequests) {
      const res = await app.request(`/api/clients/${c.id}/unblock`, jsonReq('POST', payload), env);
      expect(res.status).toBe(400);
    }

    // Cash with whitespace-only reference trims to empty string and succeeds
    const cashTrimRes = await app.request(
      `/api/clients/${c.id}/unblock`,
      jsonReq('POST', { payment: { method: 'cash', reference: '   ', paidOn: today } }),
      env
    );
    expect(cashTrimRes.status).toBe(200);
    expect(((await cashTrimRes.json()) as UnblockClientResult).transaction?.reference).toBe('');
  });

  it('rolls back completely when trg_payment_allocations_guard or trg_extensions_guard aborts mid-batch', async () => {
    const db = createMemoryD1();
    const env = makeEnv(db);
    const today = todayISODate();

    // 1. Unblock rollback on concurrent obligation settlement (trg_payment_allocations_guard)
    const cUnblock = await createTestClient(env, 'Rollback Unblock Co');
    const u1 = await createTestObligation(env, cUnblock.id, 'U1', 10000, today);
    const u2 = await createTestObligation(env, cUnblock.id, 'U2', 20000, today);
    await app.request(`/api/clients/${cUnblock.id}/block`, jsonReq('POST', { reason: 'due' }), env);

    db.setBeforeBatchHook(() => {
      db.raw.prepare("UPDATE payment_obligations SET status = 'paid' WHERE id = ?").run(u2.id);
    });
    const failedUnblock = await app.request(
      `/api/clients/${cUnblock.id}/unblock`,
      jsonReq('POST', { payment: { method: 'upi', reference: 'UTR-ABORT', paidOn: today } }),
      env
    );
    expect(failedUnblock.status).toBe(409);

    const u1After = db.raw.prepare('SELECT status FROM payment_obligations WHERE id = ?').get(u1.id) as { status: string };
    const txCountAfter = db.raw.prepare('SELECT COUNT(*) AS cnt FROM transactions WHERE client_id = ?').get(cUnblock.id) as { cnt: number };
    const allocCountAfter = db.raw.prepare('SELECT COUNT(*) AS cnt FROM payment_allocations').get() as { cnt: number };
    const cUnblockAfter = (await (await app.request(`/api/clients/${cUnblock.id}`, {}, env)).json()) as Client;
    expect(u1After.status).toBe('pending');
    expect(Number(txCountAfter.cnt)).toBe(0);
    expect(Number(allocCountAfter.cnt)).toBe(0);
    expect(cUnblockAfter.isBlocked).toBe(true);

    // 2. Extend rollback on concurrent due_date change (trg_extensions_guard)
    const cExt = await createTestClient(env, 'Rollback Extend Co');
    const e1 = await createTestObligation(env, cExt.id, 'E1', 15000, today);
    const e2 = await createTestObligation(env, cExt.id, 'E2', 25000, addDaysISO(today, 2));
    await app.request(`/api/clients/${cExt.id}/block`, jsonReq('POST', { reason: 'late' }), env);

    const concurrentDue = addDaysISO(today, 5);
    db.setBeforeBatchHook(() => {
      db.raw.prepare('UPDATE payment_obligations SET due_date = ? WHERE id = ?').run(concurrentDue, e2.id);
    });
    const failedExt = await app.request(
      `/api/clients/${cExt.id}/extend`,
      jsonReq('POST', { newDueDate: addDaysISO(today, 14), reason: 'should rollback' }),
      env
    );
    expect(failedExt.status).toBe(409);

    const e1After = db.raw.prepare('SELECT due_date FROM payment_obligations WHERE id = ?').get(e1.id) as { due_date: string };
    const e2After = db.raw.prepare('SELECT due_date FROM payment_obligations WHERE id = ?').get(e2.id) as { due_date: string };
    const extCountAfter = db.raw.prepare('SELECT COUNT(*) AS cnt FROM extensions').get() as { cnt: number };
    const cExtAfter = (await (await app.request(`/api/clients/${cExt.id}`, {}, env)).json()) as Client;
    expect(e1After.due_date).toBe(today);
    expect(e2After.due_date).toBe(concurrentDue);
    expect(Number(extCountAfter.cnt)).toBe(0);
    expect(cExtAfter.isBlocked).toBe(true);
  });

  it('checks concurrent new obligation added right before unblock batch executes', async () => {
    const db = createMemoryD1();
    const env = makeEnv(db);
    const today = todayISODate();

    const c = await createTestClient(env, 'Concurrent Add Ob Co');
    const ob1 = await createTestObligation(env, c.id, 'OB1', 10000, today);
    await app.request(`/api/clients/${c.id}/block`, jsonReq('POST', { reason: 'due' }), env);

    db.setBeforeBatchHook(() => {
      db.raw
        .prepare(
          "INSERT INTO payment_obligations (id, client_id, service_id, agreement_id, estimate_id, title, amount_paise, original_due_date, due_date, status, notes, period_tags, created_at, updated_at) VALUES (?, ?, NULL, NULL, NULL, 'Concurrent OB2', 5000, ?, ?, 'pending', '', '[]', '2026-12-26T00:00:00Z', '2026-12-26T00:00:00Z')"
        )
        .run('concurrent-ob-2', c.id, today, today);
    });

    const res = await app.request(
      `/api/clients/${c.id}/unblock`,
      jsonReq('POST', { payment: { method: 'upi', reference: 'UTR-CONC-OB', paidOn: today } }),
      env
    );
    expect(res.status).toBe(409);

    const cAfter = (await (await app.request(`/api/clients/${c.id}`, {}, env)).json()) as Client;
    expect(cAfter.isBlocked).toBe(true);

    // Note: verify whether prior obligation and transaction rolled back atomically
    const ob1After = db.raw.prepare('SELECT status FROM payment_obligations WHERE id = ?').get(ob1.id) as { status: string };
    const txCount = db.raw.prepare('SELECT COUNT(*) AS cnt FROM transactions WHERE client_id = ?').get(c.id) as { cnt: number };
    expect(ob1After.status).toBe('pending');
    expect(Number(txCount.cnt)).toBe(0);
  });

  it('extends only pending/partial obligations, chains repeat extensions preserving original_due_date, and handles 0-open extend', async () => {
    const db = createMemoryD1();
    const env = makeEnv(db);
    const today = todayISODate();

    const c = await createTestClient(env, 'Mixed Extend Co');
    const obPending = await createTestObligation(env, c.id, 'Pending Inv', 10000, today);
    const obPartial = await createTestObligation(env, c.id, 'Partial Inv', 20000, addDaysISO(today, 1));
    const obPaid = await createTestObligation(env, c.id, 'Paid Inv', 15000, addDaysISO(today, -3));
    const obVoid = await createTestObligation(env, c.id, 'Void Inv', 5000, addDaysISO(today, -1));

    await app.request(
      '/api/payments/transactions',
      jsonReq('POST', {
        clientId: c.id,
        amountPaise: 5000,
        method: 'cash',
        paidOn: today,
        reference: '',
        allocations: [{ obligationId: obPartial.id, amountPaise: 5000 }]
      }),
      env
    );
    await app.request(
      '/api/payments/transactions',
      jsonReq('POST', {
        clientId: c.id,
        amountPaise: 15000,
        method: 'cash',
        paidOn: today,
        reference: '',
        allocations: [{ obligationId: obPaid.id, amountPaise: 15000 }]
      }),
      env
    );
    db.raw.prepare("UPDATE payment_obligations SET status = 'void' WHERE id = ?").run(obVoid.id);

    await app.request(`/api/clients/${c.id}/block`, jsonReq('POST', { reason: 'first block' }), env);

    const extDate1 = addDaysISO(today, 14);
    const ext1Res = await app.request(
      `/api/clients/${c.id}/extend`,
      jsonReq('POST', { newDueDate: extDate1, reason: 'First grace' }),
      env
    );
    expect(ext1Res.status).toBe(200);
    const ext1 = (await ext1Res.json()) as ExtendClientResult;
    expect(ext1.client.isBlocked).toBe(false);
    expect(ext1.extensions).toHaveLength(2);
    expect(ext1.extensions.map((e) => e.obligationId).sort()).toEqual([obPartial.id, obPending.id].sort());

    // Re-block and extend a second time -> originalDueDate must stay untouched and chain previousDueDate
    await app.request(`/api/clients/${c.id}/block`, jsonReq('POST', { reason: 'second block' }), env);
    const extDate2 = addDaysISO(today, 28);
    const ext2Res = await app.request(
      `/api/clients/${c.id}/extend`,
      jsonReq('POST', { newDueDate: extDate2, reason: 'Second grace' }),
      env
    );
    expect(ext2Res.status).toBe(200);
    const ext2 = (await ext2Res.json()) as ExtendClientResult;
    expect(ext2.extensions.every((e) => e.previousDueDate === extDate1 && e.newDueDate === extDate2)).toBe(true);

    const obs = (await (await app.request(`/api/payments/obligations?clientId=${c.id}`, {}, env)).json()) as ObligationPage;
    expect(obs.items.find((o) => o.id === obPending.id)).toMatchObject({
      status: 'pending',
      originalDueDate: today,
      dueDate: extDate2,
      extensionCount: 2
    });
    expect(obs.items.find((o) => o.id === obPartial.id)).toMatchObject({
      status: 'partial',
      originalDueDate: addDaysISO(today, 1),
      dueDate: extDate2,
      extensionCount: 2
    });
    expect(obs.items.find((o) => o.id === obPaid.id)).toMatchObject({
      status: 'paid',
      dueDate: addDaysISO(today, -3),
      extensionCount: 0
    });
    expect(obs.items.find((o) => o.id === obVoid.id)).toMatchObject({
      status: 'void',
      dueDate: addDaysISO(today, -1),
      extensionCount: 0
    });

    // Externally settled blocked client extends cleanly with empty extensions array
    const settled = await createTestClient(env, 'Settled Extend Co');
    const sOb = await createTestObligation(env, settled.id, 'S1', 10000, today);
    await app.request(`/api/clients/${settled.id}/block`, jsonReq('POST', {}), env);
    await app.request(
      '/api/payments/transactions',
      jsonReq('POST', {
        clientId: settled.id,
        amountPaise: 10000,
        method: 'cash',
        paidOn: today,
        reference: '',
        allocations: [{ obligationId: sOb.id, amountPaise: 10000 }]
      }),
      env
    );
    const settledExt = await app.request(
      `/api/clients/${settled.id}/extend`,
      jsonReq('POST', { newDueDate: addDaysISO(today, 10), reason: 'manual unblock' }),
      env
    );
    expect(settledExt.status).toBe(200);
    const settledBody = (await settledExt.json()) as ExtendClientResult;
    expect(settledBody.client.isBlocked).toBe(false);
    expect(settledBody.extensions).toEqual([]);
  });

  it('enforces max_query_count <= 5 across client list/get/block/extend/unblock with multiple obligations', async () => {
    const db = createMemoryD1();
    const env = makeEnv(db);
    const today = todayISODate();

    const target = await createTestClient(env, 'Budget Target Co');
    await createTestClient(env, 'Budget Other 1');
    await createTestClient(env, 'Budget Other 2');
    for (let i = 0; i < 6; i++) {
      await createTestObligation(env, target.id, `Fee ${i}`, 10000, addDaysISO(today, i));
    }

    db.resetQueryCount();
    expect((await app.request('/api/clients', {}, env)).status).toBe(200);
    expect(db.queryCount).toBeLessThanOrEqual(5);

    db.resetQueryCount();
    expect((await app.request(`/api/clients/${target.id}`, {}, env)).status).toBe(200);
    expect(db.queryCount).toBeLessThanOrEqual(5);

    db.resetQueryCount();
    expect((await app.request(`/api/clients/${target.id}/block`, jsonReq('POST', { reason: 'budget' }), env)).status).toBe(200);
    expect(db.queryCount).toBeLessThanOrEqual(5);

    db.resetQueryCount();
    expect((await app.request('/api/clients?status=blocked&search=Budget', {}, env)).status).toBe(200);
    expect(db.queryCount).toBeLessThanOrEqual(5);

    db.resetQueryCount();
    expect(
      (await app.request(`/api/clients/${target.id}/extend`, jsonReq('POST', { newDueDate: addDaysISO(today, 20), reason: 'ext' }), env)).status
    ).toBe(200);
    expect(db.queryCount).toBeLessThanOrEqual(5);

    await app.request(`/api/clients/${target.id}/block`, jsonReq('POST', { reason: 'reblock' }), env);
    db.resetQueryCount();
    expect(
      (
        await app.request(
          `/api/clients/${target.id}/unblock`,
          jsonReq('POST', { payment: { method: 'bank_transfer', reference: 'NEFT-BUDGET-6', paidOn: today } }),
          env
        )
      ).status
    ).toBe(200);
    expect(db.queryCount).toBeLessThanOrEqual(5);
  });

  it('rejects >45 open obligations in a single batch and isolates 3 parallel callers cleanly', async () => {
    const db = createMemoryD1();
    const env = makeEnv(db);
    const today = todayISODate();

    const bulk = await createTestClient(env, 'Bulk 46 Co');
    for (let i = 0; i < 46; i++) {
      db.raw
        .prepare(
          "INSERT INTO payment_obligations (id, client_id, service_id, agreement_id, estimate_id, title, amount_paise, original_due_date, due_date, status, notes, period_tags, created_at, updated_at) VALUES (?, ?, NULL, NULL, NULL, ?, 1000, ?, ?, 'pending', '', '[]', '2026-12-26T00:00:00Z', '2026-12-26T00:00:00Z')"
        )
        .run(`bulk-ob-${i}`, bulk.id, `Bulk ${i}`, today, today);
    }
    await app.request(`/api/clients/${bulk.id}/block`, jsonReq('POST', { reason: 'too many' }), env);
    expect(
      (await app.request(`/api/clients/${bulk.id}/extend`, jsonReq('POST', { newDueDate: addDaysISO(today, 10) }), env)).status
    ).toBe(409);
    expect(
      (await app.request(`/api/clients/${bulk.id}/unblock`, jsonReq('POST', { payment: { method: 'cash', reference: '' } }), env)).status
    ).toBe(409);
    expect(((await (await app.request(`/api/clients/${bulk.id}`, {}, env)).json()) as Client).isBlocked).toBe(true);

    // Parallel distinct actions across 3 separate clients
    const [a, b, c] = await Promise.all([
      createTestClient(env, 'Caller A'),
      createTestClient(env, 'Caller B'),
      createTestClient(env, 'Caller C')
    ]);
    const [, obB] = await Promise.all([
      createTestObligation(env, a.id, 'A Fee', 11000, today),
      createTestObligation(env, b.id, 'B Fee', 22000, today),
      createTestObligation(env, c.id, 'C Fee', 33000, today)
    ]);
    await Promise.all([
      app.request(`/api/clients/${a.id}/block`, jsonReq('POST', { reason: 'reason-a' }), env),
      app.request(`/api/clients/${b.id}/block`, jsonReq('POST', { reason: 'reason-b' }), env)
    ]);

    const extDate = addDaysISO(today, 12);
    const [resA, resB, resC] = await Promise.all([
      app.request(`/api/clients/${a.id}/unblock`, jsonReq('POST', { payment: { method: 'upi', reference: 'REF-A', paidOn: today } }), env),
      app.request(`/api/clients/${b.id}/extend`, jsonReq('POST', { newDueDate: extDate, reason: 'ext-b' }), env),
      app.request(`/api/clients/${c.id}/block`, jsonReq('POST', { reason: 'reason-c' }), env)
    ]);
    expect(resA.status).toBe(200);
    expect(resB.status).toBe(200);
    expect(resC.status).toBe(200);

    const aBody = (await resA.json()) as UnblockClientResult;
    const bBody = (await resB.json()) as ExtendClientResult;
    const cBody = (await resC.json()) as Client;

    expect(aBody.transaction?.clientId).toBe(a.id);
    expect(aBody.transaction?.amountPaise).toBe(11000);
    expect(aBody.transaction?.reference).toBe('REF-A');
    expect(bBody.extensions).toHaveLength(1);
    expect(bBody.extensions[0]?.obligationId).toBe(obB.id);
    expect(bBody.extensions[0]?.reason).toBe('ext-b');
    expect(cBody.isBlocked).toBe(true);
    expect(cBody.blockReason).toBe('reason-c');
    expect(cBody.pendingBalancePaise).toBe(33000);
  });

  it('rolls back extendClient atomically when a new pending obligation is inserted right before batch', async () => {
    const db = createMemoryD1();
    const env = makeEnv(db);
    const today = todayISODate();

    const c = await createTestClient(env, 'Concurrent Extend Add Co');
    const ob1 = await createTestObligation(env, c.id, 'OB1', 10000, today);
    await app.request(`/api/clients/${c.id}/block`, jsonReq('POST', { reason: 'grace' }), env);

    db.setBeforeBatchHook(() => {
      db.raw
        .prepare(
          "INSERT INTO payment_obligations (id, client_id, service_id, agreement_id, estimate_id, title, amount_paise, original_due_date, due_date, status, notes, period_tags, created_at, updated_at) VALUES (?, ?, NULL, NULL, NULL, 'Concurrent OB2', 5000, ?, ?, 'pending', '', '[]', '2026-12-26T00:00:00Z', '2026-12-26T00:00:00Z')"
        )
        .run('concurrent-ext-ob-2', c.id, today, today);
    });

    const res = await app.request(
      `/api/clients/${c.id}/extend`,
      jsonReq('POST', { newDueDate: addDaysISO(today, 14), reason: 'should rollback' }),
      env
    );
    expect(res.status).toBe(409);

    const ob1After = db.raw.prepare('SELECT due_date FROM payment_obligations WHERE id = ?').get(ob1.id) as { due_date: string };
    const extCount = db.raw.prepare('SELECT COUNT(*) AS cnt FROM extensions').get() as { cnt: number };
    const cAfter = (await (await app.request(`/api/clients/${c.id}`, {}, env)).json()) as Client;
    expect(ob1After.due_date).toBe(today);
    expect(Number(extCount.cnt)).toBe(0);
    expect(cAfter.isBlocked).toBe(true);
  });

  it('rejects Unicode invisible, blank-filler, and C1 control characters in unblock references, allows valid refs, and enforces raw search maxLength', async () => {
    const db = createMemoryD1();
    const env = makeEnv(db);
    const today = todayISODate();

    // Raw search exceeding 160 chars even with leading whitespace/CR must return 400
    const overlongSearch = await app.request(
      `/api/clients?search=${encodeURIComponent('\r' + '*'.repeat(160))}`,
      {},
      env
    );
    expect(overlongSearch.status).toBe(400);

    const c = await createTestClient(env, 'Unicode Ref Co');
    await createTestObligation(env, c.id, 'Fee', 10000, today);

    // Block and extend reasons match repo-wide reason convention (allow non-empty text up to 2000 chars)
    await app.request(`/api/clients/${c.id}/block`, jsonReq('POST', { reason: 'valid reason' }), env);

    const invisibleRefs = ['\u200B', '\u200C', '\u200D', '\u2060', '\u00AD', '\u2800', '\u3164', '\u0085', '---'];
    for (const badRef of invisibleRefs) {
      for (const method of ['upi', 'bank_transfer', 'other', 'cash']) {
        const res = await app.request(
          `/api/clients/${c.id}/unblock`,
          jsonReq('POST', { payment: { method, reference: badRef, paidOn: today } }),
          env
        );
        expect(res.status).toBe(400);
      }
    }
    for (const method of ['upi', 'bank_transfer', 'other']) {
      const wsRes = await app.request(
        `/api/clients/${c.id}/unblock`,
        jsonReq('POST', { payment: { method, reference: '   ', paidOn: today } }),
        env
      );
      expect(wsRes.status).toBe(400);
    }

    // Valid reference succeeds and open filter returns only pending/partial rows
    const openPage = (await (
      await app.request(`/api/payments/obligations?filter=open&clientId=${c.id}`, {}, env)
    ).json()) as ObligationPage;
    expect(openPage.total).toBe(1);

    const okRes = await app.request(
      `/api/clients/${c.id}/unblock`,
      jsonReq('POST', { payment: { method: 'upi', reference: 'UPI/123456', paidOn: today } }),
      env
    );
    expect(okRes.status).toBe(200);
  });

  it('rejects raw control characters in clientId query filters before trimming', async () => {
    const db = createMemoryD1();
    const env = makeEnv(db);

    expect((await app.request('/api/payments/transactions?clientId=%09abc', {}, env)).status).toBe(400);
    expect((await app.request('/api/payments/transactions?clientId=%09', {}, env)).status).toBe(400);
    expect((await app.request('/api/payments/obligations?clientId=%09abc', {}, env)).status).toBe(400);
    expect((await app.request('/api/payments/obligations?clientId=%09', {}, env)).status).toBe(400);
  });
});
