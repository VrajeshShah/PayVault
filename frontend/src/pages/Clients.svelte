<script lang="ts">
  // Static empty-state placeholder until client workflows are implemented.
</script>

<div class="space-y-6">
  <header class="flex flex-wrap items-end justify-between gap-4">
    <div>
      <h1 class="text-xl font-semibold tracking-tight">Clients</h1>
      <p class="mt-1 text-sm pv-muted">Manage client records, active agreements, and payment histories.</p>
    </div>
    <div class="w-full sm:w-64">
      <label class="sr-only" for="client-search">Search clients</label>
      <input
        id="client-search"
        type="search"
        class="input input-sm w-full border pv-divider bg-base-100 text-sm"
        placeholder="Search clients..."
        disabled
      />
    </div>
  </header>

  <section aria-label="Clients list" class="pv-panel">
    <div class="border-b pv-divider px-5 py-3 text-xs font-medium uppercase tracking-wide pv-muted">
      <div class="grid grid-cols-12 gap-4">
        <span class="col-span-5">Client</span>
        <span class="col-span-3">Status</span>
        <span class="col-span-4 text-right tabular-nums">Outstanding</span>
      </div>
    </div>
    <div class="px-5 py-12 text-center">
      <p class="text-sm font-medium">No clients yet</p>
      <p class="mt-1 text-sm pv-muted">
        Client management, services, and agreements will be enabled in an upcoming milestone.
      </p>
    </div>
  </section>
</div>
