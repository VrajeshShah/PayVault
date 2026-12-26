<script lang="ts">
  import type {
    Client,
    ExtendClientInput,
    Obligation,
    UnblockClientInput,
    UnblockPaymentMethod
  } from '../../lib/api';
  import {
    formatDate,
    formatINR,
    PAYMENT_METHOD_LABELS,
    todayISO,
    UNBLOCK_PAYMENT_METHODS,
    validateUnblockReference
  } from '../../lib/format';

  interface Props {
    client: Client;
    openObligations: Obligation[];
    expectedOpenCount?: number;
    initialMode?: 'pay' | 'extend';
    submitting: boolean;
    serverError: string;
    onUnblock: (input: UnblockClientInput) => Promise<void>;
    onExtend: (input: ExtendClientInput) => Promise<void>;
    onClearError?: () => void;
    onCancel: () => void;
  }

  let {
    client,
    openObligations,
    expectedOpenCount,
    initialMode = 'pay',
    submitting,
    serverError,
    onUnblock,
    onExtend,
    onClearError,
    onCancel
  }: Props = $props();

  function addDays(iso: string, days: number): string {
    const [y, m, d] = iso.split('-').map(Number);
    const utc = Date.UTC(y, m - 1, d + days);
    return new Date(utc).toISOString().slice(0, 10);
  }

  const isIncompleteOpenList = $derived(
    (expectedOpenCount ?? openObligations.length) > openObligations.length
  );
  const totalOpenCount = $derived(Math.max(expectedOpenCount ?? 0, openObligations.length));
  const latestDueDate = $derived(
    openObligations.reduce((max, ob) => (ob.dueDate > max ? ob.dueDate : max), '')
  );
  const totalMissingPaise = $derived(
    openObligations.reduce((sum, ob) => sum + ob.outstandingPaise, 0)
  );
  const defaultExtendDate = $derived.by(() => {
    const today = todayISO();
    const base = latestDueDate > today ? latestDueDate : today;
    return addDays(base, 7);
  });

  let mode = $state<'pay' | 'extend'>('pay');
  let method = $state<UnblockPaymentMethod>('upi');
  let reference = $state('');
  let paidOn = $state(todayISO());
  let notes = $state('');
  let newDueDate = $state('');
  let extendReason = $state('');
  let validationError = $state('');
  let initialized = false;

  $effect(() => {
    if (initialized) return;
    initialized = true;
    mode = initialMode;
    newDueDate = defaultExtendDate;
  });

  function handleMethodChange(event: Event) {
    const next = (event.currentTarget as HTMLSelectElement).value as UnblockPaymentMethod;
    method = next;
    validationError = '';
    if (next === 'cash') {
      reference = '';
    }
  }

  function switchMode(next: 'pay' | 'extend') {
    mode = next;
    validationError = '';
    onClearError?.();
    if (next === 'extend' && !newDueDate) {
      newDueDate = defaultExtendDate;
    }
  }

  async function handlePaySubmit(event: SubmitEvent) {
    event.preventDefault();
    validationError = '';
    if (submitting || isIncompleteOpenList) return;

    if (openObligations.length === 0) {
      await onUnblock({});
      return;
    }

    const refCheck = validateUnblockReference(method, method === 'cash' ? '' : reference);
    if (refCheck.error) {
      validationError = refCheck.error;
      return;
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(paidOn)) {
      validationError = 'Select a valid payment date.';
      return;
    }

    await onUnblock({
      payment: {
        method,
        reference: refCheck.value,
        paidOn,
        notes: notes.trim()
      }
    });
  }

  async function handleExtendSubmit(event: SubmitEvent) {
    event.preventDefault();
    validationError = '';
    if (submitting) return;

    if (!/^\d{4}-\d{2}-\d{2}$/.test(newDueDate)) {
      validationError = 'Select a valid new due date.';
      return;
    }
    if (latestDueDate !== '' && newDueDate <= latestDueDate) {
      validationError = `New due date must be later than ${formatDate(latestDueDate)}.`;
      return;
    }

    await onExtend({
      newDueDate,
      reason: extendReason.trim()
    });
  }
</script>

