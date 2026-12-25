<script lang="ts">
  import { onMount } from 'svelte';
  import {
    createCatalogService,
    getBusinessProfile,
    listCatalogServices,
    saveBusinessProfile,
    setCatalogServiceStatus,
    updateCatalogService,
    type BusinessProfile,
    type CatalogService,
    type ServiceBillingType
  } from '../lib/api';

  interface Props {
    loadError: string;
  }

  let { loadError }: Props = $props();

  let businessName = $state('');
  let payeeName = $state('');
  let upiId = $state('');
  let qrImageDataUrl = $state('');
  let savingBusiness = $state(false);
  let businessMessage = $state('');
  let businessError = $state('');

  let catalog = $state<CatalogService[]>([]);
  let catalogLoading = $state(true);
  let catalogError = $state('');
  let catalogMessage = $state('');
  let editingId = $state<string | null>(null);
  let svcName = $state('');
  let svcDesc = $state('');
  let svcBillingType = $state<ServiceBillingType>('recurring');
  let savingService = $state(false);

  async function loadSettingsData() {
    catalogLoading = true;
    try {
      const [profile, services] = await Promise.all([
        getBusinessProfile(),
        listCatalogServices('all')
      ]);
      businessName = profile.businessName;
      payeeName = profile.payeeName;
      upiId = profile.upiId;
      qrImageDataUrl = profile.qrImageDataUrl;
      catalog = services;
    } catch (err) {
      catalogError = err instanceof Error ? err.message : 'Unable to load settings.';
    } finally {
      catalogLoading = false;
    }
  }

  onMount(loadSettingsData);

  function handleQrUpload(event: Event) {
    businessError = '';
    businessMessage = '';
    const input = event.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) return;
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
      businessError = 'Upload a PNG, JPEG, or WebP QR code image.';
      input.value = '';
      return;
    }
    if (file.size > 180 * 1024) {
      businessError = 'QR image must be 180 KB or smaller.';
      input.value = '';
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        qrImageDataUrl = reader.result;
      }
    };
    reader.readAsDataURL(file);
  }

  async function handleSaveBusiness(event: SubmitEvent) {
    event.preventDefault();
    if (savingBusiness) return;
    savingBusiness = true;
    businessError = '';
    businessMessage = '';
    try {
      const payload: BusinessProfile = {
        businessName: businessName.trim(),
        payeeName: payeeName.trim(),
        upiId: upiId.trim(),
        qrImageDataUrl
      };
      const saved = await saveBusinessProfile(payload);
      businessName = saved.businessName;
      payeeName = saved.payeeName;
      upiId = saved.upiId;
      qrImageDataUrl = saved.qrImageDataUrl;
      businessMessage = 'Business profile & QR saved.';
    } catch (err) {
      businessError = err instanceof Error ? err.message : 'Unable to save business profile.';
    } finally {
      savingBusiness = false;
    }
  }

  function resetServiceForm() {
    editingId = null;
    svcName = '';
    svcDesc = '';
    svcBillingType = 'recurring';
  }

  function startEditService(svc: CatalogService) {
    editingId = svc.id;
    svcName = svc.name;
    svcDesc = svc.description;
    svcBillingType = svc.billingType;
    catalogError = '';
    catalogMessage = '';
  }

  async function handleSaveService(event: SubmitEvent) {
    event.preventDefault();
    if (savingService) return;
    catalogError = '';
    catalogMessage = '';
    if (!svcName.trim()) {
      catalogError = 'Service name is required.';
      return;
    }
    savingService = true;
    try {
      const input = {
        name: svcName.trim(),
        description: svcDesc.trim(),
        defaultAmountPaise: 0,
        billingType: svcBillingType
      };
      if (editingId) {
        await updateCatalogService(editingId, input);
        catalogMessage = 'Catalog service updated.';
      } else {
        await createCatalogService(input);
        catalogMessage = 'Catalog service added.';
      }
      resetServiceForm();
      catalog = await listCatalogServices('all');
    } catch (err) {
      catalogError = err instanceof Error ? err.message : 'Unable to save catalog service.';
    } finally {
      savingService = false;
    }
  }

  async function handleToggleCatalogStatus(svc: CatalogService) {
    catalogError = '';
    try {
      const next = svc.status === 'active' ? 'archived' : 'active';
      await setCatalogServiceStatus(svc.id, next);
      catalog = await listCatalogServices('all');
    } catch (err) {
      catalogError = err instanceof Error ? err.message : 'Unable to update service status.';
    }
  }
