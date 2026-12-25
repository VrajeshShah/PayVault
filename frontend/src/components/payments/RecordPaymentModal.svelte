<script lang="ts">
  import type { Obligation, PaymentMethod, RecordPaymentInput } from '../../lib/api';
  import { formatINR, paiseToInputString, parseRupeesToPaise, PAYMENT_METHOD_LABELS, todayISO } from '../../lib/format';

  interface Props {
    obligation: Obligation;
    submitting: boolean;
    serverError: string;
    onSave: (input: RecordPaymentInput) => Promise<void>;
    onCancel: () => void;
  }

  let { obligation, submitting, serverError, onSave, onCancel }: Props = $props();

  let amount = $state('');
  let method = $state<PaymentMethod>('upi');
  let paidOn = $state(todayISO());
  let reference = $state('');
  let notes = $state('');
  let validationError = $state('');
  let initialized = false;

  const methods: PaymentMethod[] = ['upi', 'bank_transfer', 'cash', 'card', 'other'];

  $effect(() => {
    if (initialized) return;
    initialized = true;
    amount = paiseToInputString(obligation.outstandingPaise);
  });

  async function handleSubmit(event: SubmitEvent) {
    event.preventDefault();
    validationError = '';
    if (submitting) return;
    const paise = parseRupeesToPaise(amount);
    if (paise === null) {
      validationError = 'Enter a valid positive INR amount.';
      return;
    }
    if (paise > obligation.outstandingPaise) {
      validationError = `Amount cannot exceed outstanding ${formatINR(obligation.outstandingPaise)}.`;
      return;
    }
    await onSave({
      clientId: obligation.clientId,
      amountPaise: paise,
      method,
      paidOn,
      reference: reference.trim(),
      notes: notes.trim(),
      allocations: [{ obligationId: obligation.id, amountPaise: paise }]
    });
  }
</script>

<div class="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4" role="presentation">
  <div role="dialog" aria-modal="true" aria-labelledby="record-pay-title" class="pv-panel w-full max-w-md shadow-2xl">
    <div class="border-b pv-divider px-5 py-4">
      <h2 id="record-pay-title" class="text-[15px] font-semibold">Record payment</h2>
      <p class="mt-0.5 text-xs pv-muted">
        {obligation.title} · {obligation.clientName} · Due {formatINR(obligation.outstandingPaise)}
      </p>
    </div>

    <form class="space-y-3.5 px-5 py-4" onsubmit={handleSubmit} novalidate>
      {#if serverError || validationError}
        <div role="alert" class="rounded-md border border-error/40 bg-error/10 px-3 py-2 text-xs text-error">
          {validationError || serverError}
        </div>
      {/if}

      <div class="grid grid-cols-2 gap-3">
        <div>
          <label for="pay-amount" class="block text-xs font-medium">Amount received (INR) *</label>
          <input id="pay-amount" type="text" inputmode="decimal" class="input input-sm mt-1 w-full border pv-divider bg-base-200 tabular-nums" bind:value={amount} disabled={submitting} />
        </div>
        <div>
          <label for="pay-date" class="block text-xs font-medium">Paid on *</label>
          <input id="pay-date" type="date" class="input input-sm mt-1 w-full border pv-divider bg-base-200 tabular-nums" bind:value={paidOn} disabled={submitting} />
        </div>
      </div>

      <div class="grid grid-cols-2 gap-3">
        <div>
          <label for="pay-method" class="block text-xs font-medium">Method *</label>
          <select id="pay-method" class="select select-sm mt-1 w-full border pv-divider bg-base-200" bind:value={method} disabled={submitting}>
            {#each methods as m}
              <option value={m}>{PAYMENT_METHOD_LABELS[m]}</option>
            {/each}
          </select>
        </div>
        <div>
          <label for="pay-ref" class="block text-xs font-medium">Reference / UTR</label>
          <input id="pay-ref" type="text" class="input input-sm mt-1 w-full border pv-divider bg-base-200" placeholder="Optional" bind:value={reference} disabled={submitting} />
        </div>
      </div>

      <div>
        <label for="pay-notes" class="block text-xs font-medium">Notes</label>
        <textarea id="pay-notes" rows="2" class="textarea textarea-sm mt-1 w-full border pv-divider bg-base-200" bind:value={notes} disabled={submitting}></textarea>
      </div>

      <div class="flex justify-end gap-2 pt-2">
        <button type="button" class="btn btn-sm btn-ghost" onclick={onCancel} disabled={submitting}>Cancel</button>
        <button type="submit" class="btn btn-sm btn-primary" disabled={submitting}>
          {submitting ? 'Saving...' : 'Mark paid'}
        </button>
      </div>
    </form>
  </div>
</div>
