<script lang="ts">
  import type { Client, ObligationInput } from '../../lib/api';
  import { parseRupeesToPaise, todayISO } from '../../lib/format';

  interface Props {
    clients: Client[];
    submitting: boolean;
    serverError: string;
    onSave: (input: ObligationInput) => Promise<void>;
    onCancel: () => void;
  }

  let { clients, submitting, serverError, onSave, onCancel }: Props = $props();

  let clientId = $state('');
  let title = $state('');
  let amount = $state('');
  let dueDate = $state(todayISO());
  let notes = $state('');
  let validationError = $state('');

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
      validationError = 'Title is required.';
      return;
    }
    const paise = parseRupeesToPaise(amount);
    if (paise === null) {
      validationError = 'Enter a valid positive amount in INR (up to 2 decimals).';
      return;
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dueDate)) {
      validationError = 'Select a valid due date.';
      return;
    }
    await onSave({
      clientId,
      title: title.trim(),
      amountPaise: paise,
      dueDate,
      notes: notes.trim()
    });
  }
</script>

<div class="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" role="presentation">
  <div role="dialog" aria-modal="true" aria-labelledby="obligation-form-title" class="pv-panel w-full max-w-md shadow-xl">
    <div class="border-b pv-divider px-5 py-4">
      <h2 id="obligation-form-title" class="text-base font-semibold">New payment obligation</h2>
      <p class="mt-0.5 text-xs pv-muted">Record an expected one-off payment from a client.</p>
    </div>

    <form class="space-y-3.5 px-5 py-4" onsubmit={handleSubmit} novalidate>
      {#if serverError || validationError}
        <div role="alert" class="rounded-md border border-error/40 bg-error/10 px-3 py-2 text-xs text-error">
          {validationError || serverError}
        </div>
      {/if}

      <div>
        <label for="ob-client" class="block text-xs font-medium">Client *</label>
        <select id="ob-client" class="select select-sm mt-1 w-full border pv-divider bg-base-200" bind:value={clientId} disabled={submitting}>
          {#each clients as c (c.id)}
            <option value={c.id}>{c.name}</option>
          {/each}
        </select>
      </div>

      <div>
        <label for="ob-title" class="block text-xs font-medium">Title *</label>
        <input id="ob-title" type="text" class="input input-sm mt-1 w-full border pv-divider bg-base-200" placeholder="e.g. December Retainer" bind:value={title} disabled={submitting} />
      </div>

      <div class="grid grid-cols-2 gap-3">
        <div>
          <label for="ob-amount" class="block text-xs font-medium">Amount (INR) *</label>
          <input id="ob-amount" type="text" inputmode="decimal" class="input input-sm mt-1 w-full border pv-divider bg-base-200 tabular-nums" placeholder="15000.00" bind:value={amount} disabled={submitting} />
        </div>
        <div>
          <label for="ob-due" class="block text-xs font-medium">Due date *</label>
          <input id="ob-due" type="date" class="input input-sm mt-1 w-full border pv-divider bg-base-200 tabular-nums" bind:value={dueDate} disabled={submitting} />
        </div>
      </div>

      <div>
        <label for="ob-notes" class="block text-xs font-medium">Notes</label>
        <textarea id="ob-notes" rows="2" class="textarea textarea-sm mt-1 w-full border pv-divider bg-base-200" bind:value={notes} disabled={submitting}></textarea>
      </div>

      <div class="flex justify-end gap-2 pt-2">
        <button type="button" class="btn btn-sm btn-ghost" onclick={onCancel} disabled={submitting}>Cancel</button>
        <button type="submit" class="btn btn-sm btn-primary" disabled={submitting}>
          {submitting ? 'Saving...' : 'Create obligation'}
        </button>
      </div>
    </form>
  </div>
</div>
