<script lang="ts">
  const filters = ['All', 'Expected', 'Overdue', 'Received'];
  let activeFilter = $state('All');
</script>

<div class="space-y-6">
  <header class="flex flex-wrap items-end justify-between gap-4">
    <div>
      <h1 class="text-xl font-semibold tracking-tight">Payments</h1>
      <p class="mt-1 text-sm pv-muted">Track expected obligations, partial settlements, and received transactions.</p>
    </div>
    <div role="tablist" aria-label="Payment status filter" class="inline-flex rounded-md border pv-divider bg-base-100 p-0.5">
      {#each filters as label}
        <button
          type="button"
          role="tab"
          aria-selected={activeFilter === label}
          class="rounded px-3 py-1 text-xs font-medium transition-colors {activeFilter === label
            ? 'bg-base-300 text-base-content'
            : 'pv-muted hover:text-base-content'}"
          onclick={() => (activeFilter = label)}
        >
          {label}
        </button>
      {/each}
    </div>
  </header>

  <section aria-label="Payments table" class="pv-panel">
    <div class="border-b pv-divider px-5 py-3 text-xs font-medium uppercase tracking-wide pv-muted">
      <div class="grid grid-cols-12 gap-4">
        <span class="col-span-4">Client</span>
        <span class="col-span-3">Due date</span>
        <span class="col-span-2">Status</span>
        <span class="col-span-3 text-right tabular-nums">Amount</span>
      </div>
    </div>
    <div class="px-5 py-12 text-center">
      <p class="text-sm font-medium">No {activeFilter.toLowerCase()} payments</p>
      <p class="mt-1 text-sm pv-muted">
        Expected obligations, extensions, and recorded payments will appear here once payment workflows are added.
      </p>
    </div>
  </section>
</div>
