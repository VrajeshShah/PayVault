<script lang="ts">
  import ClientForm from './ClientForm.svelte';
  import UnblockClientModal from './UnblockClientModal.svelte';
  import ExtendClientModal from './ExtendClientModal.svelte';
  import AddPaymentModal, { type AddPaymentPayload } from '../payments/AddPaymentModal.svelte';
  import PaymentReminderModal from '../payments/PaymentReminderModal.svelte';
  import RecordPaymentModal from '../payments/RecordPaymentModal.svelte';
  import {
    blockClient,
    createObligation,
    extendClient,
    getBusinessProfile,
    listCatalogServices,
    listObligations,
    recordPayment,
    setClientStatus,
    unblockClient,
    updateClient,
    type BusinessProfile,
    type CatalogService,
    type Client,
    type ClientInput,
    type ExtendClientInput,
    type Obligation,
    type RecordPaymentInput,
    type UnblockClientInput
  } from '../../lib/api';
  import { formatDate, formatINR } from '../../lib/format';

  interface Props {
    client: Client;
    onBack: () => void;
    onClientUpdated: (client: Client) => void;
  }

  let { client, onBack, onClientUpdated }: Props = $props();

  let obligations = $state<Obligation[]>([]);
  let openObligationsState = $state<Obligation[]>([]);
  let openObligationsTotal = $state(0);
  let catalogServices = $state<CatalogService[]>([]);
  let business = $state<BusinessProfile | null>(null);
  let loading = $state(true);
  let error = $state('');
  let notice = $state('');

  let showEditClient = $state(false);
  let showArchiveConfirm = $state(false);
  let showBlockConfirm = $state(false);
  let blockReason = $state('');
  let showUnblockModal = $state(false);
  let showExtendModal = $state(false);
  let showAddPaymentModal = $state(false);
  let payingObligation = $state<Obligation | null>(null);
  let remindingObligation = $state<Obligation | null>(null);
  let submitting = $state(false);
  let modalError = $state('');

  const hasPendingPayments = $derived(
    !loading ? openObligationsTotal > 0 : (client.pendingObligationsCount ?? 0) > 0
  );
  const canBlockClient = $derived(
    client.status === 'active' && !client.isBlocked && hasPendingPayments
  );
  const expectedOpenCount = $derived(Math.max(openObligationsTotal, client.pendingObligationsCount ?? 0));

  let loadedClientId = '';

  async function loadClientData(clientId: string) {
    loading = true;
    error = '';
    try {
      const [obPage, openPage, profile, services] = await Promise.all([
        listObligations('all', clientId, 100, 0),
        listObligations('open', clientId, 100, 0),
        getBusinessProfile(),
        listCatalogServices('active')
      ]);
      if (clientId !== client.id) return;
      obligations = obPage.items;
      openObligationsState = openPage.items;
      openObligationsTotal = openPage.total;
      business = profile;
      catalogServices = services;
    } catch (err) {
      if (clientId !== client.id) return;
      error = err instanceof Error ? err.message : 'Unable to load client details.';
    } finally {
      if (clientId === client.id) {
        loading = false;
      }
    }
  }

  $effect(() => {
    const id = client.id;
    if (id === loadedClientId) return;
    loadedClientId = id;
    loadClientData(id);
  });

  async function handleUpdateClient(input: ClientInput) {
    submitting = true;
    modalError = '';
    try {
      const updated = await updateClient(client.id, input);
      onClientUpdated(updated);
      showEditClient = false;
      notice = 'Client updated.';
    } catch (err) {
      modalError = err instanceof Error ? err.message : 'Unable to update client.';
    } finally {
      submitting = false;
    }
  }

  async function handleToggleClientStatus() {
    submitting = true;
    error = '';
    try {
      const next = client.status === 'active' ? 'archived' : 'active';
      const updated = await setClientStatus(client.id, next);
      onClientUpdated(updated);
      showArchiveConfirm = false;
      notice = next === 'archived' ? 'Client archived.' : 'Client reactivated.';
    } catch (err) {
      error = err instanceof Error ? err.message : 'Unable to update client status.';
    } finally {
      submitting = false;
    }
  }

  async function handleAddClientPayment(payload: AddPaymentPayload) {
    submitting = true;
    modalError = '';
    let created: Obligation | null = null;
    try {
      created = await createObligation(payload.obligation);
      if (payload.markPaid && payload.payment) {
        await recordPayment({
          clientId: client.id,
          amountPaise: created.amountPaise,
          method: payload.payment.method,
          paidOn: payload.payment.paidOn,
          reference: payload.payment.reference,
          notes: payload.payment.notes,
          allocations: [{ obligationId: created.id, amountPaise: created.amountPaise }]
        });
        notice = 'Payment added and marked paid.';
      } else {
        notice = 'Payment added.';
      }
      showAddPaymentModal = false;
      await loadClientData(client.id);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to save payment.';
      if (created) {
        showAddPaymentModal = false;
        await loadClientData(client.id);
        error = `Payment created, but marking it paid failed: ${msg}`;
      } else {
        modalError = msg;
      }
    } finally {
      submitting = false;
    }
  }

  async function handleRecordPayment(input: RecordPaymentInput) {
    submitting = true;
    modalError = '';
    try {
      await recordPayment(input);
      payingObligation = null;
      notice = 'Payment marked as received.';
      await loadClientData(client.id);
    } catch (err) {
      modalError = err instanceof Error ? err.message : 'Unable to record payment.';
    } finally {
      submitting = false;
    }
  }

  async function handleBlockClient() {
    submitting = true;
    modalError = '';
    try {
      const updated = await blockClient(client.id, { reason: blockReason.trim() });
      onClientUpdated(updated);
      showBlockConfirm = false;
      blockReason = '';
      notice = `${updated.name} blocked.`;
    } catch (err) {
      modalError = err instanceof Error ? err.message : 'Unable to block client.';
    } finally {
      submitting = false;
    }
  }

  async function handleUnblockClient(input: UnblockClientInput) {
    submitting = true;
    modalError = '';
    try {
      const result = await unblockClient(client.id, input);
      onClientUpdated(result.client);
      showUnblockModal = false;
      notice = result.transaction
        ? `${result.client.name} paid and unblocked.`
        : `${result.client.name} unblocked.`;
      await loadClientData(client.id);
    } catch (err) {
      modalError = err instanceof Error ? err.message : 'Unable to unblock client.';
    } finally {
      submitting = false;
    }
  }

  async function handleExtendClient(input: ExtendClientInput) {
    submitting = true;
    modalError = '';
    try {
      const result = await extendClient(client.id, input);
      onClientUpdated(result.client);
      showExtendModal = false;
      notice = `${result.client.name} extended and unblocked.`;
      await loadClientData(client.id);
    } catch (err) {
      modalError = err instanceof Error ? err.message : 'Unable to extend client due dates.';
    } finally {
      submitting = false;
    }
  }
