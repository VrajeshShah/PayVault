<script lang="ts">
  import { onMount } from 'svelte';
  import ExtendModal from '../components/payments/ExtendModal.svelte';
  import AddPaymentModal, { type AddPaymentPayload } from '../components/payments/AddPaymentModal.svelte';
  import PaymentReminderModal from '../components/payments/PaymentReminderModal.svelte';
  import RecordPaymentModal from '../components/payments/RecordPaymentModal.svelte';
  import {
    createObligation,
    extendObligation,
    getBusinessProfile,
    listCatalogServices,
    listClients,
    listObligations,
    listTransactions,
    recordPayment,
    voidTransaction,
    type BusinessProfile,
    type CatalogService,
    type Client,
    type Obligation,
    type ObligationFilter,
    type RecordPaymentInput,
    type Transaction
  } from '../lib/api';
  import { formatDate, formatINR, PAYMENT_METHOD_LABELS } from '../lib/format';

  type TabKey = 'obligations' | 'transactions';

  const filterOptions: { key: ObligationFilter; label: string }[] = [
    { key: 'all', label: 'All' },
    { key: 'overdue', label: 'Overdue' },
    { key: 'due_soon', label: 'Due soon' },
    { key: 'upcoming', label: 'Upcoming' },
    { key: 'partial', label: 'Partial' },
    { key: 'paid', label: 'Paid' },
    { key: 'void', label: 'Void' }
  ];

  const PAGE_LIMIT = 25;

  let activeTab = $state<TabKey>('obligations');
  let activeFilter = $state<ObligationFilter>('all');

  let obligations = $state<Obligation[]>([]);
  let obligationsTotal = $state(0);
  let obligationsOffset = $state(0);
  let transactions = $state<Transaction[]>([]);
  let transactionsTotal = $state(0);
  let transactionsOffset = $state(0);

  let clients = $state<Client[]>([]);
  let catalogServices = $state<CatalogService[]>([]);
  let business = $state<BusinessProfile | null>(null);
  let loading = $state(true);
  let error = $state('');
  let notice = $state('');

  let showObligationModal = $state(false);
  let payingObligation = $state<Obligation | null>(null);
  let extendingObligation = $state<Obligation | null>(null);
  let remindingObligation = $state<Obligation | null>(null);
  let voidingTx = $state<Transaction | null>(null);
  let voidReason = $state('');
  let modalSubmitting = $state(false);
  let modalError = $state('');

  function statusBadge(item: Obligation): { label: string; cls: string } {
    if (item.status === 'paid') return { label: 'Paid', cls: 'border-success/40 bg-success/10 text-success' };
    if (item.status === 'void') return { label: 'Void', cls: 'pv-divider bg-base-300 pv-muted' };
    if (item.overdueDays > 0) return { label: `${item.overdueDays}d overdue`, cls: 'border-error/40 bg-error/10 text-error' };
    if (item.status === 'partial') return { label: 'Partial', cls: 'border-warning/40 bg-warning/10 text-warning' };
    return { label: 'Pending', cls: 'border-primary/40 bg-primary/10 text-primary' };
  }

  async function loadObligations(nextOffset = 0, filter = activeFilter) {
    loading = true;
    error = '';
    try {
      const page = await listObligations(filter, '', PAGE_LIMIT, nextOffset);
      obligations = page.items;
      obligationsTotal = page.total;
      obligationsOffset = page.offset;
    } catch (err) {
      error = err instanceof Error ? err.message : 'Unable to load payment obligations.';
    } finally {
      loading = false;
    }
  }

  async function loadTransactions(nextOffset = 0) {
    loading = true;
    error = '';
    try {
      const page = await listTransactions('', PAGE_LIMIT, nextOffset);
      transactions = page.items;
      transactionsTotal = page.total;
      transactionsOffset = page.offset;
    } catch (err) {
      error = err instanceof Error ? err.message : 'Unable to load transactions.';
    } finally {
      loading = false;
    }
  }

  async function loadSupportData() {
    const [clientPage, services, profile] = await Promise.all([
      listClients({ search: '', status: 'active', limit: 100, offset: 0 }),
      listCatalogServices('active'),
      getBusinessProfile()
    ]);
    clients = clientPage.items;
    catalogServices = services;
    business = profile;
  }

  onMount(async () => {
    await Promise.all([loadObligations(0, 'all'), loadSupportData().catch(() => undefined)]);
  });

  async function switchTab(tab: TabKey) {
    activeTab = tab;
    notice = '';
    if (tab === 'obligations') {
      await loadObligations(obligationsOffset, activeFilter);
    } else {
      await loadTransactions(transactionsOffset);
    }
  }

  async function handleFilterChange(filter: ObligationFilter) {
    activeFilter = filter;
    await loadObligations(0, filter);
  }

  async function handleCreateObligation(payload: AddPaymentPayload) {
    modalSubmitting = true;
    modalError = '';
    let created: Obligation | null = null;
    try {
      created = await createObligation(payload.obligation);
      if (payload.markPaid && payload.payment) {
        await recordPayment({
          clientId: created.clientId,
          amountPaise: created.amountPaise,
          method: payload.payment.method,
          paidOn: payload.payment.paidOn,
          reference: payload.payment.reference,
          notes: payload.payment.notes,
          allocations: [{ obligationId: created.id, amountPaise: created.amountPaise }]
        });
        notice = 'Payment added and marked paid.';
      } else {
        notice = 'Payment created.';
      }
      showObligationModal = false;
      await loadObligations(0, activeFilter);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to create payment.';
      if (created) {
        showObligationModal = false;
        await loadObligations(0, activeFilter);
        error = `Payment created, but marking it paid failed: ${msg}`;
      } else {
        modalError = msg;
      }
    } finally {
      modalSubmitting = false;
    }
  }

  async function handleRecordPayment(input: RecordPaymentInput) {
    modalSubmitting = true;
    modalError = '';
    try {
      await recordPayment(input);
      payingObligation = null;
      notice = 'Payment marked as received.';
      await loadObligations(obligationsOffset, activeFilter);
    } catch (err) {
      modalError = err instanceof Error ? err.message : 'Unable to record payment.';
    } finally {
      modalSubmitting = false;
    }
  }

  async function handleExtend(newDueDate: string, reason: string) {
    if (!extendingObligation) return;
    modalSubmitting = true;
    modalError = '';
    try {
      await extendObligation(extendingObligation.id, newDueDate, reason);
      extendingObligation = null;
      notice = 'Due date updated (original due date preserved).';
      await loadObligations(obligationsOffset, activeFilter);
    } catch (err) {
      modalError = err instanceof Error ? err.message : 'Unable to extend due date.';
    } finally {
      modalSubmitting = false;
    }
  }

  async function handleConfirmVoid(event: SubmitEvent) {
    event.preventDefault();
    if (!voidingTx || modalSubmitting) return;
    modalSubmitting = true;
    modalError = '';
    try {
      await voidTransaction(voidingTx.id, voidReason.trim());
      voidingTx = null;
      voidReason = '';
      notice = 'Transaction voided and linked payment status recalculated.';
      await loadTransactions(transactionsOffset);
    } catch (err) {
      modalError = err instanceof Error ? err.message : 'Unable to void transaction.';
    } finally {
      modalSubmitting = false;
    }
  }
