<script lang="ts">
  import SearchableSelect, { type SelectOption } from '../ui/SearchableSelect.svelte';
  import type {
    CatalogService,
    Client,
    ObligationInput,
    ObligationItemInput,
    UnblockPaymentMethod
  } from '../../lib/api';
  import {
    formatINR,
    parseRupeesToPaise,
    PAYMENT_METHOD_LABELS,
    todayISO,
    UNBLOCK_PAYMENT_METHODS,
    validateUnblockReference
  } from '../../lib/format';

  export type PaymentPeriodKind = '1_year' | 'quarter' | '6_months' | '1_month';

  export interface AddPaymentPayload {
    obligation: ObligationInput;
    markPaid: boolean;
    payment?: {
      method: UnblockPaymentMethod;
      paidOn: string;
      reference: string;
      notes: string;
    };
  }

  interface DraftServiceRow {
    key: number;
    catalogServiceId: string;
    amount: string;
  }

  interface Props {
    lockedClient?: Client | null;
    clients?: Client[];
    catalogServices: CatalogService[];
    submitting: boolean;
    serverError: string;
    onSave: (payload: AddPaymentPayload) => Promise<void>;
    onCancel: () => void;
  }

  let {
    lockedClient = null,
    clients = [],
    catalogServices,
    submitting,
    serverError,
    onSave,
    onCancel
  }: Props = $props();

  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const PERIOD_OPTIONS: Array<{ value: PaymentPeriodKind; label: string }> = [
    { value: '1_year', label: '1 Year' },
    { value: 'quarter', label: 'Quarter' },
    { value: '6_months', label: '6 Months' },
    { value: '1_month', label: '1 Month' }
  ];

  const now = new Date();
  const currentYear = now.getFullYear();
  const years = [currentYear - 1, currentYear, currentYear + 1, currentYear + 2, currentYear + 3];

  let nextRowKey = 1;

  let selectedClientId = $state('');
  let periodKind = $state<PaymentPeriodKind>('1_year');
  let selectedYear = $state(currentYear);
  let selectedMonth = $state(now.getMonth());
  let manualTags = $state<string[]>([]);
  let customTag = $state('');

  let rows = $state<DraftServiceRow[]>([]);
  let rowsInitialized = false;

  let title = $state(`Annual Package — ${currentYear}`);
  let titleEdited = $state(false);
  let dueDate = $state(todayISO());
  let notes = $state('');

  let markPaid = $state(false);
  let method = $state<UnblockPaymentMethod>('upi');
  let paidOn = $state(todayISO());
  let reference = $state('');
  let validationError = $state('');

  const isManualMulti = $derived(periodKind === 'quarter' || periodKind === '6_months');
  const suggestedMonthCount = $derived(periodKind === 'quarter' ? 3 : 6);
  const effectiveClientId = $derived(lockedClient ? lockedClient.id : selectedClientId);

  const clientOptions = $derived<SelectOption[]>(
    clients.map((c) => ({ value: c.id, label: c.name, meta: c.phone || '' }))
  );

  const serviceOptions = $derived<SelectOption[]>(
    catalogServices.map((s) => ({ value: s.id, label: s.name }))
  );

  const computedTotalPaise = $derived(
    rows.reduce((sum, row) => sum + (parseRupeesToPaise(row.amount) ?? 0), 0)
  );

  const activeTags = $derived(buildPeriodTags());

  $effect(() => {
    if (!lockedClient && !selectedClientId && clients.length > 0) {
      selectedClientId = clients[0].id;
    }
  });

  $effect(() => {
    if (!rowsInitialized && catalogServices.length > 0) {
      rowsInitialized = true;
      rows = [{ key: nextRowKey++, catalogServiceId: catalogServices[0].id, amount: '' }];
    }
  });

  $effect(() => {
    const nextTitle = buildDefaultTitle();
    if (!titleEdited) {
      title = nextTitle;
    }
  });

  function buildPeriodTags(): string[] {
    if (periodKind === '1_year') return [`${selectedYear} (Full Year)`];
    if (periodKind === '1_month') return [`${MONTHS[selectedMonth] ?? MONTHS[0]} ${selectedYear}`];
    return manualTags;
  }

  function buildDefaultTitle(): string {
    if (periodKind === '1_year') return `Annual Package — ${selectedYear}`;
    if (periodKind === '1_month') return `Monthly Package — ${MONTHS[selectedMonth] ?? MONTHS[0]} ${selectedYear}`;
    const label = periodKind === 'quarter' ? 'Quarterly Package' : '6-Month Package';
    return manualTags.length > 0 ? `${label} — ${manualTags.join(', ')}` : `${label} — ${selectedYear}`;
  }

  function buildConsecutiveTags(startYear: number, startMonthIdx: number, count: number): string[] {
    const tags: string[] = [];
    for (let i = 0; i < count; i++) {
      const total = startMonthIdx + i;
      const year = startYear + Math.floor(total / 12);
      const month = MONTHS[total % 12] ?? MONTHS[0];
      tags.push(`${month} ${year}`);
    }
    return tags;
  }

  function applyPeriodKind(next: PaymentPeriodKind) {
    periodKind = next;
    validationError = '';
    if (next === 'quarter') {
      manualTags = buildConsecutiveTags(selectedYear, selectedMonth, 3);
    } else if (next === '6_months') {
      manualTags = buildConsecutiveTags(selectedYear, selectedMonth, 6);
    }
  }

  function selectStartMonth(monthIdx: number) {
    selectedMonth = monthIdx;
    manualTags = buildConsecutiveTags(selectedYear, monthIdx, suggestedMonthCount);
    validationError = '';
  }

  function handleYearChange(event: Event) {
    selectedYear = Number((event.currentTarget as HTMLSelectElement).value);
    if (isManualMulti) {
      manualTags = buildConsecutiveTags(selectedYear, selectedMonth, suggestedMonthCount);
    }
  }

  function isMonthTagged(month: string): boolean {
    return manualTags.includes(`${month} ${selectedYear}`);
  }

  function addCustomTag() {
    const clean = customTag.trim();
    if (!clean || manualTags.length >= 24) return;
    if (!manualTags.some((item) => item.toLowerCase() === clean.toLowerCase())) {
      manualTags = [...manualTags, clean];
    }
    customTag = '';
  }

  function removeManualTag(tag: string) {
    manualTags = manualTags.filter((item) => item !== tag);
  }

  function addServiceRow() {
    if (rows.length >= 25) return;
    rows = [...rows, { key: nextRowKey++, catalogServiceId: '', amount: '' }];
  }

  function removeServiceRow(key: number) {
    if (rows.length <= 1) return;
    rows = rows.filter((row) => row.key !== key);
  }

  function handleMethodChange(event: Event) {
    const next = (event.currentTarget as HTMLSelectElement).value as UnblockPaymentMethod;
    method = next;
    validationError = '';
    if (next === 'cash') reference = '';
  }

  function validateServiceRows(): { items: ObligationItemInput[]; totalPaise: number } | { error: string } {
    if (catalogServices.length === 0) {
      return { error: 'Add active services in Settings before creating a payment.' };
    }
    if (rows.length === 0) {
      return { error: 'Add at least one service row.' };
    }
    const items: ObligationItemInput[] = [];
    let totalPaise = 0;
    for (const row of rows) {
      const svc = catalogServices.find((s) => s.id === row.catalogServiceId);
      if (!svc) {
        return { error: 'Select a service for every breakdown row.' };
      }
      const paise = parseRupeesToPaise(row.amount);
      if (paise === null) {
        return { error: `Enter a valid positive INR amount for "${svc.name}".` };
      }
      totalPaise += paise;
      items.push({ catalogServiceId: svc.id, serviceName: svc.name, amountPaise: paise });
    }
    return { items, totalPaise };
  }

  function validateMarkPaidSection(): AddPaymentPayload['payment'] | { error: string } {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(paidOn)) {
      return { error: 'Select a valid paid-on date.' };
    }
    const cleanRef = method === 'cash' ? '' : reference;
    if (cleanRef.trim() !== '' || method === 'cash') {
      const refCheck = validateUnblockReference(method, cleanRef);
      if (refCheck.error) return { error: refCheck.error };
    }
    return {
      method,
      paidOn,
      reference: method === 'cash' ? '' : reference.trim(),
      notes: notes.trim()
    };
  }

  async function handleSubmit(event: SubmitEvent) {
    event.preventDefault();
    validationError = '';
    if (submitting) return;

    if (!effectiveClientId) {
      validationError = 'Select a client.';
      return;
    }
    if (isManualMulti && activeTags.length === 0) {
      validationError = 'Select or add at least one month tag.';
      return;
    }
    const rowResult = validateServiceRows();
    if ('error' in rowResult) {
      validationError = rowResult.error;
      return;
    }
    const cleanTitle = title.trim();
    if (!cleanTitle) {
      validationError = 'Title is required.';
      return;
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dueDate)) {
      validationError = 'Select a valid due date.';
      return;
    }

    let payment: AddPaymentPayload['payment'];
    if (markPaid) {
      const payResult = validateMarkPaidSection();
      if (payResult && 'error' in payResult) {
        validationError = payResult.error;
        return;
      }
      payment = payResult;
    }

    await onSave({
      obligation: {
        clientId: effectiveClientId,
        title: cleanTitle,
        amountPaise: rowResult.totalPaise,
        dueDate,
        periodTags: activeTags,
        notes: notes.trim(),
        items: rowResult.items
      },
      markPaid,
      payment
    });
  }
