<script lang="ts">
  import { onDestroy, onMount } from 'svelte';
  import {
    blockClient,
    createClient,
    createObligation,
    getBusinessProfile,
    listCatalogServices,
    listClients,
    listObligations,
    recordPayment,
    unblockClient,
    type BusinessProfile,
    type CatalogService,
    type Client,
    type ClientInput,
    type ClientStatusFilter,
    type Obligation,
    type RecordPaymentInput,
    type UnblockClientInput
  } from '../lib/api';
  import { formatDate, formatINR } from '../lib/format';
  import ClientDetail from '../components/clients/ClientDetail.svelte';
  import ClientForm from '../components/clients/ClientForm.svelte';
  import UnblockClientModal from '../components/clients/UnblockClientModal.svelte';
  import AddPaymentModal, { type AddPaymentPayload } from '../components/payments/AddPaymentModal.svelte';
  import RecordPaymentModal from '../components/payments/RecordPaymentModal.svelte';
  import PaymentReminderModal from '../components/payments/PaymentReminderModal.svelte';

  const PAGE_LIMIT = 25;
  const SEARCH_DEBOUNCE_MS = 200;

  const statusTabs: { value: ClientStatusFilter; label: string }[] = [
    { value: 'all', label: 'All' },
    { value: 'active', label: 'Active' },
    { value: 'blocked', label: 'Blocked' },
    { value: 'archived', label: 'Archived' }
  ];

  let clients = $state<Client[]>([]);
  let total = $state(0);
  let offset = $state(0);
  let searchInput = $state('');
  let appliedSearch = $state('');
  let statusFilter = $state<ClientStatusFilter>('all');
  let loading = $state(true);
  let errorMessage = $state('');
  let notice = $state('');

  let selectedClient = $state<Client | null>(null);
  let showCreateModal = $state(false);
  let creating = $state(false);
  let createError = $state('');

  let actionBusyClientId = $state<string | null>(null);
  let modalSubmitting = $state(false);
  let modalError = $state('');

  let paymentClient = $state<Client | null>(null);
  let catalogServices = $state<CatalogService[]>([]);
  let blockTarget = $state<Client | null>(null);
  let blockReason = $state('');
  let unblockTarget = $state<{ client: Client; openObligations: Obligation[]; expectedOpenCount: number } | null>(null);
  let markPaidPicker = $state<{ client: Client; openObligations: Obligation[] } | null>(null);
  let recordingObligation = $state<Obligation | null>(null);
  let remindTarget = $state<{ obligation: Obligation; business: BusinessProfile | null } | null>(null);

  let searchTimer: ReturnType<typeof setTimeout> | null = null;
  let requestSeq = 0;

  function formatError(err: unknown, fallback: string): string {
    return err instanceof Error && err.message ? err.message : fallback;
  }

  async function loadClients(nextOffset: number, search = appliedSearch, status = statusFilter) {
    const seq = ++requestSeq;
    loading = true;
    errorMessage = '';
    try {
      const page = await listClients({
        search,
        status,
        limit: PAGE_LIMIT,
        offset: nextOffset
      });
      if (seq !== requestSeq) return;
      if (page.items.length === 0 && page.total > 0 && nextOffset > 0) {
        const lastOffset = Math.floor((page.total - 1) / PAGE_LIMIT) * PAGE_LIMIT;
        await loadClients(lastOffset, search, status);
        return;
      }
      clients = page.items;
      total = page.total;
      offset = page.offset;
    } catch (err) {
      if (seq !== requestSeq) return;
      errorMessage = formatError(err, 'Unable to load clients.');
    } finally {
      if (seq === requestSeq) {
        loading = false;
      }
    }
  }

  onMount(() => {
    void loadClients(0, '', 'all');
  });

  onDestroy(() => {
    if (searchTimer) {
      clearTimeout(searchTimer);
    }
  });

  function handleSearchInput(event: Event) {
    const value = (event.currentTarget as HTMLInputElement).value;
    searchInput = value;
    if (searchTimer) {
      clearTimeout(searchTimer);
    }
    searchTimer = setTimeout(() => {
      appliedSearch = value.trim();
      void loadClients(0, appliedSearch, statusFilter);
    }, SEARCH_DEBOUNCE_MS);
  }

  function handleStatusChange(next: ClientStatusFilter) {
    if (next === statusFilter) return;
    statusFilter = next;
    void loadClients(0, appliedSearch, next);
  }

  function openClientDetail(client: Client) {
    if (searchTimer) {
      clearTimeout(searchTimer);
      searchTimer = null;
    }
    selectedClient = client;
  }

  async function handleCreateClient(input: ClientInput) {
    creating = true;
    createError = '';
    try {
      await createClient(input);
      showCreateModal = false;
      notice = 'Client added.';
      await loadClients(0, appliedSearch, statusFilter);
    } catch (err) {
      createError = formatError(err, 'Unable to create client.');
    } finally {
      creating = false;
    }
  }

  function handleClientUpdated(updated: Client) {
    selectedClient = updated;
    clients = clients.map((item) => (item.id === updated.id ? updated : item));
  }

  async function handleBackToList() {
    selectedClient = null;
    await loadClients(offset, appliedSearch, statusFilter);
  }

  async function openRemindAction(client: Client) {
    actionBusyClientId = client.id;
    errorMessage = '';
    try {
      const [openPage, profile] = await Promise.all([
        listObligations('open', client.id, 100, 0),
        getBusinessProfile()
      ]);
      if (openPage.items.length === 0) {
        notice = `${client.name} has no pending payments to remind.`;
        await loadClients(offset, appliedSearch, statusFilter);
        return;
      }
      remindTarget = { obligation: openPage.items[0], business: profile };
    } catch (err) {
      errorMessage = formatError(err, 'Unable to load pending payment for reminder.');
    } finally {
      actionBusyClientId = null;
    }
  }

  async function openMarkPaidAction(client: Client) {
    actionBusyClientId = client.id;
    modalError = '';
    errorMessage = '';
    try {
      const openPage = await listObligations('open', client.id, 100, 0);
      if (openPage.items.length === 0) {
        notice = `${client.name} has no pending payments to mark paid.`;
        await loadClients(offset, appliedSearch, statusFilter);
      } else if (openPage.items.length === 1) {
        recordingObligation = openPage.items[0];
      } else {
        markPaidPicker = { client, openObligations: openPage.items };
      }
    } catch (err) {
      errorMessage = formatError(err, 'Unable to load pending payments.');
    } finally {
      actionBusyClientId = null;
    }
  }

  async function openUnblockAction(client: Client) {
    actionBusyClientId = client.id;
    modalError = '';
    errorMessage = '';
    try {
      const openPage = await listObligations('open', client.id, 100, 0);
      unblockTarget = {
        client,
        openObligations: openPage.items,
        expectedOpenCount: Math.max(openPage.total, client.pendingObligationsCount ?? 0)
      };
    } catch (err) {
      errorMessage = formatError(err, 'Unable to load pending payments.');
    } finally {
      actionBusyClientId = null;
    }
  }

  async function openAddPaymentAction(client: Client) {
    modalError = '';
    errorMessage = '';
    actionBusyClientId = client.id;
    try {
      catalogServices = await listCatalogServices('active');
      paymentClient = client;
    } catch (err) {
      errorMessage = formatError(err, 'Unable to load active catalog services.');
    } finally {
      actionBusyClientId = null;
    }
  }

  async function handleAddPaymentSubmit(payload: AddPaymentPayload) {
    if (!paymentClient) return;
    const target = paymentClient;
    modalSubmitting = true;
    modalError = '';
    let created: Obligation | null = null;
    try {
      created = await createObligation(payload.obligation);
      if (payload.markPaid && payload.payment) {
        await recordPayment({
          clientId: target.id,
          amountPaise: created.amountPaise,
          method: payload.payment.method,
          paidOn: payload.payment.paidOn,
          reference: payload.payment.reference,
          notes: payload.payment.notes,
          allocations: [{ obligationId: created.id, amountPaise: created.amountPaise }]
        });
        notice = `Payment added and marked paid for ${target.name}.`;
      } else {
        notice = `Payment added for ${target.name}.`;
      }
      paymentClient = null;
      await loadClients(offset, appliedSearch, statusFilter);
    } catch (err) {
      const msg = formatError(err, 'Unable to save payment.');
      if (created) {
        paymentClient = null;
        await loadClients(offset, appliedSearch, statusFilter);
        errorMessage = `Payment created for ${target.name}, but marking it paid failed: ${msg}`;
      } else {
        modalError = msg;
      }
    } finally {
      modalSubmitting = false;
    }
  }

  async function handleBlockConfirm() {
    if (!blockTarget) return;
    modalSubmitting = true;
    modalError = '';
    try {
      const updated = await blockClient(blockTarget.id, { reason: blockReason.trim() });
      blockTarget = null;
      blockReason = '';
      notice = `${updated.name} blocked.`;
      await loadClients(offset, appliedSearch, statusFilter);
    } catch (err) {
      modalError = formatError(err, 'Unable to block client.');
    } finally {
      modalSubmitting = false;
    }
  }

  async function handleUnblockConfirm(input: UnblockClientInput) {
    if (!unblockTarget) return;
    modalSubmitting = true;
    modalError = '';
    try {
      const result = await unblockClient(unblockTarget.client.id, input);
      unblockTarget = null;
      notice = result.transaction
        ? `${result.client.name} paid and unblocked.`
        : `${result.client.name} unblocked.`;
      await loadClients(offset, appliedSearch, statusFilter);
    } catch (err) {
      modalError = formatError(err, 'Unable to unblock client.');
    } finally {
      modalSubmitting = false;
    }
  }

  async function handleRecordPaymentConfirm(input: RecordPaymentInput) {
    if (!recordingObligation) return;
    modalSubmitting = true;
    modalError = '';
    try {
      await recordPayment(input);
      recordingObligation = null;
      notice = 'Payment recorded.';
      await loadClients(offset, appliedSearch, statusFilter);
    } catch (err) {
      modalError = formatError(err, 'Unable to record payment.');
    } finally {
      modalSubmitting = false;
    }
  }

  const rangeStart = $derived(total === 0 ? 0 : offset + 1);
  const rangeEnd = $derived(Math.min(offset + clients.length, total));
  const hasPrev = $derived(offset > 0);
  const hasNext = $derived(offset + PAGE_LIMIT < total);
  const hasFilters = $derived(appliedSearch.length > 0 || statusFilter !== 'all');
