<script lang="ts">
  import { normalizeIndianPhone } from '../../../../shared/phone';
  import SearchableSelect, { type SelectOption } from '../ui/SearchableSelect.svelte';
  import type { CatalogService, Estimate, EstimateInput, PeriodType } from '../../lib/api';
  import { formatINR, paiseToInputString, parseRupeesToPaise, PERIOD_TYPE_LABELS, todayISO } from '../../lib/format';

  interface DraftItem {
    key: number;
    catalogServiceId: string;
    amount: string;
  }

  interface Props {
    catalogServices: CatalogService[];
    existingEstimate?: Estimate | null;
    submitting: boolean;
    serverError: string;
    onSave: (input: EstimateInput) => Promise<void>;
    onCancel: () => void;
  }

  let {
    catalogServices,
    existingEstimate = null,
    submitting,
    serverError,
    onSave,
    onCancel
  }: Props = $props();

  let nextKey = 1;
  const termOptions: PeriodType[] = ['1_year', '6_months', '3_months', '1_month', 'one_time', 'custom_days'];

  const serviceOptions = $derived<SelectOption[]>(
    catalogServices.map((s) => ({
      value: s.id,
      label: s.name
    }))
  );

  function makeInitialItem(svc?: CatalogService): DraftItem {
    return {
      key: nextKey++,
      catalogServiceId: svc?.id ?? '',
      amount: ''
    };
  }

  function buildInitialItems(): DraftItem[] {
    if (existingEstimate && existingEstimate.items.length > 0) {
      return existingEstimate.items.map((item) => ({
        key: nextKey++,
        catalogServiceId: item.catalogServiceId ?? '',
        amount: paiseToInputString(item.amountPaise)
      }));
    }
    return catalogServices.length > 0 ? [makeInitialItem(catalogServices[0])] : [];
  }

  let clientName = $state('');
  let clientPhone = $state('');
  let title = $state('');
  let billingTerm = $state<PeriodType>('1_year');
  let customDays = $state('90');
  let dueDate = $state('');
  let notes = $state('');
  let items = $state<DraftItem[]>([]);
  let validationError = $state('');
  let initialized = false;

  $effect(() => {
    if (initialized) return;
    initialized = true;
    clientName = existingEstimate?.clientName ?? '';
    clientPhone = existingEstimate?.clientPhone ?? '';
    title = existingEstimate?.title ?? '';
    billingTerm = existingEstimate?.billingTerm ?? '1_year';
    customDays = existingEstimate?.customDays ? String(existingEstimate.customDays) : '90';
    dueDate = existingEstimate?.dueDate ?? todayISO();
    notes = existingEstimate?.notes ?? '';
    items = buildInitialItems();
  });

  const computedTotalPaise = $derived(
    items.reduce((sum, item) => sum + (parseRupeesToPaise(item.amount) ?? 0), 0)
  );

  function resolveItemName(item: DraftItem): string {
    return catalogServices.find((s) => s.id === item.catalogServiceId)?.name ?? '';
  }

  function handleSelectCatalog(item: DraftItem, catalogId: string) {
    item.catalogServiceId = catalogId;
  }

  function addItem() {
    if (items.length >= 25) return;
    items = [...items, makeInitialItem(undefined)];
  }

  function removeItem(key: number) {
    if (items.length <= 1) return;
    items = items.filter((i) => i.key !== key);
  }

  function handlePhoneBlur() {
    clientPhone = normalizeIndianPhone(clientPhone);
  }

  async function handleSubmit(event: SubmitEvent) {
    event.preventDefault();
    validationError = '';
    if (submitting) return;
    const cleanName = clientName.trim();
    const cleanPhone = normalizeIndianPhone(clientPhone);
    clientPhone = cleanPhone;
    if (!cleanName) {
      validationError = 'Client name is required.';
      return;
    }
    if (cleanName.length > 160) {
      validationError = 'Client name must be 160 characters or fewer.';
      return;
    }
    if (cleanPhone.length > 40) {
      validationError = 'Mobile number must be 40 characters or fewer.';
      return;
    }
    if (!title.trim()) {
      validationError = 'Package / estimate title is required.';
      return;
    }
    let resolvedDays: number | null = null;
    if (billingTerm === 'custom_days') {
      const parsed = Number(customDays);
      if (!Number.isInteger(parsed) || parsed < 1 || parsed > 3650) {
        validationError = 'Enter custom days between 1 and 3650.';
        return;
      }
      resolvedDays = parsed;
    }

    if (catalogServices.length === 0) {
      validationError = 'Add active services in Settings before creating an estimate.';
      return;
    }

    const mappedItems: EstimateInput['items'] = [];
    for (const item of items) {
      const name = resolveItemName(item);
      if (!name) {
        validationError = 'Select a service for each line item.';
        return;
      }
      const paise = parseRupeesToPaise(item.amount);
      if (paise === null) {
        validationError = `Enter a valid positive INR cost for "${name}".`;
        return;
      }
      mappedItems.push({
        catalogServiceId: item.catalogServiceId,
        serviceName: name,
        amountPaise: paise
      });
    }

    await onSave({
      clientName: cleanName,
      clientPhone: cleanPhone,
      title: title.trim(),
      billingTerm,
      customDays: resolvedDays,
      dueDate: dueDate.trim(),
      notes: notes.trim(),
      items: mappedItems
    });
  }
