<script lang="ts">
  import type {
    Client,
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
    submitting: boolean;
    serverError: string;
    onUnblock: (input: UnblockClientInput) => Promise<void>;
    onCancel: () => void;
  }

  let {
    client,
    openObligations,
    expectedOpenCount,
    submitting,
    serverError,
    onUnblock,
    onCancel
  }: Props = $props();

  const isIncompleteOpenList = $derived(
    (expectedOpenCount ?? openObligations.length) > openObligations.length
  );
  const totalOpenCount = $derived(Math.max(expectedOpenCount ?? 0, openObligations.length));
  const totalDuePaise = $derived(
    openObligations.reduce((sum, ob) => sum + ob.outstandingPaise, 0)
  );

  let method = $state<UnblockPaymentMethod>('upi');
  let reference = $state('');
  let paidOn = $state(todayISO());
  let notes = $state('');
  let validationError = $state('');

  function handleMethodChange(event: Event) {
    const next = (event.currentTarget as HTMLSelectElement).value as UnblockPaymentMethod;
    method = next;
    validationError = '';
    if (next === 'cash') {
      reference = '';
    }
  }

  async function handleSubmit(event: SubmitEvent) {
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
</script>

<div class="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4" role="presentation">
  <div
    role="dialog"
    aria-modal="true"
    aria-labelledby="unblock-client-title"
    class="pv-panel flex max-h-full w-full max-w-lg flex-col border-error/50 shadow-2xl"
  >
    <div class="border-b border-error/40 bg-error/10 px-5 py-4">
      <h2 id="unblock-client-title" class="text-base font-semibold text-error">
        System Notice — Access Suspended
      </h2>
      <p class="mt-1 text-xs font-medium text-base-content">{client.name}</p>
      <p class="mt-1 text-xs text-base-content/90">
        {#if openObligations.length > 0 || isIncompleteOpenList}
          Access for this account has been suspended by PayVault System due to pending payment(s). Please clear the full amount due via UPI, Cash, Bank transfer, or Other only (transaction reference required for UPI, Bank transfer, and Other; not required for Cash).
        {:else}
          All pending payments are settled. Access can now be restored.
        {/if}
      </p>
    </div>

    <div class="flex-1 space-y-4 overflow-y-auto px-5 py-4">
      {#if isIncompleteOpenList}
        <div role="alert" class="rounded-md border border-error/40 bg-error/10 px-3 py-2 text-xs text-error">
          Showing {openObligations.length} of {totalOpenCount} pending payments. Cannot settle all in one batch until the full pending list is loaded; pay obligations individually from the Payments list.
        </div>
      {/if}

      {#if openObligations.length > 0}
        <div class="rounded-md border border-error/30 bg-error/5">
          <div class="flex items-center justify-between border-b border-error/30 px-3 py-2 text-xs font-medium">
            <span class="uppercase tracking-wide text-error">Pending payments ({openObligations.length})</span>
            <span class="text-sm font-bold tabular-nums text-error">Total Due {formatINR(totalDuePaise)}</span>
          </div>
          <ul class="max-h-40 divide-y divide-error/20 overflow-y-auto text-xs">
            {#each openObligations as ob (ob.id)}
              <li class="flex items-center justify-between gap-2 px-3 py-2">
                <div class="min-w-0">
                  <p class="truncate font-medium text-base-content">{ob.title}</p>
                  <p class="pv-muted tabular-nums">Due {formatDate(ob.dueDate)}</p>
                </div>
                <span class="shrink-0 font-semibold tabular-nums text-error">{formatINR(ob.outstandingPaise)}</span>
              </li>
            {/each}
          </ul>
        </div>
      {/if}

      {#if serverError || validationError}
        <div role="alert" class="rounded-md border border-error/40 bg-error/10 px-3 py-2 text-xs text-error">
          {validationError || serverError}
        </div>
      {/if}

      <form class="space-y-3.5" onsubmit={handleSubmit} novalidate>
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
                {#each UNBLOCK_PAYMENT_METHODS as m (m)}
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
          <button type="submit" class="btn btn-sm btn-error" disabled={submitting || isIncompleteOpenList}>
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
    </div>
  </div>
</div>