</script>

{#if selectedClient}
  <ClientDetail
    client={selectedClient}
    onBack={handleBackToList}
    onClientUpdated={handleClientUpdated}
  />
{:else}
  <div class="space-y-6">
    <header class="flex flex-wrap items-end justify-between gap-4">
      <div>
        <h1 class="text-xl font-semibold tracking-tight">Clients</h1>
        <p class="mt-1 text-sm pv-muted">Manage clients, mobile numbers, balances, and quick actions.</p>
      </div>
      <button
        type="button"
        class="btn btn-sm btn-primary"
        onclick={() => {
          createError = '';
          showCreateModal = true;
        }}
      >
        Add client
      </button>
    </header>

    <div class="flex flex-wrap items-center justify-between gap-3">
      <div role="tablist" aria-label="Filter clients by status" class="inline-flex rounded-md border pv-divider bg-base-100 p-0.5">
        {#each statusTabs as tab (tab.value)}
          <button
            type="button"
            role="tab"
            aria-selected={statusFilter === tab.value}
            class="rounded px-3 py-1.5 text-xs font-medium transition-colors {statusFilter === tab.value
              ? 'bg-base-300 text-base-content'
              : 'pv-muted hover:text-base-content'}"
            onclick={() => handleStatusChange(tab.value)}
          >
            {tab.label}
          </button>
        {/each}
      </div>

      <div class="w-full sm:w-64">
        <label class="sr-only" for="client-search">Search clients</label>
        <input
          id="client-search"
          type="search"
          class="input input-sm w-full border pv-divider bg-base-100 text-sm"
          placeholder="Search name or mobile number..."
          value={searchInput}
          oninput={handleSearchInput}
        />
      </div>
    </div>

    {#if errorMessage}
      <div role="alert" class="rounded-md border border-error/40 bg-error/10 px-4 py-3 text-sm text-error">
        {errorMessage}
      </div>
    {/if}

    {#if notice}
      <div role="status" class="rounded-md border border-success/40 bg-success/10 px-4 py-3 text-xs text-success">
        {notice}
      </div>
    {/if}

    <section aria-label="Clients list" class="pv-panel overflow-hidden">
      {#if loading}
        <div class="px-5 py-12 text-center text-sm pv-muted">Loading clients...</div>
      {:else if clients.length === 0}
        <div class="px-5 py-12 text-center">
          <p class="text-sm font-medium">
            {hasFilters ? 'No matching clients' : 'No clients yet'}
          </p>
          <p class="mt-1 text-sm pv-muted">
            {hasFilters
              ? 'Try clearing your search or selecting a different status filter.'
              : 'Add your first client to start tracking payments.'}
          </p>
          {#if !hasFilters}
            <button
              type="button"
              class="btn btn-sm btn-primary mt-4"
              onclick={() => {
                createError = '';
                showCreateModal = true;
              }}
            >
              Add client
            </button>
          {/if}
        </div>
      {:else}
        {#snippet clientActions(client: Client, layout: 'desktop' | 'mobile')}
          {#if (client.pendingObligationsCount ?? 0) > 0}
            <button
              type="button"
              class="btn btn-xs h-8 min-h-0 justify-center whitespace-nowrap rounded-md border border-primary/40 bg-primary/10 px-2.5 text-xs font-medium text-primary hover:bg-primary/20 {layout === 'desktop' ? 'w-24 px-0' : 'w-full'}"
              disabled={actionBusyClientId === client.id}
              onclick={() => openMarkPaidAction(client)}
            >
              Mark paid
            </button>
            <button
              type="button"
              class="btn btn-xs h-8 min-h-0 justify-center whitespace-nowrap rounded-md border border-success/35 bg-success/10 px-2.5 text-xs font-medium text-success hover:bg-success/20 {layout === 'desktop' ? 'w-20 px-0' : 'w-full'}"
              disabled={actionBusyClientId === client.id}
              onclick={() => openRemindAction(client)}
            >
              Remind
            </button>
          {:else if layout === 'desktop'}
            <span class="inline-block w-24" aria-hidden="true"></span>
            <span class="inline-block w-20" aria-hidden="true"></span>
          {/if}
          {#if client.status === 'active'}
            <button
              type="button"
              class="btn btn-xs h-8 min-h-0 justify-center whitespace-nowrap rounded-md border pv-divider bg-base-200 px-2.5 text-xs font-medium text-base-content hover:bg-base-300 {layout === 'desktop' ? 'w-28 px-0' : (client.pendingObligationsCount ?? 0) === 0 && !client.isBlocked ? 'col-span-2 w-full' : 'w-full'}"
              disabled={actionBusyClientId === client.id}
              onclick={() => openAddPaymentAction(client)}
            >
              Add payment
            </button>
          {:else if layout === 'desktop'}
            <span class="inline-block w-28" aria-hidden="true"></span>
          {/if}
          {#if client.isBlocked}
            <button
              type="button"
              class="btn btn-xs btn-error h-8 min-h-0 justify-center whitespace-nowrap rounded-md border border-error px-2.5 text-xs font-medium {layout === 'desktop' ? 'w-20 px-0' : 'w-full'}"
              disabled={actionBusyClientId === client.id}
              onclick={() => openUnblockAction(client)}
            >
              Unblock
            </button>
          {:else if client.status === 'active' && (client.pendingObligationsCount ?? 0) > 0}
            <button
              type="button"
              class="btn btn-xs h-8 min-h-0 justify-center whitespace-nowrap rounded-md border border-error/40 bg-error/10 px-2.5 text-xs font-medium text-error hover:bg-error/20 {layout === 'desktop' ? 'w-20 px-0' : 'w-full'}"
              disabled={actionBusyClientId === client.id}
              onclick={() => {
                modalError = '';
                blockReason = '';
                blockTarget = client;
              }}
            >
              Block
            </button>
          {:else if layout === 'desktop'}
            <span class="inline-block w-20" aria-hidden="true"></span>
          {/if}
        {/snippet}

        <div class="hidden md:block">
          <table class="table table-sm w-full">
            <thead>
              <tr class="border-b pv-divider text-xs font-medium uppercase tracking-wide pv-muted">
                <th class="px-5 py-3">Client</th>
                <th class="px-4 py-3">Pending</th>
                <th class="px-4 py-3">Status</th>
                <th class="px-5 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody class="divide-y pv-divider">
              {#each clients as client (client.id)}
                <tr class="hover:bg-base-200/50">
                  <td class="px-5 py-3">
                    <button
                      type="button"
                      class="text-left font-medium text-base-content hover:text-primary hover:underline"
                      onclick={() => openClientDetail(client)}
                    >
                      {client.name}
                    </button>
                    <p class="mt-0.5 text-xs pv-muted tabular-nums">{client.phone || '—'}</p>
                  </td>
                  <td class="px-4 py-3 text-xs tabular-nums">
                    {#if (client.pendingObligationsCount ?? 0) > 0}
                      <span class="font-semibold text-base-content">{formatINR(client.pendingBalancePaise ?? 0)}</span>
                      <span class="ml-1 pv-muted">({client.pendingObligationsCount})</span>
                    {:else}
                      <span class="pv-muted">—</span>
                    {/if}
                  </td>
                  <td class="px-4 py-3">
                    {#if client.isBlocked}
                      <span class="inline-flex items-center rounded-full border border-error/40 bg-error/10 px-2.5 py-0.5 text-xs font-medium text-error">
                        Blocked
                      </span>
                    {:else if client.status === 'archived'}
                      <span class="inline-flex items-center rounded-full border pv-divider bg-base-200 px-2.5 py-0.5 text-xs font-medium pv-muted">
                        Archived
                      </span>
                    {:else}
                      <span class="inline-flex items-center rounded-full border border-success/40 bg-success/10 px-2.5 py-0.5 text-xs font-medium text-success">
                        Active
                      </span>
                    {/if}
                  </td>
                  <td class="px-5 py-3">
                    <div class="flex flex-nowrap items-center justify-end gap-1.5">
                      {@render clientActions(client, 'desktop')}
                    </div>
                  </td>
                </tr>
              {/each}
            </tbody>
          </table>
        </div>

        <div class="divide-y pv-divider md:hidden">
          {#each clients as client (client.id)}
            <div class="space-y-2.5 px-4 py-3">
              <div class="flex items-start justify-between gap-2">
                <div class="min-w-0 flex-1">
                  <button
                    type="button"
                    class="block max-w-full truncate text-left text-sm font-medium text-base-content hover:text-primary hover:underline"
                    onclick={() => openClientDetail(client)}
                  >
                    {client.name}
                  </button>
                  <p class="mt-0.5 text-xs pv-muted tabular-nums">{client.phone || '—'}</p>
                </div>
                <div class="shrink-0">
                  {#if client.isBlocked}
                    <span class="inline-flex items-center rounded-full border border-error/40 bg-error/10 px-2.5 py-0.5 text-xs font-medium text-error">
                      Blocked
                    </span>
                  {:else if client.status === 'archived'}
                    <span class="inline-flex items-center rounded-full border pv-divider bg-base-200 px-2.5 py-0.5 text-xs font-medium pv-muted">
                      Archived
                    </span>
                  {:else}
                    <span class="inline-flex items-center rounded-full border border-success/40 bg-success/10 px-2.5 py-0.5 text-xs font-medium text-success">
                      Active
                    </span>
                  {/if}
                </div>
              </div>

              {#if (client.pendingObligationsCount ?? 0) > 0}
                <p class="text-xs tabular-nums">
                  <span class="pv-muted">Pending:</span>
                  <span class="ml-1 font-semibold text-base-content">{formatINR(client.pendingBalancePaise ?? 0)}</span>
                  <span class="ml-1 pv-muted">({client.pendingObligationsCount})</span>
                </p>
              {/if}

              <div class="grid grid-cols-2 gap-2">
                {@render clientActions(client, 'mobile')}
              </div>
            </div>
          {/each}
        </div>

        <div class="flex flex-wrap items-center justify-between gap-2 border-t pv-divider px-4 py-3 text-xs pv-muted md:px-5">
          <span class="tabular-nums">Showing {rangeStart}–{rangeEnd} of {total}</span>
          <div class="flex items-center gap-2">
            <button
              type="button"
              class="btn btn-xs btn-outline border pv-divider"
              disabled={!hasPrev}
              onclick={() => loadClients(Math.max(0, offset - PAGE_LIMIT))}
            >
              Previous
            </button>
            <button
              type="button"
              class="btn btn-xs btn-outline border pv-divider"
              disabled={!hasNext}
              onclick={() => loadClients(offset + PAGE_LIMIT)}
            >
              Next
            </button>
          </div>
        </div>
      {/if}
    </section>
  </div>

  {#if showCreateModal}
    <ClientForm
      mode="create"
      submitting={creating}
      serverError={createError}
      onSave={handleCreateClient}
      onCancel={() => (showCreateModal = false)}
    />
  {/if}

  {#if paymentClient}
    <AddPaymentModal
      lockedClient={paymentClient}
      {catalogServices}
      submitting={modalSubmitting}
      serverError={modalError}
      onSave={handleAddPaymentSubmit}
      onCancel={() => (paymentClient = null)}
    />
  {/if}

  {#if blockTarget}
    <div class="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4" role="presentation">
      <div role="dialog" aria-modal="true" aria-labelledby="list-block-client-title" class="pv-panel w-full max-w-sm p-5 shadow-2xl space-y-3">
        <h2 id="list-block-client-title" class="text-base font-semibold">Apply payment suspension on {blockTarget.name}?</h2>
        <p class="text-xs pv-muted">
          Suspends account access due to pending payment(s). Access remains suspended until payments are cleared or extended.
        </p>
        {#if modalError}
          <div role="alert" class="rounded-md border border-error/40 bg-error/10 px-3 py-2 text-xs text-error">{modalError}</div>
        {/if}
        <div>
          <label for="list-block-reason" class="block text-xs font-medium">Reason (optional)</label>
          <input
            id="list-block-reason"
            type="text"
            class="input input-sm mt-1 w-full border pv-divider bg-base-200"
            placeholder="Pending invoice overdue"
            bind:value={blockReason}
            disabled={modalSubmitting}
          />
        </div>
        <div class="flex justify-end gap-2 pt-2">
          <button type="button" class="btn btn-sm btn-ghost" onclick={() => (blockTarget = null)} disabled={modalSubmitting}>Cancel</button>
          <button type="button" class="btn btn-sm btn-error" onclick={handleBlockConfirm} disabled={modalSubmitting}>
            {modalSubmitting ? 'Blocking...' : 'Confirm block'}
          </button>
        </div>
      </div>
    </div>
  {/if}

  {#if unblockTarget}
    <UnblockClientModal
      client={unblockTarget.client}
      openObligations={unblockTarget.openObligations}
      expectedOpenCount={unblockTarget.expectedOpenCount}
      submitting={modalSubmitting}
      serverError={modalError}
      onUnblock={handleUnblockConfirm}
      onCancel={() => (unblockTarget = null)}
    />
  {/if}

  {#if markPaidPicker}
    <div class="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4" role="presentation">
      <div role="dialog" aria-modal="true" aria-labelledby="pick-paid-title" class="pv-panel w-full max-w-md shadow-2xl">
        <div class="border-b pv-divider px-5 py-4">
          <h2 id="pick-paid-title" class="text-base font-semibold">Select payment — {markPaidPicker.client.name}</h2>
          <p class="mt-0.5 text-xs pv-muted">Choose a pending payment to record payment details.</p>
        </div>
        <ul class="max-h-72 divide-y pv-divider overflow-y-auto">
          {#each markPaidPicker.openObligations as ob (ob.id)}
            <li class="flex items-center justify-between gap-3 px-5 py-3">
              <div class="min-w-0">
                <p class="truncate text-sm font-medium text-base-content">{ob.title}</p>
                <p class="text-xs pv-muted tabular-nums">Due {formatDate(ob.dueDate)}</p>
              </div>
              <div class="flex shrink-0 items-center gap-3">
                <span class="text-sm font-semibold tabular-nums">{formatINR(ob.outstandingPaise)}</span>
                <button
                  type="button"
                  class="btn btn-xs h-7 min-h-0 rounded-md border border-primary/40 bg-primary/10 px-2.5 text-xs font-medium text-primary hover:bg-primary/20"
                  onclick={() => {
                    modalError = '';
                    recordingObligation = ob;
                    markPaidPicker = null;
                  }}
                >
                  Pay
                </button>
              </div>
            </li>
          {/each}
        </ul>
        <div class="flex justify-end border-t pv-divider px-5 py-3">
          <button type="button" class="btn btn-sm btn-ghost" onclick={() => (markPaidPicker = null)}>Cancel</button>
        </div>
      </div>
    </div>
  {/if}

  {#if recordingObligation}
    <RecordPaymentModal
      obligation={recordingObligation}
      submitting={modalSubmitting}
      serverError={modalError}
      onSave={handleRecordPaymentConfirm}
      onCancel={() => (recordingObligation = null)}
    />
  {/if}

  {#if remindTarget}
    <PaymentReminderModal
      obligation={remindTarget.obligation}
      business={remindTarget.business}
      onClose={() => (remindTarget = null)}
    />
  {/if}
{/if}
