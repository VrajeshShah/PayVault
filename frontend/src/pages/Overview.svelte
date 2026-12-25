<script lang="ts">
  import { onMount } from 'svelte';
  import { getOverviewSummary, type OverviewSummary } from '../lib/api';
  import { formatDate, formatINR, PAYMENT_METHOD_LABELS } from '../lib/format';

  interface Props {
    onNavigate?: (page: 'overview' | 'clients' | 'estimates' | 'payments' | 'settings') => void;
  }

  let { onNavigate }: Props = $props();
  let summary = $state<OverviewSummary | null>(null);
  let loading = $state(true);
  let error = $state('');

  async function loadSummary() {
    loading = true;
    error = '';
    try {
      summary = await getOverviewSummary();
    } catch (err) {
      error = err instanceof Error ? err.message : 'Unable to load overview summary.';
    } finally {
      loading = false;
    }
  }

  onMount(loadSummary);
</script>

<div class="space-y-6">
  <header class="flex flex-wrap items-end justify-between gap-3">
    <div>
      <h1 class="text-xl font-semibold tracking-tight">Overview</h1>
      <p class="mt-0.5 text-xs pv-muted">Pending estimates, payments needing attention, and recent collections.</p>
    </div>
    {#if onNavigate}
      <div class="flex gap-2">
        <button type="button" class="btn btn-xs btn-outline" onclick={() => onNavigate?.('estimates')}>Estimates</button>
        <button type="button" class="btn btn-xs btn-primary" onclick={() => onNavigate?.('payments')}>Payments</button>
      </div>
    {/if}
  </header>

  {#if error}
    <div role="alert" class="rounded-md border border-error/40 bg-error/10 px-3 py-2 text-xs text-error">{error}</div>
  {/if}

  {#if loading}
    <div class="pv-panel p-8 text-center text-xs pv-muted">Loading overview...</div>
  {:else if summary}
    <section class="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
      <div class="pv-panel p-4">
        <p class="text-[11px] font-medium uppercase tracking-wide pv-muted">Overdue</p>
        <p class="mt-1.5 text-xl font-semibold tabular-nums {summary.overdueCount > 0 ? 'text-error' : ''}">
          {formatINR(summary.overduePaise)}
        </p>
        <p class="mt-1 text-xs pv-muted tabular-nums">{summary.overdueCount} payment{summary.overdueCount === 1 ? '' : 's'}</p>
      </div>

      <div class="pv-panel p-4">
        <p class="text-[11px] font-medium uppercase tracking-wide pv-muted">Due in {summary.dueSoonDays} days</p>
        <p class="mt-1.5 text-xl font-semibold tabular-nums {summary.dueSoonCount > 0 ? 'text-warning' : ''}">
          {formatINR(summary.dueSoonPaise)}
        </p>
        <p class="mt-1 text-xs pv-muted tabular-nums">{summary.dueSoonCount} payment{summary.dueSoonCount === 1 ? '' : 's'}</p>
      </div>

      <div class="pv-panel p-4">
        <p class="text-[11px] font-medium uppercase tracking-wide pv-muted">Total outstanding</p>
        <p class="mt-1.5 text-xl font-semibold tabular-nums">{formatINR(summary.outstandingPaise)}</p>
        <p class="mt-1 text-xs pv-muted tabular-nums">{summary.activeClientsCount} active client{summary.activeClientsCount === 1 ? '' : 's'}</p>
      </div>

      <div class="pv-panel p-4">
        <p class="text-[11px] font-medium uppercase tracking-wide pv-muted">Open estimates</p>
        <p class="mt-1.5 text-xl font-semibold tabular-nums">{summary.pendingEstimatesCount}</p>
        <p class="mt-1 text-xs pv-muted tabular-nums">Received (30d): {formatINR(summary.recentReceivedPaise)}</p>
      </div>
    </section>

    <div class="grid gap-4 lg:grid-cols-2">
      <section class="pv-panel">
        <div class="flex items-center justify-between border-b pv-divider px-4 py-3">
          <h2 class="text-[13px] font-semibold">Needs attention</h2>
          <span class="text-[11px] pv-muted tabular-nums">As of {formatDate(summary.asOfDate)}</span>
        </div>
        {#if summary.overdueObligations.length === 0 && summary.dueSoonObligations.length === 0}
          <div class="p-6 text-center text-xs pv-muted">Nothing needs attention yet.</div>
        {:else}
          <div class="divide-y pv-divider">
            {#each summary.overdueObligations as item (item.id)}
              <div class="flex items-center justify-between gap-3 px-4 py-2.5 text-xs">
                <div class="min-w-0">
                  <p class="font-medium truncate">{item.title}</p>
                  <p class="pv-muted truncate">{item.clientName} · <span class="text-error tabular-nums">{item.overdueDays}d overdue</span></p>
                </div>
                <span class="shrink-0 font-semibold tabular-nums">{formatINR(item.outstandingPaise)}</span>
              </div>
            {/each}
            {#each summary.dueSoonObligations as item (item.id)}
              <div class="flex items-center justify-between gap-3 px-4 py-2.5 text-xs">
                <div class="min-w-0">
                  <p class="font-medium truncate">{item.title}</p>
                  <p class="pv-muted truncate">{item.clientName} · Due {formatDate(item.dueDate)}</p>
                </div>
                <span class="shrink-0 font-semibold tabular-nums">{formatINR(item.outstandingPaise)}</span>
              </div>
            {/each}
          </div>
        {/if}
      </section>

      <section class="pv-panel">
        <div class="border-b pv-divider px-4 py-3">
          <h2 class="text-[13px] font-semibold">Recent payments</h2>
        </div>
        {#if summary.recentTransactions.length === 0}
          <div class="p-6 text-center text-xs pv-muted">No recorded payments yet.</div>
        {:else}
          <div class="divide-y pv-divider">
            {#each summary.recentTransactions as tx (tx.id)}
              <div class="flex items-center justify-between gap-3 px-4 py-2.5 text-xs">
                <div class="min-w-0">
                  <p class="font-medium truncate">{tx.clientName}</p>
                  <p class="pv-muted tabular-nums">{formatDate(tx.paidOn)} · {PAYMENT_METHOD_LABELS[tx.method]}</p>
                </div>
                <span class="shrink-0 font-semibold tabular-nums {tx.status === 'voided' ? 'line-through pv-muted' : 'text-success'}">
                  {formatINR(tx.amountPaise)}
                </span>
              </div>
            {/each}
          </div>
        {/if}
      </section>
    </div>

    {#if summary.clientBalances.length > 0}
      <section class="pv-panel">
        <div class="border-b pv-divider px-4 py-3">
          <h2 class="text-[13px] font-semibold">Client balances</h2>
        </div>
        <div class="divide-y pv-divider">
          {#each summary.clientBalances as bal (bal.clientId)}
            <div class="flex items-center justify-between gap-3 px-4 py-2.5 text-xs">
              <div class="min-w-0">
                <p class="font-medium truncate">{bal.clientName}</p>
                {#if bal.overdueCount > 0}
                  <p class="text-error tabular-nums">{bal.overdueCount} overdue</p>
                {/if}
              </div>
              <span class="shrink-0 font-semibold tabular-nums">{formatINR(bal.outstandingPaise)}</span>
            </div>
          {/each}
        </div>
      </section>
    {/if}
  {/if}
</div>
