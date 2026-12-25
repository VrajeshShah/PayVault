<script lang="ts">
  import SearchableSelect, { type SelectOption } from '../ui/SearchableSelect.svelte';
  import type { Client, Estimate, ObligationInput } from '../../lib/api';
  import { formatINR, paiseToInputString, parseRupeesToPaise, todayISO } from '../../lib/format';

  interface Props {
    clients: Client[];
    estimates: Estimate[];
    submitting: boolean;
    serverError: string;
    onSave: (input: ObligationInput) => Promise<void>;
    onCancel: () => void;
  }

  let { clients, estimates, submitting, serverError, onSave, onCancel }: Props = $props();

  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const currentYear = new Date().getFullYear();
  const years = [currentYear - 1, currentYear, currentYear + 1, currentYear + 2];

  let clientId = $state('');
  let estimateId = $state('');
  let title = $state('');
  let amount = $state('');
  let dueDate = $state(todayISO());
  let notes = $state('');
  let selectedYear = $state(currentYear);
  let periodTags = $state<string[]>([]);
  let customTag = $state('');
  let validationError = $state('');

  const clientOptions = $derived<SelectOption[]>(
    clients.map((c) => ({ value: c.id, label: c.name, meta: c.contactName || c.phone || '' }))
  );

  const clientEstimateOptions = $derived<SelectOption[]>(
    estimates
      .filter((e) => !clientId || e.clientId === clientId)
      .map((e) => ({
        value: e.id,
        label: `${e.estimateNumber} · ${e.title}`,
        meta: formatINR(e.totalPaise)
      }))
  );

  $effect(() => {
    if (!clientId && clients.length > 0) {
      clientId = clients[0].id;
    }
  });

  function handleSelectClient(nextClientId: string) {
    clientId = nextClientId;
    if (estimateId) {
      const linked = estimates.find((e) => e.id === estimateId);
      if (linked && linked.clientId !== nextClientId) {
        estimateId = '';
      }
    }
  }

  function handleSelectEstimate(nextEstId: string) {
    estimateId = nextEstId;
    if (!nextEstId) return;
    const match = estimates.find((e) => e.id === nextEstId);
    if (!match) return;
    if (!title.trim()) {
      title = match.title;
    }
    if (!amount.trim()) {
      amount = paiseToInputString(match.totalPaise);
    }
  }

  function isMonthSelected(month: string): boolean {
    return periodTags.includes(`${month} ${selectedYear}`);
  }

  function toggleMonthTag(month: string) {
    const tag = `${month} ${selectedYear}`;
    if (periodTags.includes(tag)) {
      periodTags = periodTags.filter((t) => t !== tag);
    } else if (periodTags.length < 24) {
      periodTags = [...periodTags, tag];
    }
  }

  function addCustomTag() {
    const clean = customTag.trim();
    if (!clean || periodTags.length >= 24) return;
    if (!periodTags.some((t) => t.toLowerCase() === clean.toLowerCase())) {
      periodTags = [...periodTags, clean];
    }
    customTag = '';
  }

  function removeTag(tag: string) {
    periodTags = periodTags.filter((t) => t !== tag);
  }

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
      estimateId: estimateId || null,
      title: title.trim(),
      amountPaise: paise,
      dueDate,
      periodTags,
      notes: notes.trim()
    });
  }
</script>

