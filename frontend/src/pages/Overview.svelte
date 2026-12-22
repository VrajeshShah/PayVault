<script lang="ts">
  const metrics = [
    { label: 'Overdue', value: '0', detail: 'No overdue obligations', tone: 'text-error' },
    { label: 'Due soon', value: '0', detail: 'Nothing due shortly', tone: 'text-warning' },
    { label: 'Recently received', value: '0', detail: 'No payments logged', tone: 'text-success' },
    { label: 'Outstanding', value: '0', detail: 'Across active clients', tone: '' }
  ];
</script>

<div class="space-y-6">
  <header>
    <h1 class="text-xl font-semibold tracking-tight">Overview</h1>
    <p class="mt-1 text-sm pv-muted">A quiet summary of what needs your attention.</p>
  </header>

  <section aria-label="Payment summary" class="pv-panel grid grid-cols-1 divide-y sm:grid-cols-2 sm:divide-y-0 lg:grid-cols-4 lg:divide-x pv-divider">
    {#each metrics as item}
      <div class="p-4">
        <p class="text-xs font-medium pv-muted">{item.label}</p>
        <p class="mt-1.5 text-2xl font-semibold tabular-nums {item.tone}">{item.value}</p>
        <p class="mt-1 text-xs pv-muted">{item.detail}</p>
      </div>
    {/each}
  </section>

  <section aria-label="Attention queue" class="pv-panel">
    <div class="border-b pv-divider px-5 py-3.5">
      <h2 class="text-sm font-semibold">Needs attention</h2>
    </div>
    <div class="px-5 py-10 text-center">
      <p class="text-sm font-medium">Nothing needs attention yet</p>
      <p class="mt-1 text-sm pv-muted">
        Overdue payments, upcoming due dates, and clients with outstanding balances will appear here once client records are added.
      </p>
    </div>
  </section>
</div>
