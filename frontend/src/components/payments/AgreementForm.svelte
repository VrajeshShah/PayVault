<script lang="ts">
  import type { AgreementInput, BillingInterval, Client } from '../../lib/api';
  import { BILLING_INTERVAL_LABELS, parseRupeesToPaise, todayISO } from '../../lib/format';

  interface Props {
    clients: Client[];
    submitting: boolean;
    serverError: string;
    onSave: (input: AgreementInput) => Promise<void>;
    onCancel: () => void;
  }

  let { clients, submitting, serverError, onSave, onCancel }: Props = $props();

  let clientId = $state('');
  let title = $state('');
  let amount = $state('');
  let billingInterval = $state<BillingInterval>('monthly');
  let intervalDays = $state('30');
  let startDate = $state(todayISO());
  let generateCount = $state('3');
  let notes = $state('');
  let validationError = $state('');

  const intervals: BillingInterval[] = [
    'one_time',
    'weekly',
    'monthly',
    'quarterly',
    'every_4_months',
    'yearly',
    'custom'
  ];

  $effect(() => {
    if (!clientId && clients.length > 0) {
      clientId = clients[0].id;
    }
  });

  async function handleSubmit(event: SubmitEvent) {
    event.preventDefault();
    validationError = '';
    if (submitting) return;
    if (!clientId) {
      validationError = 'Select a client.';
      return;
    }
    if (!title.trim()) {
      validationError = 'Agreement title is required.';
      return;
    }
    const paise = parseRupeesToPaise(amount);
    if (paise === null) {
      validationError = 'Enter a valid positive amount in INR (up to 2 decimals).';
      return;
    }
    let customDays: number | null = null;
    if (billingInterval === 'custom') {
      const parsedDays = Number(intervalDays);
      if (!Number.isInteger(parsedDays) || parsedDays <= 0 || parsedDays > 3650) {
        validationError = 'Enter custom interval days between 1 and 3650.';
        return;
      }
      customDays = parsedDays;
    }
    const count = billingInterval === 'one_time' ? 1 : Number(generateCount);
    if (!Number.isInteger(count) || count < 1 || count > 24) {
      validationError = 'Generate between 1 and 24 initial obligations.';
      return;
    }
    await onSave({
      clientId,
      title: title.trim(),
      amountPaise: paise,
      billingInterval,
      intervalDays: customDays,
      startDate,
      generateCount: count,
      notes: notes.trim()
    });
  }
</script>

<div class="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" role="presentation">
  <div role="dialog" aria-modal="true" aria-labelledby="agreement-form-title" class="pv-panel w-full max-w-md shadow-xl">
    <div class="border-b pv-divider px-5 py-4">
      <h2 id="agreement-form-title" class="text-base font-semibold">New billing agreement</h2>
      <p class="mt-0.5 text-xs pv-muted">Define recurring terms and generate initial expected payments.</p>
    </div>

    <form class="space-y-3.5 px-5 py-4" onsubmit={handleSubmit} novalidate>
      {#if serverError || validationError}
        <div role="alert" class="rounded-md border border-error/40 bg-error/10 px-3 py-2 text-xs text-error">
          {validationError || serverError}
        </div>
      {/if}

      <div>
        <label for="ag-client" class="block text-xs font-medium">Client *</label>
        <select id="ag-client" class="select select-sm mt-1 w-full border pv-divider bg-base-200" bind:value={clientId} disabled={submitting}>
          {#each clients as c (c.id)}
            <option value={c.id}>{c.name}</option>
          {/each}
        </select>
      </div>

      <div>
        <label for="ag-title" class="block text-xs font-medium">Title *</label>
        <input id="ag-title" type="text" class="input input-sm mt-1 w-full border pv-divider bg-base-200" placeholder="e.g. Monthly Retainer" bind:value={title} disabled={submitting} />
      </div>

      <div class="grid grid-cols-2 gap-3">
        <div>
          <label for="ag-amount" class="block text-xs font-medium">Amount (INR) *</label>
          <input id="ag-amount" type="text" inputmode="decimal" class="input input-sm mt-1 w-full border pv-divider bg-base-200 tabular-nums" placeholder="25000.00" bind:value={amount} disabled={submitting} />
        </div>
        <div>
          <label for="ag-interval" class="block text-xs font-medium">Schedule *</label>
          <select id="ag-interval" class="select select-sm mt-1 w-full border pv-divider bg-base-200" bind:value={billingInterval} disabled={submitting}>
            {#each intervals as item}
              <option value={item}>{BILLING_INTERVAL_LABELS[item]}</option>
            {/each}
          </select>
        </div>
      </div>

      {#if billingInterval === 'custom'}
        <div>
          <label for="ag-days" class="block text-xs font-medium">Every N days *</label>
          <input id="ag-days" type="number" min="1" max="3650" class="input input-sm mt-1 w-full border pv-divider bg-base-200 tabular-nums" bind:value={intervalDays} disabled={submitting} />
        </div>
      {/if}

      <div class="grid grid-cols-2 gap-3">
        <div>
          <label for="ag-start" class="block text-xs font-medium">First due date *</label>
          <input id="ag-start" type="date" class="input input-sm mt-1 w-full border pv-divider bg-base-200 tabular-nums" bind:value={startDate} disabled={submitting} />
        </div>
        {#if billingInterval !== 'one_time'}
          <div>
            <label for="ag-count" class="block text-xs font-medium">Generate count</label>
            <input id="ag-count" type="number" min="1" max="24" class="input input-sm mt-1 w-full border pv-divider bg-base-200 tabular-nums" bind:value={generateCount} disabled={submitting} />
          </div>
        {/if}
      </div>

      <div>
        <label for="ag-notes" class="block text-xs font-medium">Notes</label>
        <textarea id="ag-notes" rows="2" class="textarea textarea-sm mt-1 w-full border pv-divider bg-base-200" bind:value={notes} disabled={submitting}></textarea>
      </div>

      <div class="flex justify-end gap-2 pt-2">
        <button type="button" class="btn btn-sm btn-ghost" onclick={onCancel} disabled={submitting}>Cancel</button>
        <button type="submit" class="btn btn-sm btn-primary" disabled={submitting}>
          {submitting ? 'Creating...' : 'Create agreement'}
        </button>
      </div>
    </form>
  </div>
</div>