</script>

<div class="space-y-5">
  <div class="flex flex-wrap items-center justify-between gap-3">
    <button type="button" class="btn btn-xs btn-ghost pv-muted" onclick={onBack}>← All clients</button>
    <div class="flex flex-wrap gap-2">
      <button type="button" class="btn btn-xs h-8 min-h-0 justify-center whitespace-nowrap rounded-md border pv-divider bg-base-200 px-2.5 text-xs font-medium text-base-content hover:bg-base-300" onclick={() => { modalError = ''; showEditClient = true; }}>Edit client</button>
      {#if client.status === 'active'}
        <button type="button" class="btn btn-xs h-8 min-h-0 justify-center whitespace-nowrap rounded-md border pv-divider bg-base-200 px-2.5 text-xs font-medium text-base-content hover:bg-base-300" onclick={() => { modalError = ''; showAddPaymentModal = true; }}>Add payment</button>
      {/if}
      {#if client.isBlocked}
        <button type="button" class="btn btn-xs h-8 min-h-0 justify-center whitespace-nowrap rounded-md border pv-divider bg-base-200 px-2.5 text-xs font-medium text-base-content hover:bg-base-300" onclick={() => { modalError = ''; showExtendModal = true; }}>Extend</button>
        <button type="button" class="btn btn-xs btn-error h-8 min-h-0 justify-center whitespace-nowrap rounded-md border border-error px-2.5 text-xs font-medium" onclick={() => { modalError = ''; showUnblockModal = true; }}>Unblock client</button>
      {:else if canBlockClient}
        <button type="button" class="btn btn-xs h-8 min-h-0 justify-center whitespace-nowrap rounded-md border border-error/40 bg-error/10 px-2.5 text-xs font-medium text-error hover:bg-error/20" onclick={() => { modalError = ''; blockReason = ''; showBlockConfirm = true; }}>Block client</button>
      {/if}
      {#if client.status === 'active'}
        <button type="button" class="btn btn-xs btn-ghost h-8 min-h-0" onclick={() => (showArchiveConfirm = true)}>Archive client</button>
      {:else}
        <button type="button" class="btn btn-xs btn-ghost h-8 min-h-0" onclick={handleToggleClientStatus} disabled={submitting}>Reactivate client</button>
      {/if}
    </div>
  </div>

  <section class="pv-panel p-5">
    <div class="flex flex-wrap items-start justify-between gap-3">
      <div>
        <div class="flex flex-wrap items-center gap-2">
          <h2 class="text-lg font-semibold tracking-tight">{client.name}</h2>
          <span class="rounded-full border px-2 py-0.5 text-xs font-medium capitalize {client.status === 'active' ? 'border-success/40 bg-success/10 text-success' : 'pv-divider bg-base-300 pv-muted'}">
            {client.status}
          </span>
          {#if client.isBlocked}
            <span class="rounded-full border border-error/40 bg-error/10 px-2 py-0.5 text-xs font-medium text-error">
              Blocked
            </span>
          {/if}
        </div>
        <p class="mt-1 text-xs pv-muted tabular-nums">
          {client.phone || 'No mobile number recorded.'}
        </p>
      </div>
    </div>
  </section>

  {#if client.isBlocked}
    <div role="status" class="rounded-md border border-error/40 bg-error/10 px-4 py-3 text-xs text-error">
      <p class="font-semibold">
        System Notice: Access is suspended due to pending payment(s){#if client.blockedAt} since {formatDate(client.blockedAt.slice(0, 10))}{/if}.
      </p>
      {#if client.blockReason}
        <p class="mt-0.5 text-base-content/90">Reason: {client.blockReason}</p>
      {/if}
      <p class="mt-1 text-base-content/90">
        Access will be restored automatically only after full payment verification.
      </p>
    </div>
  {/if}

  {#if error}
    <div role="alert" class="rounded-md border border-error/40 bg-error/10 px-3 py-2 text-xs text-error">{error}</div>
  {/if}
  {#if notice}
    <div role="status" class="rounded-md border border-success/40 bg-success/10 px-3 py-2 text-xs text-success">{notice}</div>
  {/if}

  {#if loading}
    <div class="pv-panel p-6 text-center text-xs pv-muted">Loading client payments...</div>
  {:else}
    <section class="pv-panel">
      <div class="flex items-center justify-between border-b pv-divider px-4 py-3">
        <h3 class="text-sm font-semibold">Payments</h3>
        <span class="text-xs pv-muted tabular-nums">{obligations.length} total</span>
      </div>
      {#if obligations.length === 0}
        <div class="p-6 text-center text-xs pv-muted">No payments yet for {client.name}.</div>
      {:else}
        <div class="divide-y pv-divider">
          {#each obligations as item (item.id)}
            <div class="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-xs">
              <div class="min-w-0 flex-1 space-y-1">
                <div class="flex flex-wrap items-center gap-2">
                  <span class="font-medium text-sm">{item.title}</span>
                  <span class="rounded-full border pv-divider bg-base-300 px-2 py-0.5 text-xs capitalize">{item.status}</span>
                </div>
                {#if item.periodTags.length > 0}
                  <div class="flex flex-wrap gap-1">
                    {#each item.periodTags as tag (tag)}
                      <span class="rounded-full border border-primary/40 bg-primary/10 px-2 py-0.5 text-xs font-medium text-primary">{tag}</span>
                    {/each}
                  </div>
                {/if}
                <p class="pv-muted tabular-nums">Due {formatDate(item.dueDate)}</p>
              </div>
              <div class="flex flex-wrap items-center gap-2">
                <span class="font-semibold tabular-nums text-sm">{formatINR(item.outstandingPaise)}</span>
                {#if item.status === 'pending' || item.status === 'partial'}
                  <button
                    type="button"
                    class="btn btn-xs h-8 min-h-0 justify-center whitespace-nowrap rounded-md border border-primary/40 bg-primary/10 px-2.5 text-xs font-medium text-primary hover:bg-primary/20"
                    onclick={() => {
                      modalError = '';
                      payingObligation = item;
                    }}
                  >
                    Mark paid
                  </button>
                  <button
                    type="button"
                    class="btn btn-xs h-8 min-h-0 justify-center whitespace-nowrap rounded-md border border-success/35 bg-success/10 px-2.5 text-xs font-medium text-success hover:bg-success/20"
                    onclick={() => (remindingObligation = item)}
                  >
                    Remind
                  </button>
                {/if}
              </div>
            </div>
          {/each}
        </div>
      {/if}
    </section>
  {/if}
</div>

{#if showEditClient}
  <ClientForm mode="edit" initial={client} {submitting} serverError={modalError} onSave={handleUpdateClient} onCancel={() => (showEditClient = false)} />
{/if}

{#if showAddPaymentModal}
  <AddPaymentModal
    lockedClient={client}
    {catalogServices}
    {submitting}
    serverError={modalError}
    onSave={handleAddClientPayment}
    onCancel={() => (showAddPaymentModal = false)}
  />
{/if}

{#if showBlockConfirm}
  <div class="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4" role="presentation">
    <div role="dialog" aria-modal="true" aria-labelledby="block-client-title" class="pv-panel w-full max-w-sm p-5 shadow-2xl space-y-3">
      <h2 id="block-client-title" class="text-base font-semibold">Apply payment suspension on {client.name}?</h2>
      <p class="text-xs pv-muted">
        Suspends account access due to pending payment(s). Access remains suspended until payments are cleared or extended.
      </p>
      {#if modalError}
        <div role="alert" class="rounded-md border border-error/40 bg-error/10 px-3 py-2 text-xs text-error">{modalError}</div>
      {/if}
      <div>
        <label for="block-reason-input" class="block text-xs font-medium">Reason (optional)</label>
        <input
          id="block-reason-input"
          type="text"
          class="input input-sm mt-1 w-full border pv-divider bg-base-200"
          placeholder="Pending invoice overdue"
          bind:value={blockReason}
          disabled={submitting}
        />
      </div>
      <div class="flex justify-end gap-2 pt-2">
        <button type="button" class="btn btn-sm btn-ghost" onclick={() => (showBlockConfirm = false)} disabled={submitting}>Cancel</button>
        <button type="button" class="btn btn-sm btn-error" onclick={handleBlockClient} disabled={submitting}>
          {submitting ? 'Blocking...' : 'Confirm block'}
        </button>
      </div>
    </div>
  </div>
{/if}

{#if showUnblockModal}
  <UnblockClientModal
    {client}
    openObligations={openObligationsState}
    {expectedOpenCount}
    {submitting}
    serverError={modalError}
    onUnblock={handleUnblockClient}
    onCancel={() => (showUnblockModal = false)}
  />
{/if}

{#if showExtendModal}
  <ExtendClientModal
    {client}
    openObligations={openObligationsState}
    {submitting}
    serverError={modalError}
    onExtend={handleExtendClient}
    onCancel={() => (showExtendModal = false)}
  />
{/if}

{#if showArchiveConfirm}
  <div class="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4" role="presentation">
    <div role="alertdialog" aria-modal="true" aria-labelledby="archive-client-title" class="pv-panel w-full max-w-sm p-5 shadow-2xl space-y-3">
      <h2 id="archive-client-title" class="text-base font-semibold">Archive {client.name}?</h2>
      <p class="text-xs pv-muted">Archived clients keep all payment history intact and can be reactivated anytime.</p>
      <div class="flex justify-end gap-2 pt-2">
        <button type="button" class="btn btn-sm btn-ghost" onclick={() => (showArchiveConfirm = false)} disabled={submitting}>Cancel</button>
        <button type="button" class="btn btn-sm btn-error" onclick={handleToggleClientStatus} disabled={submitting}>Confirm archive</button>
      </div>
    </div>
  </div>
{/if}

{#if payingObligation}
  <RecordPaymentModal obligation={payingObligation} {submitting} serverError={modalError} onSave={handleRecordPayment} onCancel={() => (payingObligation = null)} />
{/if}

{#if remindingObligation}
  <PaymentReminderModal obligation={remindingObligation} {business} onClose={() => (remindingObligation = null)} />
{/if}
