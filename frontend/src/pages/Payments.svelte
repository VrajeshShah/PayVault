<script lang="ts">
  import { onMount } from 'svelte';
  import AgreementForm from '../components/payments/AgreementForm.svelte';
  import ExtendModal from '../components/payments/ExtendModal.svelte';
  import ObligationForm from '../components/payments/ObligationForm.svelte';
  import RecordPaymentModal from '../components/payments/RecordPaymentModal.svelte';
  import {
    createAgreement,
    createObligation,
    extendObligation,
    listClients,
    listObligations,
    listTransactions,
    recordPayment,
    voidTransaction,
    type AgreementInput,
    type Client,
    type Obligation,
    type ObligationFilter,
    type ObligationInput,
    type RecordPaymentInput,
    type Transaction
  } from '../lib/api';
  import { formatINR, PAYMENT_METHOD_LABELS } from '../lib/format';

  const PAGE_LIMIT = 25;

  const filters: Array<{ id: ObligationFilter; label: string }> = [
    { id: 'all', label: 'All' },
    { id: 'overdue', label: 'Overdue' },
    { id: 'due_soon', label: 'Due soon' },
    { id: 'partial', label: 'Partial' },
    { id: 'paid', label: 'Paid' },
    { id: 'void', label: 'Void' }
  ];

  let view = $state<'obligations' | 'transactions'>('obligations');
  let activeFilter = $state<ObligationFilter>('all');

  let clients = $state<Client[]>([]);
  let obligations = $state<Obligation[]>([]);
  let obTotal = $state(0);
  let obOffset = $state(0);

  let transactions = $state<Transaction[]>([]);
  let txTotal = $state(0);
  let txOffset = $state(0);

  let loading = $state(false);
  let errorMessage = $state('');

  let showObligationModal = $state(false);
  let showAgreementModal = $state(false);
  let payingObligation = $state<Obligation | null>(null);
  let extendingObligation = $state<Obligation | null>(null);
  let voidingTx = $state<Transaction | null>(null);
  let voidReason = $state('');

  let submitting = $state(false);
  let modalError = $state('');

  async function loadClients() {
    try {
      const page = await listClients({ search: '', status: 'active', limit: 100, offset: 0 });
      clients = page.items;
    } catch {
      clients = [];
    }
  }

  async function loadObligations(nextOffset = obOffset, filter = activeFilter) {
    loading = true;
    errorMessage = '';
    try {
      const page = await listObligations(filter, '', PAGE_LIMIT, nextOffset);
      obligations = page.items;
      obTotal = page.total;
      obOffset = page.offset;
    } catch (err) {
      errorMessage = err instanceof Error && err.message ? err.message : 'Unable to load obligations.';
    } finally {
      loading = false;
    }
  }

  async function loadTransactions(nextOffset = txOffset) {
    loading = true;
    errorMessage = '';
    try {
      const page = await listTransactions('', PAGE_LIMIT, nextOffset);
      transactions = page.items;
      txTotal = page.total;
      txOffset = page.offset;
    } catch (err) {
      errorMessage = err instanceof Error && err.message ? err.message : 'Unable to load transactions.';
    } finally {
      loading = false;
    }
  }

  onMount(() => {
    void Promise.all([loadClients(), loadObligations(0, 'all')]);
  });

  function switchView(next: 'obligations' | 'transactions') {
    view = next;
    if (next === 'obligations') {
      void loadObligations(0, activeFilter);
    } else {
      void loadTransactions(0);
    }
  }

  function selectFilter(next: ObligationFilter) {
    activeFilter = next;
    void loadObligations(0, next);
  }

  function statusBadge(item: Obligation): { label: string; cls: string } {
    if (item.status === 'paid') return { label: 'Paid', cls: 'border-success/40 bg-success/10 text-success' };
    if (item.status === 'void') return { label: 'Void', cls: 'pv-divider bg-base-200 pv-muted' };
    if (item.overdueDays > 0) return { label: `${item.overdueDays}d overdue`, cls: 'border-error/40 bg-error/10 text-error' };
    if (item.status === 'partial') return { label: 'Partial', cls: 'border-warning/40 bg-warning/10 text-warning' };
    return { label: 'Pending', cls: 'pv-divider bg-base-200 text-base-content' };
  }

  async function handleCreateObligation(input: ObligationInput) {
    submitting = true;
    modalError = '';
    try {
      await createObligation(input);
      showObligationModal = false;
      await loadObligations(0, activeFilter);
    } catch (err) {
      modalError = err instanceof Error ? err.message : 'Unable to create obligation.';
    } finally {
      submitting = false;
    }
  }

  async function handleCreateAgreement(input: AgreementInput) {
    submitting = true;
    modalError = '';
    try {
      await createAgreement(input);
      showAgreementModal = false;
      await loadObligations(0, activeFilter);
    } catch (err) {
      modalError = err instanceof Error ? err.message : 'Unable to create agreement.';
    } finally {
      submitting = false;
    }
  }

  async function handleRecordPayment(input: RecordPaymentInput) {
    submitting = true;
    modalError = '';
    try {
      await recordPayment(input);
      payingObligation = null;
      await loadObligations(obOffset, activeFilter);
    } catch (err) {
      modalError = err instanceof Error ? err.message : 'Unable to record payment.';
    } finally {
      submitting = false;
    }
  }

  async function handleExtend(newDueDate: string, reason: string) {
    if (!extendingObligation) return;
    submitting = true;
    modalError = '';
    try {
      await extendObligation(extendingObligation.id, newDueDate, reason);
      extendingObligation = null;
      await loadObligations(obOffset, activeFilter);
    } catch (err) {
      modalError = err instanceof Error ? err.message : 'Unable to extend due date.';
    } finally {
      submitting = false;
    }
  }

  async function handleVoidConfirm() {
    if (!voidingTx) return;
    submitting = true;
    errorMessage = '';
    try {
      await voidTransaction(voidingTx.id, voidReason.trim());
      voidingTx = null;
      voidReason = '';
      await loadTransactions(txOffset);
    } catch (err) {
      errorMessage = err instanceof Error ? err.message : 'Unable to void transaction.';
    } finally {
      submitting = false;
    }
  }

  const obEmptyLabel = $derived(
    activeFilter === 'all' ? 'No payment obligations yet' : `No ${activeFilter.replace('_', ' ')} payments`
  );
