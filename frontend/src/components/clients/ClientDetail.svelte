<script lang="ts">
  import ClientForm from './ClientForm.svelte';
  import EstimateForm from '../estimates/EstimateForm.svelte';
  import PaymentReminderModal from '../payments/PaymentReminderModal.svelte';
  import RecordPaymentModal from '../payments/RecordPaymentModal.svelte';
  import {
    createEstimate,
    getBusinessProfile,
    listCatalogServices,
    listEstimates,
    listObligations,
    recordPayment,
    setClientStatus,
    setEstimateStatus,
    updateClient,
    type BusinessProfile,
    type CatalogService,
    type Client,
    type ClientInput,
    type Estimate,
    type EstimateInput,
    type Obligation,
    type RecordPaymentInput
  } from '../../lib/api';
  import { openPrintableEstimate } from '../../lib/estimatePdf';
  import { formatDate, formatINR, formatPeriod } from '../../lib/format';
  import { buildEstimateWhatsAppMessage, buildWhatsAppUrl } from '../../lib/whatsapp';

  interface Props {
    client: Client;
    onBack: () => void;
    onClientUpdated: (client: Client) => void;
  }

  let { client, onBack, onClientUpdated }: Props = $props();

  let estimates = $state<Estimate[]>([]);
  let obligations = $state<Obligation[]>([]);
  let catalogServices = $state<CatalogService[]>([]);
  let business = $state<BusinessProfile | null>(null);
  let loading = $state(true);
  let error = $state('');
  let notice = $state('');

  let showEditClient = $state(false);
  let showArchiveConfirm = $state(false);
  let showEstimateForm = $state(false);
  let payingObligation = $state<Obligation | null>(null);
  let remindingObligation = $state<Obligation | null>(null);
  let submitting = $state(false);
  let modalError = $state('');

  let loadedClientId = '';

  async function loadClientData(clientId: string) {
    loading = true;
    error = '';
    try {
      const [estPage, obPage, catalog, profile] = await Promise.all([
        listEstimates(clientId, 'all', 25, 0),
        listObligations('all', clientId, 25, 0),
        listCatalogServices('active'),
        getBusinessProfile()
      ]);
      if (clientId !== client.id) return;
      estimates = estPage.items;
      obligations = obPage.items;
      catalogServices = catalog;
      business = profile;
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

  async function handleCreateEstimate(input: EstimateInput) {
    submitting = true;
    modalError = '';
    try {
      const created = await createEstimate(input);
      showEstimateForm = false;
      notice = `Created ${created.estimateNumber}.`;
      await loadClientData(client.id);
    } catch (err) {
      modalError = err instanceof Error ? err.message : 'Unable to create estimate.';
    } finally {
      submitting = false;
    }
  }

  async function handleApproveEstimate(est: Estimate) {
    error = '';
    try {
      await setEstimateStatus(est.id, 'approved');
      notice = `${est.estimateNumber} approved.`;
      await loadClientData(client.id);
    } catch (err) {
      error = err instanceof Error ? err.message : 'Unable to approve estimate.';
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
</script>

<div class="space-y-5">
  <div class="flex flex-wrap items-center justify-between gap-3">
    <button type="button" class="btn btn-xs btn-ghost pv-muted" onclick={onBack}>← All clients</button>
    <div class="flex gap-2">
      <button type="button" class="btn btn-xs btn-outline" onclick={() => { modalError = ''; showEditClient = true; }}>Edit client</button>
      {#if client.status === 'active'}
        <button type="button" class="btn btn-xs btn-ghost" onclick={() => (showArchiveConfirm = true)}>Archive client</button>
      {:else}
        <button type="button" class="btn btn-xs btn-ghost" onclick={handleToggleClientStatus} disabled={submitting}>Reactivate client</button>
      {/if}
      <button type="button" class="btn btn-xs btn-primary" onclick={() => { modalError = ''; showEstimateForm = true; }}>New estimate</button>
    </div>
  </div>

  <section class="pv-panel p-5">
    <div class="flex flex-wrap items-start justify-between gap-3">
      <div>
        <div class="flex items-center gap-2">
          <h2 class="text-lg font-semibold tracking-tight">{client.name}</h2>
          <span class="rounded-full border px-2 py-0.5 text-[10.5px] font-medium capitalize {client.status === 'active' ? 'border-success/40 bg-success/10 text-success' : 'pv-divider bg-base-300 pv-muted'}">
            {client.status}
          </span>
        </div>
        <p class="mt-1 text-xs pv-muted">
          {[client.contactName, client.phone, client.email].filter(Boolean).join(' · ') || 'No contact details recorded.'}
        </p>
        {#if client.notes}
          <p class="mt-2 text-xs pv-muted whitespace-pre-wrap">{client.notes}</p>
        {/if}
      </div>
    </div>
  </section>

  {#if error}
    <div role="alert" class="rounded-md border border-error/40 bg-error/10 px-3 py-2 text-xs text-error">{error}</div>
  {/if}
  {#if notice}
    <div role="status" class="rounded-md border border-success/40 bg-success/10 px-3 py-2 text-xs text-success">{notice}</div>
  {/if}

  {#if loading}
    <div class="pv-panel p-6 text-center text-xs pv-muted">Loading client estimates and payments...</div>
  {:else}
    <section class="pv-panel">
      <div class="flex items-center justify-between border-b pv-divider px-4 py-3">
        <h3 class="text-[13px] font-semibold">Estimates</h3>
        <span class="text-[11px] pv-muted tabular-nums">{estimates.length} total</span>
      </div>
      {#if estimates.length === 0}
        <div class="p-6 text-center text-xs pv-muted">No estimates yet for {client.name}. Create a package estimate using New estimate.</div>
      {:else}
        <div class="divide-y pv-divider">
          {#each estimates as est (est.id)}
            <div class="flex flex-wrap items-start justify-between gap-3 px-4 py-3 text-xs">
              <div class="min-w-0 flex-1 space-y-0.5">
                <div class="flex flex-wrap items-center gap-2">
                  <span class="font-mono text-[11px] pv-muted tabular-nums">{est.estimateNumber}</span>
                  <span class="rounded-full border pv-divider bg-base-300 px-2 py-0.5 text-[10.5px] capitalize">{est.status}</span>
                  <span class="rounded border border-primary/40 bg-primary/10 px-1.5 py-0.5 text-[10.5px] text-primary">{formatPeriod(est.billingTerm, est.customDays)}</span>
                </div>
                <p class="text-sm font-medium">{est.title}</p>
                <p class="pv-muted">{est.items.map((i) => i.serviceName).join(', ')}</p>
              </div>
              <div class="flex flex-col items-end gap-1.5">
                <span class="text-sm font-semibold tabular-nums">{formatINR(est.totalPaise)}</span>
                <div class="flex gap-1">
                  <button type="button" class="btn btn-xs btn-ghost" onclick={() => openPrintableEstimate(est, business)}>Download PDF</button>
                  <button type="button" class="btn btn-xs btn-ghost text-success" onclick={() => window.open(buildWhatsAppUrl(client.phone, buildEstimateWhatsAppMessage(est, business)), '_blank', 'noopener,noreferrer')}>WhatsApp</button>
                  {#if est.status === 'draft' || est.status === 'sent'}
                    <button type="button" class="btn btn-xs btn-outline" onclick={() => handleApproveEstimate(est)}>Approve</button>
                  {/if}
                </div>
              </div>
            </div>
          {/each}
        </div>
      {/if}
    </section>

    <section class="pv-panel">
      <div class="flex items-center justify-between border-b pv-divider px-4 py-3">
        <h3 class="text-[13px] font-semibold">Payments</h3>
        <span class="text-[11px] pv-muted tabular-nums">{obligations.length} total</span>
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
                  <span class="rounded-full border pv-divider bg-base-300 px-2 py-0.5 text-[10.5px] capitalize">{item.status}</span>
                </div>
                {#if item.periodTags.length > 0}
                  <div class="flex flex-wrap gap-1">
                    {#each item.periodTags as tag (tag)}
                      <span class="rounded-full border border-primary/40 bg-primary/10 px-2 py-0.5 text-[10px] font-medium text-primary">{tag}</span>
                    {/each}
                  </div>
                {/if}
                <p class="pv-muted tabular-nums">Due {formatDate(item.dueDate)}</p>
              </div>
              <div class="flex items-center gap-2">
                <span class="font-semibold tabular-nums text-sm">{formatINR(item.outstandingPaise)}</span>
                {#if item.status === 'pending' || item.status === 'partial'}
                  <button type="button" class="btn btn-xs btn-ghost text-success" onclick={() => (remindingObligation = item)}>Remind (QR)</button>
                  <button type="button" class="btn btn-xs btn-primary" onclick={() => (payingObligation = item)}>Mark paid</button>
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

{#if showArchiveConfirm}
  <div class="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4" role="presentation">
    <div role="alertdialog" aria-modal="true" aria-labelledby="archive-client-title" class="pv-panel w-full max-w-sm p-5 shadow-2xl space-y-3">
      <h2 id="archive-client-title" class="text-[15px] font-semibold">Archive {client.name}?</h2>
      <p class="text-xs pv-muted">Archived clients keep all estimates and payment history intact and can be reactivated anytime.</p>
      <div class="flex justify-end gap-2 pt-2">
        <button type="button" class="btn btn-sm btn-ghost" onclick={() => (showArchiveConfirm = false)} disabled={submitting}>Cancel</button>
        <button type="button" class="btn btn-sm btn-error" onclick={handleToggleClientStatus} disabled={submitting}>Confirm archive</button>
      </div>
    </div>
  </div>
{/if}

{#if showEstimateForm}
  <EstimateForm clients={[client]} {catalogServices} initialClientId={client.id} {submitting} serverError={modalError} onSave={handleCreateEstimate} onCancel={() => (showEstimateForm = false)} />
{/if}

{#if payingObligation}
  <RecordPaymentModal obligation={payingObligation} {submitting} serverError={modalError} onSave={handleRecordPayment} onCancel={() => (payingObligation = null)} />
{/if}

{#if remindingObligation}
  <PaymentReminderModal obligation={remindingObligation} {business} onClose={() => (remindingObligation = null)} />
{/if}