</script>

<div class="space-y-5">
  <header class="flex flex-wrap items-end justify-between gap-3">
    <div>
      <h1 class="text-xl font-semibold tracking-tight">Payments</h1>
      <p class="mt-0.5 text-xs pv-muted">Add payments with period tags and service breakdowns, send reminders on WhatsApp, and mark payments received.</p>
    </div>
    <button
      type="button"
      class="btn btn-sm btn-primary"
      onclick={async () => {
        modalError = '';
        await loadSupportData().catch(() => undefined);
        showObligationModal = true;
      }}
    >
      New payment
    </button>
  </header>

  <div class="flex flex-wrap items-center justify-between gap-3 border-b pv-divider">
    <div class="flex gap-4" role="tablist">
      <button
        type="button"
        role="tab"
        aria-selected={activeTab === 'obligations'}
        class="border-b-2 pb-2 text-xs font-medium transition-colors {activeTab === 'obligations'
          ? 'border-primary text-base-content'
          : 'border-transparent pv-muted hover:text-base-content'}"
        onclick={() => switchTab('obligations')}
      >
        Payments due
      </button>
      <button
        type="button"
        role="tab"
        aria-selected={activeTab === 'transactions'}
        class="border-b-2 pb-2 text-xs font-medium transition-colors {activeTab === 'transactions'
          ? 'border-primary text-base-content'
          : 'border-transparent pv-muted hover:text-base-content'}"
        onclick={() => switchTab('transactions')}
      >
        History
      </button>
    </div>

    {#if activeTab === 'obligations'}
      <div class="flex flex-wrap gap-1 pb-2">
        {#each filterOptions as opt}
          <button
            type="button"
            class="rounded px-2 py-0.5 text-xs font-medium transition-colors {activeFilter === opt.key
              ? 'bg-base-300 text-base-content'
              : 'pv-muted hover:bg-base-300/60'}"
            onclick={() => handleFilterChange(opt.key)}
          >
            {opt.label}
          </button>
        {/each}
      </div>
    {/if}
  </div>

  {#if error}
    <div role="alert" class="rounded-md border border-error/40 bg-error/10 px-3 py-2 text-xs text-error">{error}</div>
  {/if}
  {#if notice}
    <div role="status" class="rounded-md border border-success/40 bg-success/10 px-3 py-2 text-xs text-success">{notice}</div>
  {/if}

  {#if loading}
    <div class="pv-panel p-8 text-center text-xs pv-muted">Loading payments...</div>
  {:else if activeTab === 'obligations'}
    {#if obligations.length === 0}
      <div class="pv-panel p-10 text-center">
        <p class="text-sm font-medium">No payment obligations yet</p>
        <p class="mt-1 text-xs pv-muted">Add a payment manually, tag the period it covers, and itemize its services.</p>
      </div>
    {:else}
      <div class="pv-panel divide-y pv-divider overflow-hidden">
        {#each obligations as item (item.id)}
          <div class="pv-row-hover flex flex-wrap items-start justify-between gap-3 p-4 transition-colors">
            <div class="min-w-0 flex-1 space-y-1.5">
              <div class="flex flex-wrap items-center gap-2">
                <span class="rounded-full border px-2 py-0.5 text-xs font-medium {statusBadge(item).cls}">
                  {statusBadge(item).label}
                </span>
                {#if item.estimateNumber}
                  <span class="font-mono text-xs pv-muted tabular-nums">{item.estimateNumber}</span>
                {/if}
                <span class="text-xs pv-muted">· {item.clientName}</span>
                <span class="text-xs pv-muted tabular-nums">· Due {formatDate(item.dueDate)}</span>
              </div>
              <p class="text-sm font-medium truncate">{item.title}</p>
              {#if item.periodTags.length > 0}
                <div class="flex flex-wrap gap-1">
                  {#each item.periodTags as tag (tag)}
                    <span class="rounded-full border border-primary/40 bg-primary/10 px-2 py-0.5 text-xs font-medium text-primary">
                      {tag}
                    </span>
                  {/each}
                </div>
              {/if}
              {#if item.breakdown.length > 0}
                <div class="flex flex-wrap gap-x-3 gap-y-0.5 text-xs pv-muted">
                  {#each item.breakdown as b}
                    <span>{b.serviceName}: <span class="tabular-nums">{formatINR(b.amountPaise)}</span></span>
                  {/each}
                </div>
              {/if}
            </div>

            <div class="flex shrink-0 flex-col items-end gap-2">
              <div class="text-right">
                <p class="text-sm font-semibold tabular-nums">{formatINR(item.outstandingPaise)}</p>
                {#if item.paidPaise > 0}
                  <p class="text-xs pv-muted tabular-nums">Paid {formatINR(item.paidPaise)} / {formatINR(item.amountPaise)}</p>
                {/if}
              </div>
              {#if item.status === 'pending' || item.status === 'partial'}
                <div class="flex flex-wrap justify-end gap-1.5">
                  <button
                    type="button"
                    class="btn btn-xs h-8 min-h-0 justify-center whitespace-nowrap rounded-md border border-primary/40 bg-primary/10 px-2.5 text-xs font-medium text-primary hover:bg-primary/20"
                    onclick={() => {
                      modalError = '';
                      payingObligation = item;
                    }}
                  >
                    Mark paid
                  </button>
                  <button
                    type="button"
                    class="btn btn-xs h-8 min-h-0 justify-center whitespace-nowrap rounded-md border border-success/35 bg-success/10 px-2.5 text-xs font-medium text-success hover:bg-success/20"
                    onclick={async () => {
                      await loadSupportData().catch(() => undefined);
                      remindingObligation = item;
                    }}
                  >
                    Remind
                  </button>
                  <button
                    type="button"
                    class="btn btn-xs h-8 min-h-0 justify-center whitespace-nowrap rounded-md border pv-divider bg-base-200 px-2.5 text-xs font-medium text-base-content hover:bg-base-300"
                    onclick={() => {
                      modalError = '';
                      extendingObligation = item;
                    }}
                  >
                    Extend
                  </button>
                </div>
              {/if}
            </div>
          </div>
        {/each}
      </div>

      {#if obligationsTotal > PAGE_LIMIT}
        <div class="flex items-center justify-between text-xs pv-muted">
          <span class="tabular-nums">Showing {obligationsOffset + 1}–{Math.min(obligationsOffset + obligations.length, obligationsTotal)} of {obligationsTotal}</span>
          <div class="flex gap-1.5">
            <button type="button" class="btn btn-xs btn-ghost" disabled={obligationsOffset === 0} onclick={() => loadObligations(Math.max(0, obligationsOffset - PAGE_LIMIT), activeFilter)}>Previous</button>
            <button type="button" class="btn btn-xs btn-ghost" disabled={obligationsOffset + PAGE_LIMIT >= obligationsTotal} onclick={() => loadObligations(obligationsOffset + PAGE_LIMIT, activeFilter)}>Next</button>
          </div>
        </div>
      {/if}
    {/if}
  {:else if transactions.length === 0}
    <div class="pv-panel p-10 text-center">
      <p class="text-sm font-medium">No received payments yet</p>
      <p class="mt-1 text-xs pv-muted">Payments you mark as paid will appear here permanently.</p>
    </div>
  {:else}
    <div class="pv-panel divide-y pv-divider overflow-hidden">
      {#each transactions as tx (tx.id)}
        <div class="flex flex-wrap items-center justify-between gap-3 p-4">
          <div class="min-w-0 flex-1 space-y-0.5">
            <div class="flex items-center gap-2">
              <span class="text-sm font-medium truncate">{tx.clientName}</span>
              <span class="rounded-full border px-2 py-0.5 text-xs font-medium capitalize {tx.status === 'voided' ? 'border-error/40 bg-error/10 text-error' : 'border-success/40 bg-success/10 text-success'}">
                {tx.status}
              </span>
            </div>
            <p class="text-xs pv-muted tabular-nums">
              {formatDate(tx.paidOn)} · {PAYMENT_METHOD_LABELS[tx.method]}{tx.reference ? ` · ${tx.reference}` : ''}{tx.voidReason ? ` · Voided: ${tx.voidReason}` : ''}
            </p>
          </div>
          <div class="flex items-center gap-3">
            <span class="text-sm font-semibold tabular-nums {tx.status === 'voided' ? 'line-through pv-muted' : ''}">{formatINR(tx.amountPaise)}</span>
            {#if tx.status === 'recorded'}
              <button
                type="button"
                class="btn btn-xs btn-ghost text-error"
                onclick={() => {
                  modalError = '';
                  voidReason = '';
                  voidingTx = tx;
                }}
              >
                Void
              </button>
            {/if}
          </div>
        </div>
      {/each}
    </div>
  {/if}
</div>

{#if showObligationModal}
  <AddPaymentModal
    {clients}
    {catalogServices}
    submitting={modalSubmitting}
    serverError={modalError}
    onSave={handleCreateObligation}
    onCancel={() => (showObligationModal = false)}
  />
{/if}

{#if payingObligation}
  <RecordPaymentModal
    obligation={payingObligation}
    submitting={modalSubmitting}
    serverError={modalError}
    onSave={handleRecordPayment}
    onCancel={() => (payingObligation = null)}
  />
{/if}

{#if extendingObligation}
  <ExtendModal
    obligation={extendingObligation}
    submitting={modalSubmitting}
    serverError={modalError}
    onSave={handleExtend}
    onCancel={() => (extendingObligation = null)}
  />
{/if}

{#if remindingObligation}
  <PaymentReminderModal
    obligation={remindingObligation}
    {business}
    onClose={() => (remindingObligation = null)}
  />
{/if}

{#if voidingTx}
  <div class="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4" role="presentation">
    <div role="dialog" aria-modal="true" aria-labelledby="void-tx-title" class="pv-panel w-full max-w-sm shadow-2xl">
      <div class="border-b pv-divider px-5 py-4">
        <h2 id="void-tx-title" class="text-base font-semibold">Void payment</h2>
        <p class="mt-0.5 text-xs pv-muted">{formatINR(voidingTx.amountPaise)} from {voidingTx.clientName}. History will be preserved.</p>
      </div>
      <form class="space-y-3 px-5 py-4" onsubmit={handleConfirmVoid}>
        {#if modalError}
          <div role="alert" class="rounded-md border border-error/40 bg-error/10 px-3 py-2 text-xs text-error">{modalError}</div>
        {/if}
        <div>
          <label for="void-reason" class="block text-xs font-medium">Reason</label>
          <input id="void-reason" type="text" class="input input-sm mt-1 w-full border pv-divider bg-base-200" placeholder="e.g. Entered twice" bind:value={voidReason} disabled={modalSubmitting} />
        </div>
        <div class="flex justify-end gap-2 pt-1">
          <button type="button" class="btn btn-sm btn-ghost" onclick={() => (voidingTx = null)} disabled={modalSubmitting}>Cancel</button>
          <button type="submit" class="btn btn-sm btn-error" disabled={modalSubmitting}>{modalSubmitting ? 'Voiding...' : 'Void payment'}</button>
        </div>
      </form>
    </div>
  </div>
{/if}
