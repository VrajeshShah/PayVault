<script lang="ts">
  import { onMount } from 'svelte';
  import { getOverviewSummary, type OverviewSummary } from '../lib/api';
  import { formatINR, PAYMENT_METHOD_LABELS } from '../lib/format';

  let summary = $state<OverviewSummary | null>(null);
  let loading = $state(true);
  let errorMessage = $state('');

  async function loadSummary() {
    loading = true;
    errorMessage = '';
    try {
      summary = await getOverviewSummary();
    } catch (err) {
      errorMessage = err instanceof Error && err.message ? err.message : 'Unable to load overview.';
    } finally {
      loading = false;
    }
  }

  onMount(() => {
    void loadSummary();
  });

  const metrics = $derived([
    {
      label: 'Overdue',
      value: summary ? String(summary.overdueCount) : '0',
      detail:
        summary && summary.overdueCount > 0
          ? `${formatINR(summary.overduePaise)} past due`
          : 'No overdue obligations',
      tone: 'text-error'
    },
    {
      label: 'Due soon',
      value: summary ? String(summary.dueSoonCount) : '0',
      detail:
        summary && summary.dueSoonCount > 0
          ? `${formatINR(summary.dueSoonPaise)} within ${summary.dueSoonDays} days`
          : 'Nothing due shortly',
      tone: 'text-warning'
    },
    {
      label: 'Recently received',
      value: summary ? formatINR(summary.recentReceivedPaise) : formatINR(0),
      detail:
        summary && summary.recentReceivedCount > 0
          ? `${summary.recentReceivedCount} payment${summary.recentReceivedCount === 1 ? '' : 's'} (30d)`
          : 'No payments logged',
      tone: 'text-success'
    },
    {
      label: 'Outstanding',
      value: summary ? formatINR(summary.outstandingPaise) : formatINR(0),
      detail: summary
        ? `Across ${summary.activeClientsCount} active client${summary.activeClientsCount === 1 ? '' : 's'}`
        : 'Across active clients',
      tone: ''
    }
  ]);

  const hasAttentionItems = $derived(
    Boolean(summary && (summary.overdueObligations.length > 0 || summary.dueSoonObligations.length > 0))
  );
</script>

<div class="space-y-6">
  <header class="flex items-start justify-between gap-4">
    <div>
      <h1 class="text-xl font-semibold tracking-tight">Overview</h1>
      <p class="mt-1 text-sm pv-muted">A quiet summary of what needs your attention.</p>
    </div>
    <button type="button" class="btn btn-xs btn-outline border pv-divider" onclick={loadSummary} disabled={loading}>
      {loading ? 'Refreshing...' : 'Refresh'}
    </button>
  </header>

  {#if errorMessage}
    <div role="alert" class="rounded-md border border-error/40 bg-error/10 px-4 py-3 text-sm text-error">
      {errorMessage}
    </div>
  {/if}

  <section
    aria-label="Payment summary"
    class="pv-panel grid grid-cols-1 divide-y sm:grid-cols-2 sm:divide-y-0 lg:grid-cols-4 lg:divide-x pv-divider"
  >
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

    {#if loading && !summary}
      <div class="px-5 py-8 text-center text-sm pv-muted">Loading overview...</div>
    {:else if !hasAttentionItems}
      <div class="px-5 py-10 text-center">
        <p class="text-sm font-medium">Nothing needs attention yet</p>
        <p class="mt-1 text-sm pv-muted">
          Overdue payments, upcoming due dates, and clients with outstanding balances will appear here once client records and obligations are added.
        </p>
      </div>
    {:else if summary}
      <div class="divide-y pv-divider">
        {#each summary.overdueObligations as item (item.id)}
          <div class="flex flex-wrap items-center justify-between gap-3 px-5 py-3">
            <div>
              <p class="text-sm font-medium">{item.clientName} — {item.title}</p>
              <p class="text-xs pv-muted tabular-nums">
                Due {item.dueDate} · {item.overdueDays}d overdue
              </p>
            </div>
            <div class="flex items-center gap-3">
              <span class="rounded-full border border-error/40 bg-error/10 px-2 py-0.5 text-xs font-medium text-error">
                Overdue
              </span>
              <span class="text-sm font-semibold tabular-nums">{formatINR(item.outstandingPaise)}</span>
            </div>
          </div>
        {/each}

        {#each summary.dueSoonObligations as item (item.id)}
          <div class="flex flex-wrap items-center justify-between gap-3 px-5 py-3">
            <div>
              <p class="text-sm font-medium">{item.clientName} — {item.title}</p>
              <p class="text-xs pv-muted tabular-nums">Due {item.dueDate}</p>
            </div>
            <div class="flex items-center gap-3">
              <span class="rounded-full border border-warning/40 bg-warning/10 px-2 py-0.5 text-xs font-medium text-warning">
                Due soon
              </span>
              <span class="text-sm font-semibold tabular-nums">{formatINR(item.outstandingPaise)}</span>
            </div>
          </div>
        {/each}
      </div>
    {/if}
  </section>

  {#if summary && (summary.recentTransactions.length > 0 || summary.clientBalances.length > 0)}
    <div class="grid grid-cols-1 gap-6 lg:grid-cols-2">
      <section aria-label="Recently received" class="pv-panel">
        <div class="border-b pv-divider px-5 py-3.5">
          <h2 class="text-sm font-semibold">Recent payments</h2>
        </div>
        {#if summary.recentTransactions.length === 0}
          <p class="px-5 py-6 text-sm pv-muted">No payments recorded yet.</p>
        {:else}
          <div class="divide-y pv-divider">
            {#each summary.recentTransactions as tx (tx.id)}
              <div class="flex items-center justify-between gap-3 px-5 py-3">
                <div>
                  <p class="text-sm font-medium">{tx.clientName}</p>
                  <p class="text-xs pv-muted tabular-nums">
                    {tx.paidOn} · {PAYMENT_METHOD_LABELS[tx.method] ?? tx.method}
                    {#if tx.status === 'voided'} · Voided{/if}
                  </p>
                </div>
                <span class="text-sm font-semibold tabular-nums {tx.status === 'voided' ? 'pv-muted line-through' : 'text-success'}">
                  {formatINR(tx.amountPaise)}
                </span>
              </div>
            {/each}
          </div>
        {/if}
      </section>

      <section aria-label="Client balances" class="pv-panel">
        <div class="border-b pv-divider px-5 py-3.5">
          <h2 class="text-sm font-semibold">Outstanding by client</h2>
        </div>
        {#if summary.clientBalances.length === 0}
          <p class="px-5 py-6 text-sm pv-muted">All clients are settled.</p>
        {:else}
          <div class="divide-y pv-divider">
            {#each summary.clientBalances as row (row.clientId)}
              <div class="flex items-center justify-between gap-3 px-5 py-3">
                <div>
                  <p class="text-sm font-medium">{row.clientName}</p>
                  <p class="text-xs pv-muted">
                    {row.overdueCount > 0 ? `${row.overdueCount} overdue` : 'Current'}
                  </p>
                </div>
                <span class="text-sm font-semibold tabular-nums">{formatINR(row.outstandingPaise)}</span>
              </div>
            {/each}
          </div>
        {/if}
      </section>
    </div>
  {/if}
</div>
