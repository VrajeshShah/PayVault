<script lang="ts">
  import { onMount } from 'svelte';
  import EstimateForm from '../components/estimates/EstimateForm.svelte';
  import {
    createEstimate,
    getBusinessProfile,
    listCatalogServices,
    listEstimates,
    setEstimateStatus,
    updateEstimate,
    type BusinessProfile,
    type CatalogService,
    type Estimate,
    type EstimateInput,
    type EstimateStatus
  } from '../lib/api';
  import { buildEstimatePdfBlob, openPrintableEstimate } from '../lib/estimatePdf';
  import { formatDate, formatINR, formatPeriod } from '../lib/format';
  import { copyBlobToClipboard, renderEstimateCard } from '../lib/shareCard';
  import { buildEstimateWhatsAppMessage, buildWhatsAppUrl } from '../lib/whatsapp';

  const statusTabs: { key: 'all' | EstimateStatus; label: string }[] = [
    { key: 'all', label: 'All' },
    { key: 'draft', label: 'Draft' },
    { key: 'sent', label: 'Sent' },
    { key: 'approved', label: 'Approved' },
    { key: 'declined', label: 'Declined' }
  ];

  const PAGE_LIMIT = 25;

  let activeFilter = $state<'all' | EstimateStatus>('all');
  let estimates = $state<Estimate[]>([]);
  let total = $state(0);
  let offset = $state(0);
  let loading = $state(true);
  let error = $state('');
  let notice = $state('');

  let catalogServices = $state<CatalogService[]>([]);
  let business = $state<BusinessProfile | null>(null);

  let showForm = $state(false);
  let editingEstimate = $state<Estimate | null>(null);
  let submitting = $state(false);
  let formError = $state('');

  const canShareFiles = $derived(
    typeof navigator !== 'undefined' && typeof navigator.canShare === 'function'
  );

  function statusBadgeClass(status: EstimateStatus): string {
    if (status === 'approved') return 'border-success/40 bg-success/10 text-success';
    if (status === 'sent') return 'border-warning/40 bg-warning/10 text-warning';
    if (status === 'declined') return 'border-error/40 bg-error/10 text-error';
    return 'pv-divider bg-base-300 pv-muted';
  }

  async function loadEstimates(nextOffset = 0, status = activeFilter) {
    loading = true;
    error = '';
    try {
      const page = await listEstimates('', status, PAGE_LIMIT, nextOffset);
      estimates = page.items;
      total = page.total;
      offset = page.offset;
    } catch (err) {
      error = err instanceof Error ? err.message : 'Unable to load estimates.';
    } finally {
      loading = false;
    }
  }

  async function loadSupportData() {
    const [catalog, profile] = await Promise.all([
      listCatalogServices('active'),
      getBusinessProfile()
    ]);
    catalogServices = catalog;
    business = profile;
  }

  onMount(async () => {
    await Promise.all([loadEstimates(0), loadSupportData().catch(() => undefined)]);
  });

  async function handleFilterChange(status: 'all' | EstimateStatus) {
    activeFilter = status;
    await loadEstimates(0, status);
  }

  async function openNewEstimate() {
    formError = '';
    notice = '';
    editingEstimate = null;
    await loadSupportData().catch(() => undefined);
    showForm = true;
  }

  async function openEditEstimate(est: Estimate) {
    formError = '';
    notice = '';
    editingEstimate = est;
    await loadSupportData().catch(() => undefined);
    showForm = true;
  }

  async function handleSave(input: EstimateInput) {
    submitting = true;
    formError = '';
    try {
      if (editingEstimate) {
        await updateEstimate(editingEstimate.id, input);
        notice = `Updated ${editingEstimate.estimateNumber}.`;
      } else {
        const created = await createEstimate(input);
        notice = `Created ${created.estimateNumber}.`;
      }
      showForm = false;
      editingEstimate = null;
      await loadEstimates(0);
    } catch (err) {
      formError = err instanceof Error ? err.message : 'Unable to save estimate.';
    } finally {
      submitting = false;
    }
  }

  async function handleStatus(est: Estimate, status: 'sent' | 'approved' | 'declined') {
    error = '';
    notice = '';
    try {
      await setEstimateStatus(est.id, status);
      notice = `${est.estimateNumber} marked as ${status}.`;
      await loadEstimates(offset);
    } catch (err) {
      error = err instanceof Error ? err.message : 'Unable to update estimate status.';
    }
  }

  function handlePrintPdf(est: Estimate) {
    const ok = openPrintableEstimate(est, business);
    if (!ok) {
      error = 'Popup blocked. Allow popups to open the printable PDF estimate.';
    }
  }

  function downloadPdfBlob(blob: Blob, filename: string) {
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function handleSendWhatsApp(est: Estimate) {
    // Construct ClipboardItem synchronously inside click handler for Safari compatibility.
    const copiedPromise = copyBlobToClipboard(renderEstimateCard(est, business));
    const msg = buildEstimateWhatsAppMessage(est, business);
    const url = buildWhatsAppUrl(est.clientPhone, msg);
    window.open(url, '_blank', 'noopener,noreferrer');
    copiedPromise.then((ok) => {
      if (ok) {
        notice = 'Card copied — press ⌘V / Ctrl+V';
      }
    });
    if (est.status === 'draft') {
      handleStatus(est, 'sent').catch(() => undefined);
    }
  }

  async function handleSharePdf(est: Estimate) {
    error = '';
    const msg = buildEstimateWhatsAppMessage(est, business);
    const filename = `${est.estimateNumber}.pdf`;
    const pdfBlob = buildEstimatePdfBlob(est, business);
    try {
      const file = new File([pdfBlob], filename, { type: 'application/pdf' });
      if (navigator.canShare?.({ files: [file] })) {
        await navigator.share({ files: [file], text: msg });
        if (est.status === 'draft') {
          handleStatus(est, 'sent').catch(() => undefined);
        }
        return;
      }
      downloadPdfBlob(pdfBlob, filename);
    } catch {
      // User dismissed share sheet; ignore silently.
    }
  }
</script>

<div class="space-y-5">
  <header class="flex flex-wrap items-end justify-between gap-3">
    <div>
      <h1 class="text-xl font-semibold tracking-tight">Estimates</h1>
      <p class="mt-0.5 text-xs pv-muted">Bundle services into clean package quotes, download PDFs, and share via WhatsApp. Record payments separately under Payments.</p>
    </div>
    <button type="button" class="btn btn-sm btn-primary" onclick={openNewEstimate} disabled={catalogServices.length === 0}>
      New estimate
    </button>
  </header>

  {#if !loading && catalogServices.length === 0}
    <div role="status" class="rounded-md border border-warning/40 bg-warning/10 px-3 py-2 text-xs text-warning">
      No services available. Add services in Settings to create estimates.
    </div>
  {/if}

  <div class="flex flex-wrap gap-1.5" role="tablist" aria-label="Estimate status filter">
    {#each statusTabs as tab}
      <button
        type="button"
        role="tab"
        aria-selected={activeFilter === tab.key}
        class="rounded-md px-2.5 py-1 text-xs font-medium transition-colors {activeFilter === tab.key
          ? 'bg-base-300 text-base-content'
          : 'pv-muted hover:bg-base-300/50 hover:text-base-content'}"
        onclick={() => handleFilterChange(tab.key)}
      >
        {tab.label}
      </button>
    {/each}
  </div>

  {#if error}
    <div role="alert" class="rounded-md border border-error/40 bg-error/10 px-3 py-2 text-xs text-error">{error}</div>
  {/if}
  {#if notice}
    <div role="status" class="rounded-md border border-success/40 bg-success/10 px-3 py-2 text-xs text-success">{notice}</div>
  {/if}

  {#if loading}
    <div class="pv-panel p-8 text-center text-xs pv-muted">Loading estimates...</div>
  {:else if estimates.length === 0}
    <div class="pv-panel p-10 text-center">
      <p class="text-sm font-medium">{catalogServices.length === 0 ? 'No services yet' : 'No estimates yet'}</p>
      <p class="mt-1 text-xs pv-muted">
        {catalogServices.length === 0
          ? 'Add active services in Settings before creating estimates.'
          : 'Create a package estimate using services registered in Settings.'}
      </p>
    </div>
  {:else}
    <div class="pv-panel divide-y pv-divider overflow-hidden">
      {#each estimates as est (est.id)}
        <div class="pv-row-hover p-4 transition-colors">
          <div class="flex flex-wrap items-start justify-between gap-3">
            <div class="min-w-0 flex-1 space-y-1">
              <div class="flex flex-wrap items-center gap-2">
                <span class="font-mono text-xs pv-muted tabular-nums">{est.estimateNumber}</span>
                <span class="rounded-full border px-2 py-0.5 text-[10.5px] font-medium capitalize {statusBadgeClass(est.status)}">
                  {est.status}
                </span>
                <span class="rounded border border-primary/40 bg-primary/10 px-1.5 py-0.5 text-[10.5px] font-medium text-primary">
                  {formatPeriod(est.billingTerm, est.customDays)}
                </span>
                <span class="text-xs pv-muted">· {est.clientName}</span>
                {#if est.dueDate}
                  <span class="text-xs pv-muted tabular-nums">· Valid until {formatDate(est.dueDate)}</span>
                {/if}
              </div>
              <p class="text-sm font-medium truncate">{est.title}</p>
              <div class="flex flex-wrap gap-x-3 gap-y-0.5 text-[11.5px] pv-muted">
                {#each est.items as item (item.id)}
                  <span>{item.serviceName}: <span class="tabular-nums">{formatINR(item.amountPaise)}</span></span>
                {/each}
              </div>
            </div>

            <div class="flex shrink-0 flex-col items-end gap-2">
              <span class="text-sm font-semibold tabular-nums">{formatINR(est.totalPaise)}</span>
              <div class="flex flex-wrap justify-end gap-1.5">
                <button type="button" class="btn btn-xs btn-ghost" onclick={() => handlePrintPdf(est)}>Download PDF</button>
                {#if canShareFiles}
                  <button type="button" class="btn btn-xs btn-ghost" onclick={() => handleSharePdf(est)}>Share PDF</button>
                {/if}
                <button type="button" class="btn btn-xs btn-ghost text-success" onclick={() => handleSendWhatsApp(est)}>Open WhatsApp</button>
                <button type="button" class="btn btn-xs btn-ghost" onclick={() => openEditEstimate(est)}>Edit</button>
                {#if est.status === 'draft' || est.status === 'sent'}
                  <button type="button" class="btn btn-xs btn-outline" onclick={() => handleStatus(est, 'approved')}>Approve</button>
                {/if}
              </div>
            </div>
          </div>
        </div>
      {/each}
    </div>

    {#if total > PAGE_LIMIT}
      <div class="flex items-center justify-between text-xs pv-muted">
        <span class="tabular-nums">Showing {offset + 1}–{Math.min(offset + estimates.length, total)} of {total}</span>
        <div class="flex gap-1.5">
          <button type="button" class="btn btn-xs btn-ghost" disabled={offset === 0} onclick={() => loadEstimates(Math.max(0, offset - PAGE_LIMIT))}>Previous</button>
          <button type="button" class="btn btn-xs btn-ghost" disabled={offset + PAGE_LIMIT >= total} onclick={() => loadEstimates(offset + PAGE_LIMIT)}>Next</button>
        </div>
      </div>
    {/if}
  {/if}
</div>

{#if showForm}
  <EstimateForm
    {catalogServices}
    existingEstimate={editingEstimate}
    {submitting}
    serverError={formError}
    onSave={handleSave}
    onCancel={() => {
      showForm = false;
      editingEstimate = null;
    }}
  />
{/if}
