<script lang="ts">
  import type { Obligation } from '../../lib/api';

  interface Props {
    obligation: Obligation;
    submitting: boolean;
    serverError: string;
    onSave: (newDueDate: string, reason: string) => Promise<void>;
    onCancel: () => void;
  }

  let { obligation, submitting, serverError, onSave, onCancel }: Props = $props();

  let newDueDate = $state('');
  let reason = $state('');
  let validationError = $state('');

  $effect(() => {
    if (!newDueDate) {
      newDueDate = obligation.dueDate;
    }
  });

  async function handleSubmit(event: SubmitEvent) {
    event.preventDefault();
    validationError = '';
    if (submitting) return;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(newDueDate)) {
      validationError = 'Select a valid new due date.';
      return;
    }
    await onSave(newDueDate, reason.trim());
  }
</script>

<div class="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" role="presentation">
  <div role="dialog" aria-modal="true" aria-labelledby="extend-title" class="pv-panel w-full max-w-md shadow-xl">
    <div class="border-b pv-divider px-5 py-4">
      <h2 id="extend-title" class="text-base font-semibold">Extend due date</h2>
      <p class="mt-0.5 text-xs pv-muted">
        Original due date (<span class="tabular-nums">{obligation.originalDueDate}</span>) is always preserved in history.
      </p>
    </div>

    <form class="space-y-3.5 px-5 py-4" onsubmit={handleSubmit} novalidate>
      {#if serverError || validationError}
        <div role="alert" class="rounded-md border border-error/40 bg-error/10 px-3 py-2 text-xs text-error">
          {validationError || serverError}
        </div>
      {/if}

      <p class="text-xs pv-muted">
        <span class="font-medium text-base-content">{obligation.clientName}</span> — {obligation.title}
        (current due <span class="tabular-nums">{obligation.dueDate}</span>)
      </p>

      <div>
        <label for="ext-date" class="block text-xs font-medium">New due date *</label>
        <input id="ext-date" type="date" class="input input-sm mt-1 w-full border pv-divider bg-base-200 tabular-nums" bind:value={newDueDate} disabled={submitting} />
      </div>

      <div>
        <label for="ext-reason" class="block text-xs font-medium">Reason</label>
        <input id="ext-reason" type="text" class="input input-sm mt-1 w-full border pv-divider bg-base-200" placeholder="Client requested 7-day extension" bind:value={reason} disabled={submitting} />
      </div>

      <div class="flex justify-end gap-2 pt-2">
        <button type="button" class="btn btn-sm btn-ghost" onclick={onCancel} disabled={submitting}>Cancel</button>
        <button type="submit" class="btn btn-sm btn-primary" disabled={submitting}>
          {submitting ? 'Saving...' : 'Save extension'}
        </button>
      </div>
    </form>
  </div>
</div>