<div class="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4" role="presentation">
  <div role="dialog" aria-modal="true" aria-labelledby="obligation-form-title" class="pv-panel flex max-h-[92vh] w-full max-w-lg flex-col shadow-2xl">
    <div class="border-b pv-divider px-5 py-4">
      <h2 id="obligation-form-title" class="text-[15px] font-semibold">New payment</h2>
      <p class="mt-0.5 text-xs pv-muted">Optionally link an estimate and tag the month(s) this payment covers.</p>
    </div>

    <form class="flex-1 space-y-3.5 overflow-y-auto px-5 py-4" onsubmit={handleSubmit} novalidate>
      {#if serverError || validationError}
        <div role="alert" class="rounded-md border border-error/40 bg-error/10 px-3 py-2 text-xs text-error">
          {validationError || serverError}
        </div>
      {/if}

      <div class="grid gap-3 sm:grid-cols-2">
        <div>
          <label for="ob-client" class="block text-xs font-medium mb-1">Client *</label>
          <SearchableSelect
            id="ob-client"
            value={clientId}
            options={clientOptions}
            placeholder="Search client..."
            searchPlaceholder="Type client name or phone..."
            disabled={submitting}
            onSelect={handleSelectClient}
          />
        </div>
        <div>
          <label for="ob-estimate" class="block text-xs font-medium mb-1">Link estimate (optional)</label>
          <SearchableSelect
            id="ob-estimate"
            value={estimateId}
            options={clientEstimateOptions}
            allowCustom={true}
            customLabel="No linked estimate"
            placeholder="Select estimate..."
            searchPlaceholder="Search estimate..."
            disabled={submitting}
            onSelect={handleSelectEstimate}
          />
        </div>
      </div>

      <div>
        <label for="ob-title" class="block text-xs font-medium">Title *</label>
        <input id="ob-title" type="text" class="input input-sm mt-1 w-full border pv-divider bg-base-200" placeholder="e.g. Q1 Retainer Payment" bind:value={title} disabled={submitting} />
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

      <!-- Multi-month tag picker -->
      <div class="space-y-2 rounded-md border pv-divider bg-base-200/50 p-3">
        <div class="flex items-center justify-between gap-2">
          <span class="text-xs font-medium">Months covered (tags)</span>
          <select aria-label="Year for month tags" class="select select-xs border pv-divider bg-base-100 tabular-nums" bind:value={selectedYear}>
            {#each years as y}
              <option value={y}>{y}</option>
            {/each}
          </select>
        </div>
        <div class="grid grid-cols-4 gap-1.5 sm:grid-cols-6">
          {#each MONTHS as month}
            <button
              type="button"
              aria-pressed={isMonthSelected(month)}
              class="rounded border px-2 py-1 text-[11px] font-medium transition-colors {isMonthSelected(month)
                ? 'border-primary bg-primary text-primary-content'
                : 'pv-divider bg-base-100 pv-muted hover:text-base-content'}"
              onclick={() => toggleMonthTag(month)}
              disabled={submitting}
            >
              {month}
            </button>
          {/each}
        </div>
        <div class="flex gap-1.5">
          <input
            type="text"
            aria-label="Custom tag"
            class="input input-xs flex-1 border pv-divider bg-base-100"
            placeholder="Custom tag (e.g. FY 2026-27)"
            bind:value={customTag}
            onkeydown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                addCustomTag();
              }
            }}
          />
          <button type="button" class="btn btn-xs btn-outline" onclick={addCustomTag}>Add tag</button>
        </div>
        {#if periodTags.length > 0}
          <div class="flex flex-wrap gap-1.5 pt-1">
            {#each periodTags as tag (tag)}
              <span class="inline-flex items-center gap-1 rounded-full border border-primary/40 bg-primary/10 px-2 py-0.5 text-[11px] font-medium text-primary">
                {tag}
                <button type="button" class="hover:opacity-70" onclick={() => removeTag(tag)} aria-label="Remove {tag}">×</button>
              </span>
            {/each}
          </div>
        {/if}
      </div>

      <div>
        <label for="ob-notes" class="block text-xs font-medium">Notes</label>
        <textarea id="ob-notes" rows="2" class="textarea textarea-sm mt-1 w-full border pv-divider bg-base-200" bind:value={notes} disabled={submitting}></textarea>
      </div>

      <div class="flex justify-end gap-2 pt-2">
        <button type="button" class="btn btn-sm btn-ghost" onclick={onCancel} disabled={submitting}>Cancel</button>
        <button type="submit" class="btn btn-sm btn-primary" disabled={submitting}>
          {submitting ? 'Saving...' : 'Create payment'}
        </button>
      </div>
    </form>
  </div>
</div>