</script>

<div class="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4" role="presentation">
  <div
    role="dialog"
    aria-modal="true"
    aria-labelledby="add-payment-modal-title"
    class="pv-panel flex max-h-full w-full max-w-xl flex-col shadow-2xl"
  >
    <div class="border-b pv-divider px-5 py-4">
      <h2 id="add-payment-modal-title" class="text-base font-semibold">Add payment</h2>
      <p class="mt-0.5 text-xs pv-muted">Select period tags, add catalog service amounts, and save.</p>
    </div>

    <form class="flex-1 space-y-4 overflow-y-auto px-5 py-4" onsubmit={handleSubmit} novalidate>
      {#if serverError || validationError}
        <div role="alert" class="rounded-md border border-error/40 bg-error/10 px-3 py-2 text-xs text-error">
          {validationError || serverError}
        </div>
      {/if}

      {#if lockedClient}
        <div class="flex items-center justify-between gap-2 rounded-md border pv-divider bg-base-200/60 px-3 py-2 text-xs">
          <span class="pv-muted">Client</span>
          <span class="truncate font-medium text-base-content tabular-nums">
            {lockedClient.name} · {lockedClient.phone || '—'}
          </span>
        </div>
      {:else}
        <div>
          <label for="ap-client" class="mb-1 block text-xs font-medium">Client *</label>
          <SearchableSelect
            id="ap-client"
            value={selectedClientId}
            options={clientOptions}
            placeholder="Search client..."
            searchPlaceholder="Type client name or phone..."
            disabled={submitting}
            onSelect={(val) => (selectedClientId = val)}
          />
        </div>
      {/if}

      <div class="space-y-2">
        <span class="block text-xs font-medium">Period</span>
        <div role="group" aria-label="Payment period" class="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
          {#each PERIOD_OPTIONS as opt (opt.value)}
            <button
              type="button"
              aria-pressed={periodKind === opt.value}
              class="rounded-md border px-2.5 py-1.5 text-xs font-medium transition-colors {periodKind === opt.value
                ? 'border-primary bg-primary text-primary-content'
                : 'pv-divider bg-base-200 pv-muted hover:text-base-content'}"
              onclick={() => applyPeriodKind(opt.value)}
              disabled={submitting}
            >
              {opt.label}
            </button>
          {/each}
        </div>

        <div class="grid grid-cols-1 gap-3 pt-1 sm:grid-cols-2">
          <div>
            <label for="ap-year" class="block text-xs font-medium">Year *</label>
            <select
              id="ap-year"
              class="select select-sm mt-1 w-full border pv-divider bg-base-200 tabular-nums"
              value={selectedYear}
              onchange={handleYearChange}
              disabled={submitting}
            >
              {#each years as y (y)}
                <option value={y}>{y}</option>
              {/each}
            </select>
          </div>

          {#if periodKind === '1_month'}
            <div>
              <label for="ap-month" class="block text-xs font-medium">Month *</label>
              <select
                id="ap-month"
                class="select select-sm mt-1 w-full border pv-divider bg-base-200"
                bind:value={selectedMonth}
                disabled={submitting}
              >
                {#each MONTHS as m, idx (m)}
                  <option value={idx}>{m}</option>
                {/each}
              </select>
            </div>
          {/if}
        </div>

        {#if isManualMulti}
          <div class="space-y-2 rounded-md border pv-divider bg-base-200/50 p-3">
            <div class="flex items-center justify-between gap-2 text-xs">
              <span class="font-medium">Pick start month (auto-selects {suggestedMonthCount})</span>
              <span class="pv-muted tabular-nums">{manualTags.length} selected</span>
            </div>
            <div class="grid grid-cols-4 gap-1.5 sm:grid-cols-6">
              {#each MONTHS as month, idx (month)}
                <button
                  type="button"
                  aria-pressed={isMonthTagged(month)}
                  class="rounded border px-2 py-1 text-xs font-medium transition-colors {isMonthTagged(month)
                    ? 'border-primary bg-primary text-primary-content'
                    : 'pv-divider bg-base-100 pv-muted hover:text-base-content'}"
                  onclick={() => selectStartMonth(idx)}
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
                placeholder="Add custom tag (optional)"
                bind:value={customTag}
                onkeydown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    addCustomTag();
                  }
                }}
              />
              <button
                type="button"
                class="btn btn-xs border pv-divider bg-base-200 hover:bg-base-300"
                onclick={addCustomTag}
              >
                Add tag
              </button>
            </div>
            {#if manualTags.length > 0}
              <div class="flex flex-wrap gap-1.5 pt-1">
                {#each manualTags as tag (tag)}
                  <span class="inline-flex items-center gap-1 rounded-full border border-primary/40 bg-primary/10 px-2 py-0.5 text-xs font-medium text-primary">
                    {tag}
                    <button
                      type="button"
                      class="hover:opacity-70"
                      onclick={() => removeManualTag(tag)}
                      aria-label="Remove {tag}"
                    >
                      ×
                    </button>
                  </span>
                {/each}
              </div>
            {/if}
          </div>
        {:else}
          <p class="text-xs pv-muted">
            Period tag:
            <span class="ml-1 inline-flex rounded-full border border-primary/40 bg-primary/10 px-2 py-0.5 font-medium text-primary">
              {activeTags[0]}
            </span>
          </p>
        {/if}
      </div>

      <div class="space-y-2">
        <div class="flex items-center justify-between">
          <span class="text-xs font-semibold uppercase tracking-wide pv-muted">Services ({rows.length}) *</span>
          <button
            type="button"
            class="btn btn-xs btn-ghost text-primary"
            onclick={addServiceRow}
            disabled={submitting || catalogServices.length === 0 || rows.length >= 25}
          >
            + Add service
          </button>
        </div>

        {#if catalogServices.length === 0}
          <div class="rounded-md border pv-divider bg-base-200/50 p-4 text-center text-xs pv-muted">
            No active services available. Add services in Settings before creating a payment.
          </div>
        {:else}
          <div class="space-y-2">
            {#each rows as row, idx (row.key)}
              <div class="rounded-md border pv-divider bg-base-200/50 p-2.5">
                <div class="grid items-center gap-2 sm:grid-cols-12">
                  <div class="sm:col-span-7">
                    <label class="sr-only" for="ap-svc-{row.key}">Service {idx + 1}</label>
                    <SearchableSelect
                      id="ap-svc-{row.key}"
                      value={row.catalogServiceId}
                      options={serviceOptions}
                      allowCustom={false}
                      placeholder="Select service..."
                      searchPlaceholder="Type service name..."
                      disabled={submitting}
                      onSelect={(val) => (row.catalogServiceId = val)}
                    />
                  </div>
                  <div class="sm:col-span-4">
                    <input
                      id="ap-amt-{row.key}"
                      type="text"
                      inputmode="decimal"
                      aria-label="Service {idx + 1} amount in INR"
                      class="input input-sm w-full border pv-divider bg-base-100 tabular-nums"
                      placeholder="INR amount"
                      bind:value={row.amount}
                      disabled={submitting}
                    />
                  </div>
                  <div class="flex justify-end sm:col-span-1">
                    <button
                      type="button"
                      class="btn btn-xs btn-ghost btn-square text-error"
                      onclick={() => removeServiceRow(row.key)}
                      disabled={submitting || rows.length <= 1}
                      aria-label="Remove service {idx + 1}"
                    >
                      ×
                    </button>
                  </div>
                </div>
              </div>
            {/each}
          </div>
        {/if}
      </div>

      <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div>
          <label for="ap-due-date" class="block text-xs font-medium">Due date *</label>
          <input
            id="ap-due-date"
            type="date"
            class="input input-sm mt-1 w-full border pv-divider bg-base-200 tabular-nums"
            bind:value={dueDate}
            disabled={submitting}
          />
        </div>
        <div>
          <label for="ap-title" class="block text-xs font-medium">Title *</label>
          <input
            id="ap-title"
            type="text"
            class="input input-sm mt-1 w-full border pv-divider bg-base-200"
            bind:value={title}
            oninput={() => (titleEdited = true)}
            disabled={submitting}
          />
        </div>
      </div>

      <div>
        <label for="ap-notes" class="block text-xs font-medium">Notes</label>
        <textarea
          id="ap-notes"
          rows="2"
          class="textarea textarea-sm mt-1 w-full border pv-divider bg-base-200"
          placeholder="Optional payment note"
          bind:value={notes}
          disabled={submitting}
        ></textarea>
      </div>

      <div class="space-y-3 rounded-md border pv-divider bg-base-200/50 p-3">
        <label class="flex cursor-pointer items-center gap-2 text-xs font-medium">
          <input
            type="checkbox"
            class="checkbox checkbox-xs checkbox-primary"
            bind:checked={markPaid}
            disabled={submitting}
          />
          <span>Mark paid now</span>
        </label>

        {#if markPaid}
          <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label for="ap-method" class="block text-xs font-medium">Payment method</label>
              <select
                id="ap-method"
                class="select select-sm mt-1 w-full border pv-divider bg-base-100"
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
              <label for="ap-paid-on" class="block text-xs font-medium">Paid on</label>
              <input
                id="ap-paid-on"
                type="date"
                class="input input-sm mt-1 w-full border pv-divider bg-base-100 tabular-nums"
                bind:value={paidOn}
                disabled={submitting}
              />
            </div>
          </div>
          <div>
            <label for="ap-reference" class="block text-xs font-medium">Reference number</label>
            <input
              id="ap-reference"
              type="text"
              class="input input-sm mt-1 w-full border pv-divider bg-base-100"
              placeholder={method === 'cash' ? 'Not required for Cash' : 'Optional UTR / transaction reference'}
              bind:value={reference}
              disabled={submitting || method === 'cash'}
            />
          </div>
        {/if}
      </div>

      <div class="flex flex-wrap items-center justify-between gap-3 border-t pv-divider pt-3">
        <div>
          <span class="text-xs pv-muted">Total</span>
          <p class="text-lg font-semibold tabular-nums">{formatINR(computedTotalPaise)}</p>
        </div>
        <div class="flex gap-2">
          <button type="button" class="btn btn-sm btn-ghost" onclick={onCancel} disabled={submitting}>
            Cancel
          </button>
          <button
            type="submit"
            class="btn btn-sm btn-primary"
            disabled={submitting || catalogServices.length === 0}
          >
            {submitting ? 'Saving...' : markPaid ? 'Save & mark paid' : 'Add payment'}
          </button>
        </div>
      </div>
    </form>
  </div>
</div>
