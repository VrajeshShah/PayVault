<script lang="ts">
  import type { Client, ObligationInput, UnblockPaymentMethod } from '../../lib/api';
  import {
    parseRupeesToPaise,
    PAYMENT_METHOD_LABELS,
    todayISO,
    UNBLOCK_PAYMENT_METHODS,
    validateUnblockReference
  } from '../../lib/format';

  export type PaymentPeriodKind = '1_year' | 'quarter' | '6_months' | '1_month';

  export interface AddClientPaymentPayload {
    obligation: ObligationInput;
    markPaid: boolean;
    payment?: {
      method: UnblockPaymentMethod;
      paidOn: string;
      reference: string;
      notes: string;
    };
  }

  interface Props {
    client: Client;
    submitting: boolean;
    serverError: string;
    onSave: (payload: AddClientPaymentPayload) => Promise<void>;
    onCancel: () => void;
  }

  let { client, submitting, serverError, onSave, onCancel }: Props = $props();

  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const QUARTERS = [
    { value: 1, label: 'Q1 (Jan–Mar)', months: 'Jan, Feb, Mar' },
    { value: 2, label: 'Q2 (Apr–Jun)', months: 'Apr, May, Jun' },
    { value: 3, label: 'Q3 (Jul–Sep)', months: 'Jul, Aug, Sep' },
    { value: 4, label: 'Q4 (Oct–Dec)', months: 'Oct, Nov, Dec' }
  ];
  const HALVES = [
    { value: 1, label: 'H1 (Jan–Jun)', range: 'Jan–Jun' },
    { value: 2, label: 'H2 (Jul–Dec)', range: 'Jul–Dec' }
  ];
  const PERIOD_OPTIONS: Array<{ value: PaymentPeriodKind; label: string }> = [
    { value: '1_year', label: '1 Year' },
    { value: 'quarter', label: 'Quarter' },
    { value: '6_months', label: '6 Months' },
    { value: '1_month', label: '1 Month' }
  ];

  const now = new Date();
  const currentYear = now.getFullYear();
  const years = [currentYear - 1, currentYear, currentYear + 1, currentYear + 2, currentYear + 3];

  let periodKind = $state<PaymentPeriodKind>('1_year');
  let selectedYear = $state(currentYear);
  let selectedQuarter = $state(Math.floor(now.getMonth() / 3) + 1);
  let selectedHalf = $state(now.getMonth() < 6 ? 1 : 2);
  let selectedMonth = $state(now.getMonth());

  let title = $state(`Annual Package — ${currentYear}`);
  let titleEdited = $state(false);
  let amount = $state('');
  let dueDate = $state(todayISO());
  let notes = $state('');

  let markPaid = $state(false);
  let method = $state<UnblockPaymentMethod>('upi');
  let paidOn = $state(todayISO());
  let reference = $state('');
  let validationError = $state('');

  function buildPeriodMeta(): { tag: string; defaultTitle: string } {
    if (periodKind === '1_year') {
      return {
        tag: `${selectedYear} (Full Year)`,
        defaultTitle: `Annual Package — ${selectedYear}`
      };
    }
    if (periodKind === 'quarter') {
      const q = QUARTERS[selectedQuarter - 1] ?? QUARTERS[0];
      return {
        tag: `Q${q.value} ${selectedYear} (${q.months})`,
        defaultTitle: `Q${q.value} Package — ${selectedYear}`
      };
    }
    if (periodKind === '6_months') {
      const h = HALVES[selectedHalf - 1] ?? HALVES[0];
      return {
        tag: `H${h.value} ${selectedYear} (${h.range})`,
        defaultTitle: `Half-Yearly Package — H${h.value} ${selectedYear}`
      };
    }
    const monthName = MONTHS[selectedMonth] ?? MONTHS[0];
    return {
      tag: `${monthName} ${selectedYear}`,
      defaultTitle: `Monthly Package — ${monthName} ${selectedYear}`
    };
  }

  const periodMeta = $derived(buildPeriodMeta());

  $effect(() => {
    const nextTitle = periodMeta.defaultTitle;
    if (!titleEdited) {
      title = nextTitle;
    }
  });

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
    if (submitting) return;

    const cleanTitle = title.trim();
    if (!cleanTitle) {
      validationError = 'Title is required.';
      return;
    }
    const paise = parseRupeesToPaise(amount);
    if (paise === null) {
      validationError = 'Enter a valid positive amount in INR.';
      return;
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dueDate)) {
      validationError = 'Select a valid due date.';
      return;
    }

    let payment: AddClientPaymentPayload['payment'];
    if (markPaid) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(paidOn)) {
        validationError = 'Select a valid paid-on date.';
        return;
      }
      const cleanRef = method === 'cash' ? '' : reference;
      if (cleanRef.trim() !== '' || method === 'cash') {
        const refCheck = validateUnblockReference(method, cleanRef);
        if (refCheck.error) {
          validationError = refCheck.error;
          return;
        }
      }
      payment = {
        method,
        paidOn,
        reference: method === 'cash' ? '' : reference.trim(),
        notes: notes.trim()
      };
    }

    await onSave({
      obligation: {
        clientId: client.id,
        title: cleanTitle,
        amountPaise: paise,
        dueDate,
        periodTags: [periodMeta.tag],
        notes: notes.trim()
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
    aria-labelledby="add-client-payment-title"
    class="pv-panel flex max-h-full w-full max-w-lg flex-col shadow-2xl"
  >
    <div class="border-b pv-divider px-5 py-4">
      <h2 id="add-client-payment-title" class="text-base font-semibold">Add payment — {client.name}</h2>
      <p class="mt-0.5 text-xs pv-muted">Create an on-demand payment for a selected period.</p>
    </div>

    <form class="flex-1 space-y-4 overflow-y-auto px-5 py-4" onsubmit={handleSubmit} novalidate>
      {#if serverError || validationError}
        <div role="alert" class="rounded-md border border-error/40 bg-error/10 px-3 py-2 text-xs text-error">
          {validationError || serverError}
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
              onclick={() => (periodKind = opt.value)}
              disabled={submitting}
            >
              {opt.label}
            </button>
          {/each}
        </div>

        <div class="grid grid-cols-1 gap-3 pt-1 sm:grid-cols-2">
          <div>
            <label for="acp-year" class="block text-xs font-medium">Year *</label>
            <select
              id="acp-year"
              class="select select-sm mt-1 w-full border pv-divider bg-base-200 tabular-nums"
              bind:value={selectedYear}
              disabled={submitting}
            >
              {#each years as y (y)}
                <option value={y}>{y}</option>
              {/each}
            </select>
          </div>

          {#if periodKind === 'quarter'}
            <div>
              <label for="acp-quarter" class="block text-xs font-medium">Quarter *</label>
              <select
                id="acp-quarter"
                class="select select-sm mt-1 w-full border pv-divider bg-base-200"
                bind:value={selectedQuarter}
                disabled={submitting}
              >
                {#each QUARTERS as q (q.value)}
                  <option value={q.value}>{q.label}</option>
                {/each}
              </select>
            </div>
          {:else if periodKind === '6_months'}
            <div>
              <label for="acp-half" class="block text-xs font-medium">Half *</label>
              <select
                id="acp-half"
                class="select select-sm mt-1 w-full border pv-divider bg-base-200"
                bind:value={selectedHalf}
                disabled={submitting}
              >
                {#each HALVES as h (h.value)}
                  <option value={h.value}>{h.label}</option>
                {/each}
              </select>
            </div>
          {:else if periodKind === '1_month'}
            <div>
              <label for="acp-month" class="block text-xs font-medium">Month *</label>
              <select
                id="acp-month"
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

        <p class="text-xs pv-muted">
          Period tag:
          <span class="ml-1 inline-flex rounded-full border border-primary/40 bg-primary/10 px-2 py-0.5 font-medium text-primary">
            {periodMeta.tag}
          </span>
        </p>
      </div>

      <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div>
          <label for="acp-amount" class="block text-xs font-medium">Amount (INR) *</label>
          <input
            id="acp-amount"
            type="text"
            inputmode="decimal"
            class="input input-sm mt-1 w-full border pv-divider bg-base-200 tabular-nums"
            placeholder="12000.00"
            bind:value={amount}
            disabled={submitting}
          />
        </div>
        <div>
          <label for="acp-due-date" class="block text-xs font-medium">Due date *</label>
          <input
            id="acp-due-date"
            type="date"
            class="input input-sm mt-1 w-full border pv-divider bg-base-200 tabular-nums"
            bind:value={dueDate}
            disabled={submitting}
          />
        </div>
      </div>

      <div>
        <label for="acp-title" class="block text-xs font-medium">Title *</label>
        <input
          id="acp-title"
          type="text"
          class="input input-sm mt-1 w-full border pv-divider bg-base-200"
          bind:value={title}
          oninput={() => (titleEdited = true)}
          disabled={submitting}
        />
      </div>

      <div>
        <label for="acp-notes" class="block text-xs font-medium">Notes</label>
        <textarea
          id="acp-notes"
          rows="2"
          class="textarea textarea-sm mt-1 w-full border pv-divider bg-base-200"
          placeholder="Optional payment note"
          bind:value={notes}
          disabled={submitting}
        ></textarea>
      </div>

      <div class="rounded-md border pv-divider bg-base-200/50 p-3 space-y-3">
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
              <label for="acp-method" class="block text-xs font-medium">Payment method</label>
              <select
                id="acp-method"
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
              <label for="acp-paid-on" class="block text-xs font-medium">Paid on</label>
              <input
                id="acp-paid-on"
                type="date"
                class="input input-sm mt-1 w-full border pv-divider bg-base-100 tabular-nums"
                bind:value={paidOn}
                disabled={submitting}
              />
            </div>
          </div>
          <div>
            <label for="acp-reference" class="block text-xs font-medium">Reference number</label>
            <input
              id="acp-reference"
              type="text"
              class="input input-sm mt-1 w-full border pv-divider bg-base-100"
              placeholder={method === 'cash' ? 'Not required for Cash' : 'Optional UTR / transaction reference'}
              bind:value={reference}
              disabled={submitting || method === 'cash'}
            />
          </div>
        {/if}
      </div>

      <div class="flex justify-end gap-2 border-t pv-divider pt-3">
        <button type="button" class="btn btn-sm btn-ghost" onclick={onCancel} disabled={submitting}>Cancel</button>
        <button type="submit" class="btn btn-sm btn-primary" disabled={submitting}>
          {submitting ? 'Saving...' : markPaid ? 'Save & mark paid' : 'Add payment'}
        </button>
      </div>
    </form>
  </div>
</div>
