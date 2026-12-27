<script lang="ts">
  import type { Client, ExtendClientInput, Obligation } from '../../lib/api';
  import { formatDate, formatINR, todayISO } from '../../lib/format';

  interface Props {
    client: Client;
    openObligations: Obligation[];
    submitting: boolean;
    serverError: string;
    onExtend: (input: ExtendClientInput) => Promise<void>;
    onCancel: () => void;
  }

  let { client, openObligations, submitting, serverError, onExtend, onCancel }: Props = $props();

  function addDays(iso: string, days: number): string {
    const [y, m, d] = iso.split('-').map(Number);
    const utc = Date.UTC(y, m - 1, d + days);
    return new Date(utc).toISOString().slice(0, 10);
  }

  const latestDueDate = $derived(
    openObligations.reduce((max, ob) => (ob.dueDate > max ? ob.dueDate : max), '')
  );
  const totalDuePaise = $derived(
    openObligations.reduce((sum, ob) => sum + ob.outstandingPaise, 0)
  );
  const defaultExtendDate = $derived.by(() => {
    const today = todayISO();
    const base = latestDueDate > today ? latestDueDate : today;
    return addDays(base, 7);
  });

  let newDueDate = $state('');
  let reason = $state('');
  let validationError = $state('');
  let initialized = false;

  $effect(() => {
    if (initialized) return;
    initialized = true;
    newDueDate = defaultExtendDate;
  });

  async function handleSubmit(event: SubmitEvent) {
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
      reason: reason.trim()
    });
  }
</script>

<div class="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4" role="presentation">
  <div role="dialog" aria-modal="true" aria-labelledby="extend-client-title" class="pv-panel w-full max-w-md shadow-2xl">
    <div class="border-b pv-divider px-5 py-4">
      <h2 id="extend-client-title" class="text-base font-semibold">Extend due date — {client.name}</h2>
      <p class="mt-1 text-xs pv-muted">
        Extends all pending payment due dates without marking them paid, and restores account access.
      </p>
    </div>

    <form class="space-y-4 px-5 py-4" onsubmit={handleSubmit} novalidate>
      {#if openObligations.length > 0}
        <div class="flex items-center justify-between rounded-md border pv-divider bg-base-200/60 px-3 py-2 text-xs">
          <span class="pv-muted">Pending payments ({openObligations.length})</span>
          <span class="font-semibold tabular-nums">{formatINR(totalDuePaise)}</span>
        </div>
      {/if}

      {#if serverError || validationError}
        <div role="alert" class="rounded-md border border-error/40 bg-error/10 px-3 py-2 text-xs text-error">
          {validationError || serverError}
        </div>
      {/if}

      <div>
        <label for="extend-client-date" class="block text-xs font-medium">New due date *</label>
        <input
          id="extend-client-date"
          type="date"
          class="input input-sm mt-1 w-full border pv-divider bg-base-200 tabular-nums"
          bind:value={newDueDate}
          disabled={submitting}
        />
        {#if latestDueDate}
          <p class="mt-1 text-xs pv-muted">
            Must be after <span class="font-medium tabular-nums text-base-content">{formatDate(latestDueDate)}</span>.
          </p>
        {/if}
      </div>

      <div>
        <label for="extend-client-reason" class="block text-xs font-medium">Reason</label>
        <input
          id="extend-client-reason"
          type="text"
          class="input input-sm mt-1 w-full border pv-divider bg-base-200"
          placeholder="Optional grace period note"
          bind:value={reason}
          disabled={submitting}
        />
      </div>

      <div class="flex justify-end gap-2 pt-1">
        <button type="button" class="btn btn-sm btn-ghost" onclick={onCancel} disabled={submitting}>Cancel</button>
        <button type="submit" class="btn btn-sm btn-primary" disabled={submitting}>
          {submitting ? 'Saving...' : 'Extend & Unblock'}
        </button>
      </div>
    </form>
  </div>
</div>