</script>

<div class="space-y-6">
  <header class="flex flex-wrap items-start justify-between gap-3">
    <div>
      <h1 class="text-xl font-semibold tracking-tight">Payments</h1>
      <p class="mt-1 text-sm pv-muted">Expected obligations, received payments, partial allocations, and extensions.</p>
    </div>
    <div class="flex flex-wrap items-center gap-2">
      <button
        type="button"
        class="btn btn-sm btn-outline border pv-divider"
        disabled={clients.length === 0}
        onclick={() => {
          modalError = '';
          showAgreementModal = true;
        }}
      >
        New agreement
      </button>
      <button
        type="button"
        class="btn btn-sm btn-primary"
        disabled={clients.length === 0}
        onclick={() => {
          modalError = '';
          showObligationModal = true;
        }}
      >
        New obligation
      </button>
    </div>
  </header>

  {#if clients.length === 0 && !loading}
    <div class="rounded-md border border-warning/40 bg-warning/10 px-4 py-2.5 text-xs text-warning">
      Add an active client on the Clients page before creating agreements or expected payments.
    </div>
  {/if}

  {#if errorMessage}
    <div role="alert" class="rounded-md border border-error/40 bg-error/10 px-4 py-3 text-sm text-error">
      {errorMessage}
    </div>
  {/if}

  <div class="flex flex-wrap items-center justify-between gap-3">
    <div role="tablist" aria-label="Payments view" class="inline-flex rounded-md border pv-divider bg-base-100 p-0.5">
      <button
        type="button"
        role="tab"
        aria-selected={view === 'obligations'}
        class="rounded px-3 py-1 text-xs font-medium transition-colors {view === 'obligations' ? 'bg-base-300 text-base-content' : 'pv-muted hover:text-base-content'}"
        onclick={() => switchView('obligations')}
      >
        Obligations
      </button>
      <button
        type="button"
        role="tab"
        aria-selected={view === 'transactions'}
        class="rounded px-3 py-1 text-xs font-medium transition-colors {view === 'transactions' ? 'bg-base-300 text-base-content' : 'pv-muted hover:text-base-content'}"
        onclick={() => switchView('transactions')}
      >
        Transactions
      </button>
    </div>

    {#if view === 'obligations'}
      <div role="tablist" aria-label="Payment filter" class="inline-flex flex-wrap gap-1">
        {#each filters as filter}
          <button
            type="button"
            role="tab"
            aria-selected={activeFilter === filter.id}
            class="rounded-md px-2.5 py-1 text-xs font-medium transition-colors {activeFilter === filter.id
              ? 'bg-base-300 text-base-content'
              : 'pv-muted hover:text-base-content'}"
            onclick={() => selectFilter(filter.id)}
          >
            {filter.label}
          </button>
        {/each}
      </div>
    {/if}
  </div>

  {#if view === 'obligations'}
    <section aria-label="Obligations list" class="pv-panel overflow-hidden">
      {#if loading && obligations.length === 0}
        <div class="px-5 py-10 text-center text-sm pv-muted">Loading obligations...</div>
      {:else if obligations.length === 0}
        <div class="px-5 py-12 text-center">
          <p class="text-sm font-medium">{obEmptyLabel}</p>
          <p class="mt-1 text-sm pv-muted">
            Create an agreement or manual obligation to track expected payments and due dates.
          </p>
        </div>
      {:else}
        <div class="overflow-x-auto">
          <table class="w-full text-left text-sm">
            <thead class="border-b pv-divider bg-base-200/40 text-xs font-medium pv-muted">
              <tr>
                <th class="px-4 py-3">Client / Item</th>
                <th class="px-4 py-3">Due date</th>
                <th class="px-4 py-3 text-right">Amount</th>
                <th class="px-4 py-3 text-right">Outstanding</th>
                <th class="px-4 py-3">Status</th>
                <th class="px-4 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody class="divide-y pv-divider">
              {#each obligations as item (item.id)}
                <tr class="hover:bg-base-200/50">
                  <td class="px-4 py-3">
                    <p class="font-medium">{item.clientName}</p>
                    <p class="text-xs pv-muted">
                      {item.title}
                      {#if item.extensionCount > 0}
                        · Orig {item.originalDueDate} ({item.extensionCount} ext)
                      {/if}
                    </p>
                  </td>
                  <td class="px-4 py-3 tabular-nums text-xs">{item.dueDate}</td>
                  <td class="px-4 py-3 text-right tabular-nums">{formatINR(item.amountPaise)}</td>
                  <td class="px-4 py-3 text-right font-medium tabular-nums">{formatINR(item.outstandingPaise)}</td>
                  <td class="px-4 py-3">
                    <span class="inline-flex items-center rounded-full border px-2 py-0.5 text-xs font-medium {statusBadge(item).cls}">
                      {statusBadge(item).label}
                    </span>
                  </td>
                  <td class="px-4 py-3 text-right">
                    {#if item.status === 'pending' || item.status === 'partial'}
                      <div class="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          class="btn btn-xs btn-primary"
                          onclick={() => {
                            modalError = '';
                            payingObligation = item;
                          }}
                        >
                          Record
                        </button>
                        <button
                          type="button"
                          class="btn btn-xs btn-outline border pv-divider"
                          onclick={() => {
                            modalError = '';
                            extendingObligation = item;
                          }}
                        >
                          Extend
                        </button>
                      </div>
                    {:else}
                      <span class="text-xs pv-muted">—</span>
                    {/if}
                  </td>
                </tr>
              {/each}
            </tbody>
          </table>
        </div>

        <div class="flex items-center justify-between border-t pv-divider px-4 py-3 text-xs pv-muted">
          <span class="tabular-nums">Showing {obOffset + 1}–{Math.min(obOffset + obligations.length, obTotal)} of {obTotal}</span>
          <div class="flex items-center gap-2">
            <button type="button" class="btn btn-xs btn-outline border pv-divider" disabled={obOffset === 0} onclick={() => loadObligations(Math.max(0, obOffset - PAGE_LIMIT))}>Previous</button>
            <button type="button" class="btn btn-xs btn-outline border pv-divider" disabled={obOffset + PAGE_LIMIT >= obTotal} onclick={() => loadObligations(obOffset + PAGE_LIMIT)}>Next</button>
          </div>
        </div>
      {/if}
    </section>
  {:else}
    <section aria-label="Transactions list" class="pv-panel overflow-hidden">
      {#if voidingTx}
        <div role="alertdialog" class="border-b border-warning/40 bg-warning/5 px-5 py-4">
          <p class="text-sm font-semibold">Void payment of {formatINR(voidingTx.amountPaise)} from {voidingTx.clientName}?</p>
          <p class="mt-1 text-xs pv-muted">The transaction stays in history as voided, and linked obligations recalculate automatically.</p>
          <div class="mt-3 flex flex-wrap items-center gap-2">
            <input type="text" class="input input-sm border pv-divider bg-base-200" placeholder="Reason (optional)" bind:value={voidReason} />
            <button type="button" class="btn btn-sm btn-warning" disabled={submitting} onclick={handleVoidConfirm}>Confirm void</button>
            <button type="button" class="btn btn-sm btn-ghost" onclick={() => { voidingTx = null; voidReason = ''; }}>Cancel</button>
          </div>
        </div>
      {/if}

      {#if loading && transactions.length === 0}
        <div class="px-5 py-10 text-center text-sm pv-muted">Loading transactions...</div>
      {:else if transactions.length === 0}
        <div class="px-5 py-12 text-center">
          <p class="text-sm font-medium">No payments recorded yet</p>
          <p class="mt-1 text-sm pv-muted">Recorded payments appear here and keep a full audit trail even if voided.</p>
        </div>
      {:else}
        <div class="overflow-x-auto">
          <table class="w-full text-left text-sm">
            <thead class="border-b pv-divider bg-base-200/40 text-xs font-medium pv-muted">
              <tr>
                <th class="px-4 py-3">Client</th>
                <th class="px-4 py-3">Paid on</th>
                <th class="px-4 py-3">Method</th>
                <th class="px-4 py-3">Reference</th>
                <th class="px-4 py-3 text-right">Amount</th>
                <th class="px-4 py-3">Status</th>
                <th class="px-4 py-3 text-right">Action</th>
              </tr>
            </thead>
            <tbody class="divide-y pv-divider">
              {#each transactions as tx (tx.id)}
                <tr class="hover:bg-base-200/50">
                  <td class="px-4 py-3 font-medium">{tx.clientName}</td>
                  <td class="px-4 py-3 tabular-nums text-xs">{tx.paidOn}</td>
                  <td class="px-4 py-3 text-xs pv-muted">{PAYMENT_METHOD_LABELS[tx.method] ?? tx.method}</td>
                  <td class="px-4 py-3 text-xs pv-muted">{tx.reference || '—'}</td>
                  <td class="px-4 py-3 text-right font-medium tabular-nums {tx.status === 'voided' ? 'pv-muted line-through' : ''}">{formatINR(tx.amountPaise)}</td>
                  <td class="px-4 py-3">
                    <span class="inline-flex items-center rounded-full border px-2 py-0.5 text-xs font-medium {tx.status === 'voided' ? 'pv-divider bg-base-200 pv-muted' : 'border-success/40 bg-success/10 text-success'}">
                      {tx.status === 'voided' ? 'Voided' : 'Recorded'}
                    </span>
                  </td>
                  <td class="px-4 py-3 text-right">
                    {#if tx.status === 'recorded'}
                      <button type="button" class="btn btn-xs btn-outline border pv-divider" onclick={() => { voidingTx = tx; voidReason = ''; }}>
                        Void
                      </button>
                    {:else}
                      <span class="text-xs pv-muted">{tx.voidReason || '—'}</span>
                    {/if}
                  </td>
                </tr>
              {/each}
            </tbody>
          </table>
        </div>

        <div class="flex items-center justify-between border-t pv-divider px-4 py-3 text-xs pv-muted">
          <span class="tabular-nums">Showing {txOffset + 1}–{Math.min(txOffset + transactions.length, txTotal)} of {txTotal}</span>
          <div class="flex items-center gap-2">
            <button type="button" class="btn btn-xs btn-outline border pv-divider" disabled={txOffset === 0} onclick={() => loadTransactions(Math.max(0, txOffset - PAGE_LIMIT))}>Previous</button>
            <button type="button" class="btn btn-xs btn-outline border pv-divider" disabled={txOffset + PAGE_LIMIT >= txTotal} onclick={() => loadTransactions(txOffset + PAGE_LIMIT)}>Next</button>
          </div>
        </div>
      {/if}
    </section>
  {/if}
</div>

{#if showObligationModal}
  <ObligationForm {clients} {submitting} serverError={modalError} onSave={handleCreateObligation} onCancel={() => (showObligationModal = false)} />
{/if}

{#if showAgreementModal}
  <AgreementForm {clients} {submitting} serverError={modalError} onSave={handleCreateAgreement} onCancel={() => (showAgreementModal = false)} />
{/if}

{#if payingObligation}
  <RecordPaymentModal obligation={payingObligation} {submitting} serverError={modalError} onSave={handleRecordPayment} onCancel={() => (payingObligation = null)} />
{/if}

{#if extendingObligation}
  <ExtendModal obligation={extendingObligation} {submitting} serverError={modalError} onSave={handleExtend} onCancel={() => (extendingObligation = null)} />
{/if}