</script>

<div class="space-y-6">
  <header>
    <h1 class="text-xl font-semibold tracking-tight">Settings</h1>
    <p class="mt-0.5 text-xs pv-muted">Manage your payment QR code and reusable service catalog.</p>
  </header>

  {#if loadError}
    <div role="alert" class="rounded-md border border-warning/40 bg-warning/10 px-3 py-2 text-xs text-warning">{loadError}</div>
  {/if}

  <section class="pv-panel p-5 space-y-4">
    <div>
      <h2 class="text-sm font-semibold">Business &amp; Payment QR</h2>
      <p class="mt-0.5 text-xs pv-muted">Used in PDF estimates and WhatsApp reminders. Upload your UPI QR image once and reuse it everywhere.</p>
    </div>

    {#if businessError}
      <div role="alert" class="rounded-md border border-error/40 bg-error/10 px-3 py-2 text-xs text-error">{businessError}</div>
    {/if}
    {#if businessMessage}
      <div role="status" class="rounded-md border border-success/40 bg-success/10 px-3 py-2 text-xs text-success">{businessMessage}</div>
    {/if}

    <form class="space-y-4" onsubmit={handleSaveBusiness} novalidate>
      <div class="grid gap-3 sm:grid-cols-3">
        <div>
          <label for="biz-name" class="block text-xs font-medium">Business name</label>
          <input id="biz-name" type="text" class="input input-sm mt-1 w-full border pv-divider bg-base-200" placeholder="e.g. Shah Advisory" bind:value={businessName} />
        </div>
        <div>
          <label for="biz-payee" class="block text-xs font-medium">Payee name</label>
          <input id="biz-payee" type="text" class="input input-sm mt-1 w-full border pv-divider bg-base-200" placeholder="Account holder name" bind:value={payeeName} />
        </div>
        <div>
          <label for="biz-upi" class="block text-xs font-medium">UPI ID</label>
          <input id="biz-upi" type="text" class="input input-sm mt-1 w-full border pv-divider bg-base-200" placeholder="name@upi" bind:value={upiId} />
        </div>
      </div>

      <div class="flex flex-wrap items-center gap-4 rounded-md border pv-divider bg-base-200/60 p-3.5">
        {#if qrImageDataUrl}
          <img src={qrImageDataUrl} alt="Uploaded payment QR" class="h-24 w-24 rounded border pv-divider bg-white object-contain p-1" />
        {:else}
          <div class="flex h-24 w-24 items-center justify-center rounded border border-dashed pv-divider text-[11px] pv-muted text-center px-2">
            No QR uploaded
          </div>
        {/if}
        <div class="space-y-2 min-w-0">
          <label for="biz-qr-file" class="block text-xs font-medium">Payment QR image (PNG, JPEG, WebP · max 180 KB)</label>
          <div class="flex flex-wrap items-center gap-2">
            <input id="biz-qr-file" type="file" accept="image/png,image/jpeg,image/webp" class="file-input file-input-xs max-w-full border pv-divider bg-base-100" onchange={handleQrUpload} />
            {#if qrImageDataUrl}
              <button type="button" class="btn btn-xs btn-ghost text-error" onclick={() => (qrImageDataUrl = '')}>Remove QR</button>
            {/if}
          </div>
        </div>
      </div>

      <div class="flex justify-end">
        <button type="submit" class="btn btn-sm btn-primary" disabled={savingBusiness}>
          {savingBusiness ? 'Saving...' : 'Save business & QR'}
        </button>
      </div>
    </form>
  </section>

  <section class="pv-panel p-5 space-y-4">
    <div>
      <h2 class="text-sm font-semibold">Service catalog</h2>
      <p class="mt-0.5 text-xs pv-muted">Register your N reusable services as One-time or Recurring. Set exact period and client-specific pricing on each estimate.</p>
    </div>

    {#if catalogError}
      <div role="alert" class="rounded-md border border-error/40 bg-error/10 px-3 py-2 text-xs text-error">{catalogError}</div>
    {/if}
    {#if catalogMessage}
      <div role="status" class="rounded-md border border-success/40 bg-success/10 px-3 py-2 text-xs text-success">{catalogMessage}</div>
    {/if}

    <form class="grid gap-3 rounded-md border pv-divider bg-base-200/60 p-3.5 sm:grid-cols-12 items-end" onsubmit={handleSaveService} novalidate>
      <div class="sm:col-span-5">
        <label for="cat-name" class="block text-[11px] font-medium">Service name *</label>
        <input id="cat-name" type="text" class="input input-sm mt-1 w-full border pv-divider bg-base-100" placeholder="e.g. GST Filing" bind:value={svcName} />
      </div>
      <div class="sm:col-span-4">
        <span class="block text-[11px] font-medium mb-1">Type</span>
        <div role="group" aria-label="Service billing type" class="grid grid-cols-2 rounded-md border pv-divider bg-base-100 p-0.5">
          <button
            type="button"
            aria-pressed={svcBillingType === 'recurring'}
            class="rounded px-2 py-1 text-xs font-medium transition-colors {svcBillingType === 'recurring'
              ? 'bg-primary text-primary-content'
              : 'pv-muted hover:text-base-content'}"
            onclick={() => (svcBillingType = 'recurring')}
          >
            Recurring
          </button>
          <button
            type="button"
            aria-pressed={svcBillingType === 'one_time'}
            class="rounded px-2 py-1 text-xs font-medium transition-colors {svcBillingType === 'one_time'
              ? 'bg-primary text-primary-content'
              : 'pv-muted hover:text-base-content'}"
            onclick={() => (svcBillingType = 'one_time')}
          >
            One-time
          </button>
        </div>
      </div>
      <div class="sm:col-span-3 flex gap-1.5 justify-end">
        {#if editingId}
          <button type="button" class="btn btn-sm btn-ghost" onclick={resetServiceForm}>Cancel</button>
        {/if}
        <button type="submit" class="btn btn-sm btn-primary" disabled={savingService}>
          {savingService ? 'Saving...' : editingId ? 'Update' : 'Add service'}
        </button>
      </div>
      <div class="sm:col-span-12">
        <label for="cat-desc" class="block text-[11px] font-medium">Description</label>
        <input id="cat-desc" type="text" class="input input-sm mt-1 w-full border pv-divider bg-base-100" placeholder="Optional internal note" bind:value={svcDesc} />
      </div>
    </form>

    {#if catalogLoading}
      <p class="text-xs pv-muted">Loading service catalog...</p>
    {:else if catalog.length === 0}
      <p class="text-xs pv-muted">No services registered yet. Add your first service above.</p>
    {:else}
      <div class="divide-y pv-divider rounded-md border pv-divider">
        {#each catalog as svc (svc.id)}
          <div class="flex flex-wrap items-center justify-between gap-3 px-3.5 py-2.5 text-xs">
            <div class="min-w-0">
              <div class="flex flex-wrap items-center gap-2">
                <span class="font-medium truncate">{svc.name}</span>
                <span class="rounded border px-1.5 py-0.5 text-[10px] font-medium {svc.billingType === 'recurring' ? 'border-primary/40 bg-primary/10 text-primary' : 'pv-divider pv-muted'}">
                  {svc.billingType === 'recurring' ? 'Recurring' : 'One-time'}
                </span>
                {#if svc.status === 'archived'}
                  <span class="rounded border pv-divider px-1.5 py-0.5 text-[10px] pv-muted">Archived</span>
                {/if}
              </div>
              {#if svc.description}
                <p class="pv-muted mt-0.5">{svc.description}</p>
              {/if}
            </div>
            <div class="flex gap-1.5">
              <button type="button" class="btn btn-xs btn-ghost" onclick={() => startEditService(svc)}>Edit</button>
              <button type="button" class="btn btn-xs btn-ghost" onclick={() => handleToggleCatalogStatus(svc)}>
                {svc.status === 'active' ? 'Archive' : 'Restore'}
              </button>
            </div>
          </div>
        {/each}
      </div>
    {/if}
  </section>
</div>