<div class="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4" role="presentation">
  <div role="dialog" aria-modal="true" aria-labelledby="unblock-client-title" class="pv-panel w-full max-w-lg shadow-2xl">
    <div class="border-b pv-divider px-5 py-4">
      <h2 id="unblock-client-title" class="text-base font-semibold">Unblock {client.name}</h2>
      <p class="mt-1 text-xs pv-muted">
        {#if openObligations.length > 0 || isIncompleteOpenList}
          These payments are missing. Please pay via UPI, Cash, Bank transfer, or Other only.
        {:else}
          All pending payments are settled. You can unblock this client now.
        {/if}
      </p>
    </div>

    <div class="space-y-4 px-5 py-4">
      {#if isIncompleteOpenList}
        <div role="alert" class="rounded-md border border-warning/40 bg-warning/10 px-3 py-2 text-xs text-warning">
          Showing {openObligations.length} of {totalOpenCount} pending payments. Cannot settle all in one batch until the full pending list is loaded; pay obligations individually from the Payments list.
        </div>
      {/if}
      {#if openObligations.length > 0}
        <div class="rounded-md border pv-divider bg-base-200/60">
          <div class="flex items-center justify-between border-b pv-divider px-3 py-2 text-xs font-medium uppercase tracking-wide pv-muted">
            <span>Missing payments ({openObligations.length})</span>
            <span class="tabular-nums text-base-content">Total {formatINR(totalMissingPaise)}</span>
          </div>
          <ul class="max-h-40 divide-y pv-divider overflow-y-auto text-xs">
            {#each openObligations as ob (ob.id)}
              <li class="flex items-center justify-between gap-2 px-3 py-2">
                <div class="min-w-0">
                  <p class="truncate font-medium text-base-content">{ob.title}</p>
                  <p class="pv-muted tabular-nums">Due {formatDate(ob.dueDate)}</p>
                </div>
                <span class="shrink-0 font-semibold tabular-nums">{formatINR(ob.outstandingPaise)}</span>
              </li>
            {/each}
          </ul>
        </div>
      {/if}

      <div role="tablist" aria-label="Unblock action" class="inline-flex rounded-md border pv-divider bg-base-100 p-0.5">
        <button
          type="button"
          role="tab"
          aria-selected={mode === 'pay'}
          class="rounded px-3 py-1 text-xs font-medium transition-colors {mode === 'pay'
            ? 'bg-base-300 text-base-content'
            : 'pv-muted hover:text-base-content'}"
          onclick={() => switchMode('pay')}
          disabled={submitting}
        >
          Pay &amp; Unblock
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={mode === 'extend'}
          class="rounded px-3 py-1 text-xs font-medium transition-colors {mode === 'extend'
            ? 'bg-base-300 text-base-content'
            : 'pv-muted hover:text-base-content'}"
          onclick={() => switchMode('extend')}
          disabled={submitting}
        >
          Extend &amp; Unblock
        </button>
      </div>

      {#if serverError || validationError}
        <div role="alert" class="rounded-md border border-error/40 bg-error/10 px-3 py-2 text-xs text-error">
          {validationError || serverError}
        </div>
      {/if}

      {#if mode === 'pay'}
        <form class="space-y-3.5" onsubmit={handlePaySubmit} novalidate>
          {#if openObligations.length > 0}
            <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label for="unblock-method" class="block text-xs font-medium">Payment method *</label>
                <select
                  id="unblock-method"
                  class="select select-sm mt-1 w-full border pv-divider bg-base-200"
                  value={method}
                  onchange={handleMethodChange}
                  disabled={submitting}
                >
                  {#each UNBLOCK_PAYMENT_METHODS as m}
                    <option value={m}>{PAYMENT_METHOD_LABELS[m]}</option>
                  {/each}
                </select>
              </div>
              <div>
                <label for="unblock-paid-on" class="block text-xs font-medium">Paid on *</label>
                <input
                  id="unblock-paid-on"
                  type="date"
                  class="input input-sm mt-1 w-full border pv-divider bg-base-200 tabular-nums"
                  bind:value={paidOn}
                  disabled={submitting}
                />
              </div>
            </div>

            <div>
              <label for="unblock-reference" class="block text-xs font-medium">
                Reference number {method === 'cash' ? '' : '*'}
              </label>
              <input
                id="unblock-reference"
                type="text"
                class="input input-sm mt-1 w-full border pv-divider bg-base-200"
                placeholder={method === 'cash' ? 'Not required for Cash' : 'Enter UTR / transaction reference'}
                bind:value={reference}
                disabled={submitting || method === 'cash'}
              />
              {#if method === 'cash'}
                <p class="mt-1 text-xs pv-muted">Not required for Cash.</p>
              {/if}
            </div>

            <div>
              <label for="unblock-notes" class="block text-xs font-medium">Notes</label>
              <textarea
                id="unblock-notes"
                rows="2"
                class="textarea textarea-sm mt-1 w-full border pv-divider bg-base-200"
                bind:value={notes}
                disabled={submitting}
              ></textarea>
            </div>
          {/if}

          <div class="flex flex-wrap items-center justify-end gap-2 pt-1">
            <button type="button" class="btn btn-sm btn-ghost" onclick={onCancel} disabled={submitting}>Cancel</button>
            <button type="submit" class="btn btn-sm btn-primary" disabled={submitting || isIncompleteOpenList}>
              {#if submitting}
                Saving...
              {:else if openObligations.length > 0}
                Mark paid &amp; Unblock
              {:else}
                Unblock client
              {/if}
            </button>
          </div>
        </form>
      {:else}
        <form class="space-y-3.5" onsubmit={handleExtendSubmit} novalidate>
          <p class="text-xs pv-muted">
            Extends the due date on all pending payments without marking them paid, and unblocks {client.name}.
            {#if latestDueDate}
              Must be after <span class="tabular-nums font-medium text-base-content">{formatDate(latestDueDate)}</span>.
            {/if}
          </p>

          <div>
            <label for="unblock-extend-date" class="block text-xs font-medium">New due date *</label>
            <input
              id="unblock-extend-date"
              type="date"
              class="input input-sm mt-1 w-full border pv-divider bg-base-200 tabular-nums"
              bind:value={newDueDate}
              disabled={submitting}
            />
          </div>

          <div>
            <label for="unblock-extend-reason" class="block text-xs font-medium">Reason</label>
            <input
              id="unblock-extend-reason"
              type="text"
              class="input input-sm mt-1 w-full border pv-divider bg-base-200"
              placeholder="Optional grace period note"
              bind:value={extendReason}
              disabled={submitting}
            />
          </div>

          <div class="flex justify-end gap-2 pt-1">
            <button type="button" class="btn btn-sm btn-ghost" onclick={onCancel} disabled={submitting}>Cancel</button>
            <button type="submit" class="btn btn-sm btn-warning" disabled={submitting}>
              {submitting ? 'Saving...' : 'Extend & Unblock'}
            </button>
          </div>
        </form>
      {/if}
    </div>
  </div>
</div>
