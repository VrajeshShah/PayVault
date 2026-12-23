<script lang="ts">
  import {
    createService,
    listServices,
    setClientStatus,
    setServiceStatus,
    updateClient,
    updateService,
    type Client,
    type ClientInput,
    type Service,
    type ServiceInput,
    type ServiceStatus
  } from '../../lib/api';
  import ClientForm from './ClientForm.svelte';
  import ServiceForm from './ServiceForm.svelte';

  interface Props {
    client: Client;
    onBack: () => void;
    onClientUpdated: (updated: Client) => void;
  }

  const PAGE_LIMIT = 25;

  let { client, onBack, onClientUpdated }: Props = $props();

  let services = $state<Service[]>([]);
  let totalServices = $state(0);
  let offset = $state(0);
  let loadingServices = $state(true);
  let errorMessage = $state('');

  let showEditClient = $state(false);
  let savingClient = $state(false);
  let clientFormError = $state('');

  let confirmingArchive = $state(false);
  let updatingClientStatus = $state(false);

  let serviceModalMode = $state<'create' | 'edit' | null>(null);
  let editingService = $state<Service | null>(null);
  let savingService = $state(false);
  let serviceFormError = $state('');

  let restrictingService = $state<Service | null>(null);
  let restrictionReason = $state('');
  let updatingServiceId = $state<string | null>(null);

  let activeClientId = '';

  function formatError(err: unknown, fallback: string): string {
    return err instanceof Error && err.message ? err.message : fallback;
  }

  function formatDate(iso: string): string {
    if (!iso) return '';
    const parsed = new Date(iso);
    if (Number.isNaN(parsed.getTime())) return iso;
    return parsed.toISOString().slice(0, 10);
  }

  async function loadServices(clientId: string, nextOffset: number) {
    loadingServices = true;
    errorMessage = '';
    try {
      const page = await listServices({
        clientId,
        limit: PAGE_LIMIT,
        offset: nextOffset
      });
      if (clientId !== client.id) return;
      services = page.items;
      totalServices = page.total;
      offset = page.offset;
    } catch (err) {
      if (clientId !== client.id) return;
      errorMessage = formatError(err, 'Unable to load services for this client.');
    } finally {
      if (clientId === client.id) {
        loadingServices = false;
      }
    }
  }

  $effect(() => {
    const id = client.id;
    if (id !== activeClientId) {
      activeClientId = id;
      confirmingArchive = false;
      restrictingService = null;
      void loadServices(id, 0);
    }
  });

  async function handleClientSave(input: ClientInput) {
    savingClient = true;
    clientFormError = '';
    try {
      const updated = await updateClient(client.id, input);
      onClientUpdated(updated);
      showEditClient = false;
    } catch (err) {
      clientFormError = formatError(err, 'Unable to update client.');
    } finally {
      savingClient = false;
    }
  }

  async function handleToggleClientStatus() {
    updatingClientStatus = true;
    errorMessage = '';
    const nextStatus = client.status === 'archived' ? 'active' : 'archived';
    try {
      const updated = await setClientStatus(client.id, nextStatus);
      onClientUpdated(updated);
      confirmingArchive = false;
    } catch (err) {
      errorMessage = formatError(err, 'Unable to update client status.');
    } finally {
      updatingClientStatus = false;
    }
  }

  function openCreateService() {
    editingService = null;
    serviceFormError = '';
    serviceModalMode = 'create';
  }

  function openEditService(service: Service) {
    editingService = service;
    serviceFormError = '';
    serviceModalMode = 'edit';
  }

  async function handleServiceSave(input: ServiceInput) {
    savingService = true;
    serviceFormError = '';
    try {
      if (serviceModalMode === 'edit' && editingService) {
        await updateService(editingService.id, input);
      } else {
        await createService(input);
      }
      serviceModalMode = null;
      editingService = null;
      await loadServices(client.id, offset);
    } catch (err) {
      serviceFormError = formatError(err, 'Unable to save service.');
    } finally {
      savingService = false;
    }
  }

  function openRestrictPrompt(service: Service) {
    restrictingService = service;
    restrictionReason = service.restrictionReason ?? '';
    errorMessage = '';
  }

  async function handleServiceStatus(service: Service, status: ServiceStatus, reason: string) {
    updatingServiceId = service.id;
    errorMessage = '';
    try {
      await setServiceStatus(service.id, status, reason);
      restrictingService = null;
      restrictionReason = '';
      await loadServices(client.id, offset);
    } catch (err) {
      errorMessage = formatError(err, 'Unable to update service status.');
    } finally {
      updatingServiceId = null;
    }
  }

  const rangeStart = $derived(totalServices === 0 ? 0 : offset + 1);
  const rangeEnd = $derived(Math.min(offset + services.length, totalServices));
  const hasPrev = $derived(offset > 0);
  const hasNext = $derived(offset + PAGE_LIMIT < totalServices);

  function serviceBadgeClass(status: string): string {
    if (status === 'restricted') return 'border-warning/40 bg-warning/10 text-warning';
    if (status === 'inactive') return 'pv-divider bg-base-200 pv-muted';
    return 'border-success/40 bg-success/10 text-success';
  }

  function serviceStatusLabel(status: string): string {
    if (status === 'restricted') return 'Restricted';
    if (status === 'inactive') return 'Inactive';
    return 'Active';
  }