</script>

<div class="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4" role="presentation">
  <div role="dialog" aria-modal="true" aria-labelledby="estimate-form-title" class="pv-panel flex max-h-full w-full max-w-xl flex-col shadow-2xl">
    <div class="border-b pv-divider px-5 py-4">
      <h2 id="estimate-form-title" class="text-base font-semibold">
        {existingEstimate ? `Edit ${existingEstimate.estimateNumber}` : 'New package estimate'}
      </h2>
      <p class="mt-0.5 text-xs pv-muted">Enter a name and optional mobile number for WhatsApp sharing. Estimates never add to your Clients list.</p>
    </div>

    <form class="flex-1 space-y-4 overflow-y-auto px-5 py-4" onsubmit={handleSubmit} novalidate>
      {#if serverError || validationError}
        <div role="alert" class="rounded-md border border-error/40 bg-error/10 px-3 py-2 text-xs text-error">
          {validationError || serverError}
        </div>
      {/if}

      <div class="grid gap-3 sm:grid-cols-2">
        <div>
          <label for="est-client-name" class="block text-xs font-medium">Client name *</label>
          <input
            id="est-client-name"
            type="text"
            class="input input-sm mt-1 w-full border pv-divider bg-base-200"
            placeholder="e.g. Rohan Mehta"
            bind:value={clientName}
            disabled={submitting}
          />
        </div>
        <div>
          <label for="est-client-phone" class="block text-xs font-medium">Mobile number (optional)</label>
          <input
            id="est-client-phone"
            type="tel"
            class="input input-sm mt-1 w-full border pv-divider bg-base-200"
            placeholder="+91 9876543210"
            bind:value={clientPhone}
            onblur={handlePhoneBlur}
            disabled={submitting}
          />
          <p class="mt-1 text-xs pv-muted">Default +91 if no country code.</p>
        </div>
      </div>

      <div class="grid gap-3 sm:grid-cols-2">
        <div>
          <label for="est-title" class="block text-xs font-medium">Package title *</label>
          <input id="est-title" type="text" class="input input-sm mt-1 w-full border pv-divider bg-base-200" placeholder="e.g. Annual Compliance Package" bind:value={title} disabled={submitting} />
        </div>
        <div>
          <label for="est-due" class="block text-xs font-medium">Valid until</label>
          <input id="est-due" type="date" class="input input-sm mt-1 w-full border pv-divider bg-base-200 tabular-nums" bind:value={dueDate} disabled={submitting} />
        </div>
      </div>

      <div class="space-y-2">
        <span class="block text-xs font-medium">Package term *</span>
        <div role="group" aria-label="Package billing term" class="flex flex-wrap gap-1.5">
          {#each termOptions as term (term)}
            <button
              type="button"
              aria-pressed={billingTerm === term}
              class="rounded-md border px-2.5 py-1 text-xs font-medium transition-colors {billingTerm === term
                ? 'border-primary bg-primary text-primary-content'
                : 'pv-divider bg-base-200 pv-muted hover:text-base-content'}"
              onclick={() => (billingTerm = term)}
              disabled={submitting}
            >
              {PERIOD_TYPE_LABELS[term]}
            </button>
          {/each}
        </div>
        {#if billingTerm === 'custom_days'}
          <div class="max-w-36 pt-1">
            <label for="est-custom-days" class="block text-xs pv-muted mb-1">Number of days *</label>
            <input id="est-custom-days" type="number" min="1" max="3650" class="input input-sm w-full border pv-divider bg-base-200 tabular-nums" bind:value={customDays} disabled={submitting} />
          </div>
        {/if}
      </div>

      <div class="space-y-2">
        <div class="flex items-center justify-between">
          <span class="text-xs font-semibold uppercase tracking-wide pv-muted">Included services ({items.length})</span>
          <button
            type="button"
            class="btn btn-xs btn-ghost text-primary"
            onclick={addItem}
            disabled={submitting || catalogServices.length === 0 || items.length >= 25}
          >
            + Add service
          </button>
        </div>

        {#if catalogServices.length === 0}
          <div class="rounded-md border pv-divider bg-base-200/50 p-4 text-center text-xs pv-muted">
            No services available. Add services in Settings to build an estimate.
          </div>
        {:else}
          <div class="space-y-2">
            {#each items as item, idx (item.key)}
              <div class="rounded-md border pv-divider bg-base-200/50 p-2.5">
                <div class="grid gap-2 sm:grid-cols-12 items-center">
                  <div class="sm:col-span-7">
                    <SearchableSelect
                      id="est-cat-{item.key}"
                      value={item.catalogServiceId}
                      options={serviceOptions}
                      allowCustom={false}
                      placeholder="Select service..."
                      searchPlaceholder="Type service name..."
                      disabled={submitting}
                      onSelect={(val) => handleSelectCatalog(item, val)}
                    />
                  </div>
                  <div class="sm:col-span-4">
                    <input
                      id="est-amt-{item.key}"
                      type="text"
                      inputmode="decimal"
                      aria-label="Service {idx + 1} cost in INR"
                      class="input input-sm w-full border pv-divider bg-base-100 tabular-nums"
                      placeholder="INR amount"
                      bind:value={item.amount}
                      disabled={submitting}
                    />
                  </div>
                  <div class="sm:col-span-1 flex justify-end">
                    <button
                      type="button"
                      class="btn btn-xs btn-ghost btn-square text-error"
                      onclick={() => removeItem(item.key)}
                      disabled={submitting || items.length <= 1}
                      title="Remove service"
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

      <div>
        <label for="est-notes" class="block text-xs font-medium">Notes</label>
        <textarea id="est-notes" rows="2" class="textarea textarea-sm mt-1 w-full border pv-divider bg-base-200" placeholder="Optional terms shown on the PDF estimate." bind:value={notes} disabled={submitting}></textarea>
      </div>

      <div class="flex flex-wrap items-center justify-between gap-3 border-t pv-divider pt-3">
        <div>
          <span class="text-xs pv-muted">Package total ({PERIOD_TYPE_LABELS[billingTerm]})</span>
          <p class="text-lg font-semibold tabular-nums">{formatINR(computedTotalPaise)}</p>
        </div>
        <div class="flex gap-2">
          <button type="button" class="btn btn-sm btn-ghost" onclick={onCancel} disabled={submitting}>Cancel</button>
          <button type="submit" class="btn btn-sm btn-primary" disabled={submitting || catalogServices.length === 0}>
            {submitting ? 'Saving...' : existingEstimate ? 'Save changes' : 'Create estimate'}
          </button>
        </div>
      </div>
    </form>
  </div>
</div>
