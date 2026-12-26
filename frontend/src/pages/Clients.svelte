<script lang="ts">
  import { onDestroy, onMount } from 'svelte';
  import {
    createClient,
    listClients,
    type Client,
    type ClientInput,
    type ClientStatusFilter
  } from '../lib/api';
  import ClientDetail from '../components/clients/ClientDetail.svelte';
  import ClientForm from '../components/clients/ClientForm.svelte';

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

  let selectedClient = $state<Client | null>(null);
  let showCreateModal = $state(false);
  let creating = $state(false);
  let createError = $state('');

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

  async function handleCreateClient(input: ClientInput) {
    creating = true;
    createError = '';
    try {
      await createClient(input);
      showCreateModal = false;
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
        <p class="mt-1 text-sm pv-muted">Manage client records, contact details, and associated services.</p>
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
        {#each statusTabs as tab}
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
          placeholder="Search name, contact, email..."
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

    <section aria-label="Clients list" class="pv-panel">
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
              : 'Add your first client to start creating estimates and tracking payments.'}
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
        <div class="overflow-x-auto">
          <table class="table table-sm w-full">
            <thead>
              <tr class="border-b pv-divider text-xs font-medium uppercase tracking-wide pv-muted">
                <th class="px-5 py-3">Name</th>
                <th class="px-4 py-3">Contact</th>
                <th class="px-4 py-3">Email</th>
                <th class="px-4 py-3">Status</th>
                <th class="px-5 py-3 text-right">Action</th>
              </tr>
            </thead>
            <tbody class="divide-y pv-divider">
              {#each clients as client (client.id)}
                <tr class="hover:bg-base-200/50">
                  <td class="px-5 py-3 font-medium text-base-content">{client.name}</td>
                  <td class="px-4 py-3 text-sm pv-muted">{client.contactName || '—'}</td>
                  <td class="px-4 py-3 text-sm pv-muted">{client.email || '—'}</td>
                  <td class="px-4 py-3">
                    <div class="flex flex-wrap items-center gap-1.5">
                      <span
                        class="inline-flex items-center rounded-full border px-2 py-0.5 text-xs font-medium {client.status === 'archived'
                          ? 'pv-divider bg-base-200 pv-muted'
                          : 'border-success/40 bg-success/10 text-success'}"
                      >
                        {client.status === 'archived' ? 'Archived' : 'Active'}
                      </span>
                      {#if client.isBlocked}
                        <span class="inline-flex items-center rounded-full border border-warning/50 bg-warning/15 px-2 py-0.5 text-xs font-medium text-warning">
                          Blocked
                        </span>
                      {/if}
                    </div>
                  </td>
                  <td class="px-5 py-3 text-right">
                    <button
                      type="button"
                      class="btn btn-xs btn-outline border pv-divider"
                      onclick={() => {
                        if (searchTimer) {
                          clearTimeout(searchTimer);
                          searchTimer = null;
                        }
                        selectedClient = client;
                      }}
                    >
                      View
                    </button>
                  </td>
                </tr>
              {/each}
            </tbody>
          </table>
        </div>

        <div class="flex flex-wrap items-center justify-between gap-2 border-t pv-divider px-5 py-3 text-xs pv-muted">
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
{/if}