</script>

<div class="space-y-6">
  <div class="flex flex-wrap items-center justify-between gap-3">
    <button
      type="button"
      class="btn btn-sm btn-ghost -ml-2 gap-1.5"
      onclick={onBack}
    >
      <span aria-hidden="true">&larr;</span>
      <span>Back to clients</span>
    </button>
    <div class="flex flex-wrap items-center gap-2">
      <button
        type="button"
        class="btn btn-sm btn-outline border pv-divider"
        onclick={() => {
          clientFormError = '';
          showEditClient = true;
        }}
      >
        Edit client
      </button>
      {#if client.status === 'archived'}
        <button
          type="button"
          class="btn btn-sm btn-outline border pv-divider"
          disabled={updatingClientStatus}
          onclick={handleToggleClientStatus}
        >
          {updatingClientStatus ? 'Updating...' : 'Reactivate client'}
        </button>
      {:else}
        <button
          type="button"
          class="btn btn-sm btn-outline border pv-divider"
          disabled={updatingClientStatus}
          onclick={() => (confirmingArchive = true)}
        >
          Archive client
        </button>
      {/if}
    </div>
  </div>

  {#if errorMessage}
    <div role="alert" class="rounded-md border border-error/40 bg-error/10 px-4 py-3 text-sm text-error">
      {errorMessage}
    </div>
  {/if}

  {#if confirmingArchive}
    <div role="alertdialog" aria-labelledby="archive-confirm-title" class="pv-panel border-warning/40 bg-warning/5 px-5 py-4">
      <h2 id="archive-confirm-title" class="text-sm font-semibold">Archive {client.name}?</h2>
      <p class="mt-1 text-xs pv-muted">
        Archiving hides this client from the active list without deleting client history or services. You can reactivate it at any time.
      </p>
      <div class="mt-3 flex items-center gap-2">
        <button
          type="button"
          class="btn btn-sm btn-warning"
          disabled={updatingClientStatus}
          onclick={handleToggleClientStatus}
        >
          {updatingClientStatus ? 'Archiving...' : 'Confirm archive'}
        </button>
        <button
          type="button"
          class="btn btn-sm btn-ghost"
          disabled={updatingClientStatus}
          onclick={() => (confirmingArchive = false)}
        >
          Cancel
        </button>
      </div>
    </div>
  {/if}

  <section aria-label="Client summary" class="pv-panel">
    <div class="flex flex-wrap items-start justify-between gap-4 border-b pv-divider px-5 py-4">
      <div class="min-w-0">
        <div class="flex flex-wrap items-center gap-2.5">
          <h1 class="text-xl font-semibold tracking-tight">{client.name}</h1>
          <span
            class="inline-flex items-center rounded-full border px-2 py-0.5 text-xs font-medium {client.status === 'archived'
              ? 'pv-divider bg-base-200 pv-muted'
              : 'border-success/40 bg-success/10 text-success'}"
          >
            {client.status === 'archived' ? 'Archived' : 'Active'}
          </span>
        </div>
        {#if client.contactName}
          <p class="mt-1 text-sm pv-muted">Contact: {client.contactName}</p>
        {/if}
      </div>
      <div class="text-right text-xs pv-muted tabular-nums">
        <p>Created {formatDate(client.createdAt)}</p>
        <p class="mt-0.5">Updated {formatDate(client.updatedAt)}</p>
      </div>
    </div>

    <dl class="grid grid-cols-1 gap-4 px-5 py-4 text-sm sm:grid-cols-3">
      <div>
        <dt class="text-xs font-medium pv-muted">Email</dt>
        <dd class="mt-1 break-all">{client.email || '—'}</dd>
      </div>
      <div>
        <dt class="text-xs font-medium pv-muted">Phone</dt>
        <dd class="mt-1 tabular-nums">{client.phone || '—'}</dd>
      </div>
      <div>
        <dt class="text-xs font-medium pv-muted">Notes</dt>
        <dd class="mt-1 whitespace-pre-wrap break-words">{client.notes || '—'}</dd>
      </div>
    </dl>
  </section>

  <section aria-labelledby="services-heading" class="pv-panel">
    <div class="flex flex-wrap items-center justify-between gap-3 border-b pv-divider px-5 py-4">
      <div>
        <h2 id="services-heading" class="text-sm font-semibold">Services</h2>
        <p class="mt-0.5 text-xs pv-muted">
          Track services associated with this client and local restriction notes.
        </p>
      </div>
      <button type="button" class="btn btn-sm btn-primary" onclick={openCreateService}>
        Add service
      </button>
    </div>

    {#if restrictingService}
      <div role="region" aria-label="Restrict service" class="border-b pv-divider bg-base-200/70 px-5 py-4">
        <h3 class="text-sm font-semibold">Mark "{restrictingService.name}" as restricted</h3>
        <p class="mt-1 text-xs pv-muted">
          Records a local restriction note only. PayVault does not block access in external services.
        </p>
        <form
          class="mt-3 space-y-3"
          onsubmit={(event) => {
            event.preventDefault();
            if (restrictingService) {
              void handleServiceStatus(restrictingService, 'restricted', restrictionReason.trim());
            }
          }}
        >
          <div>
            <label for="restriction-reason" class="block text-xs font-medium">Reason (optional)</label>
            <input
              id="restriction-reason"
              type="text"
              class="input input-sm mt-1 w-full max-w-lg border pv-divider bg-base-100 text-sm"
              bind:value={restrictionReason}
              disabled={updatingServiceId === restrictingService.id}
              placeholder="e.g., Invoice overdue 14 days"
            />
          </div>
          <div class="flex items-center gap-2">
            <button
              type="submit"
              class="btn btn-sm btn-warning"
              disabled={updatingServiceId === restrictingService.id}
            >
              {updatingServiceId === restrictingService.id ? 'Saving...' : 'Save restriction'}
            </button>
            <button
              type="button"
              class="btn btn-sm btn-ghost"
              disabled={updatingServiceId === restrictingService.id}
              onclick={() => {
                restrictingService = null;
                restrictionReason = '';
              }}
            >
              Cancel
            </button>
          </div>
        </form>
      </div>
    {/if}

    {#if loadingServices}
      <div class="px-5 py-10 text-center text-sm pv-muted">Loading services...</div>
    {:else if services.length === 0}
      <div class="px-5 py-10 text-center">
        <p class="text-sm font-medium">No services yet</p>
        <p class="mt-1 text-xs pv-muted">Add a service to begin tracking its status for this client.</p>
      </div>
    {:else}
      <div class="overflow-x-auto">
        <table class="table table-sm w-full">
          <thead>
            <tr class="border-b pv-divider text-xs font-medium uppercase tracking-wide pv-muted">
              <th class="px-5 py-2.5">Service</th>
              <th class="px-4 py-2.5">Status</th>
              <th class="px-4 py-2.5">Restriction note</th>
              <th class="px-5 py-2.5 text-right">Actions</th>
            </tr>
          </thead>
          <tbody class="divide-y pv-divider">
            {#each services as service (service.id)}
              <tr>
                <td class="px-5 py-3 align-top">
                  <p class="font-medium text-base-content">{service.name}</p>
                  {#if service.description}
                    <p class="mt-0.5 text-xs pv-muted">{service.description}</p>
                  {/if}
                </td>
                <td class="px-4 py-3 align-top">
                  <span class="inline-flex items-center rounded-full border px-2 py-0.5 text-xs font-medium {serviceBadgeClass(service.status)}">
                    {serviceStatusLabel(service.status)}
                  </span>
                </td>
                <td class="px-4 py-3 align-top text-xs">
                  {#if service.status === 'restricted'}
                    <p class="text-base-content">{service.restrictionReason || 'Restricted locally'}</p>
                    {#if service.restrictedAt}
                      <p class="mt-0.5 pv-muted tabular-nums">Recorded {formatDate(service.restrictedAt)}</p>
                    {/if}
                  {:else}
                    <span class="pv-muted">—</span>
                  {/if}
                </td>
                <td class="px-5 py-3 text-right align-top">
                  <div class="inline-flex flex-wrap justify-end gap-1.5">
                    <button
                      type="button"
                      class="btn btn-xs btn-ghost"
                      onclick={() => openEditService(service)}
                    >
                      Edit
                    </button>
                    {#if service.status === 'restricted'}
                      <button
                        type="button"
                        class="btn btn-xs btn-outline border pv-divider"
                        disabled={updatingServiceId === service.id}
                        onclick={() => handleServiceStatus(service, 'active', '')}
                      >
                        Reactivate
                      </button>
                    {:else}
                      <button
                        type="button"
                        class="btn btn-xs btn-outline border pv-divider"
                        disabled={updatingServiceId === service.id}
                        onclick={() => openRestrictPrompt(service)}
                      >
                        Restrict
                      </button>
                    {/if}
                  </div>
                </td>
              </tr>
            {/each}
          </tbody>
        </table>
      </div>

      {#if totalServices > PAGE_LIMIT}
        <div class="flex items-center justify-between border-t pv-divider px-5 py-3 text-xs pv-muted">
          <span class="tabular-nums">Showing {rangeStart}–{rangeEnd} of {totalServices}</span>
          <div class="flex items-center gap-2">
            <button
              type="button"
              class="btn btn-xs btn-outline border pv-divider"
              disabled={!hasPrev}
              onclick={() => loadServices(client.id, Math.max(0, offset - PAGE_LIMIT))}
            >
              Previous
            </button>
            <button
              type="button"
              class="btn btn-xs btn-outline border pv-divider"
              disabled={!hasNext}
              onclick={() => loadServices(client.id, offset + PAGE_LIMIT)}
            >
              Next
            </button>
          </div>
        </div>
      {/if}
    {/if}
  </section>
</div>

{#if showEditClient}
  <ClientForm
    mode="edit"
    initial={client}
    submitting={savingClient}
    serverError={clientFormError}
    onSave={handleClientSave}
    onCancel={() => (showEditClient = false)}
  />
{/if}

{#if serviceModalMode}
  <ServiceForm
    mode={serviceModalMode}
    clientId={client.id}
    initial={editingService}
    submitting={savingService}
    serverError={serviceFormError}
    onSave={handleServiceSave}
    onCancel={() => {
      serviceModalMode = null;
      editingService = null;
    }}
  />
{/if}
