<script lang="ts">
  import { onMount } from 'svelte';
  import { getAppInfo, setTheme as persistTheme, type AppInfo, type ThemeName } from './lib/api';
  import Overview from './pages/Overview.svelte';
  import Clients from './pages/Clients.svelte';
  import Payments from './pages/Payments.svelte';
  import Settings from './pages/Settings.svelte';

  type PageKey = 'overview' | 'clients' | 'payments' | 'settings';

  const navItems: { key: PageKey; label: string }[] = [
    { key: 'overview', label: 'Overview' },
    { key: 'clients', label: 'Clients' },
    { key: 'payments', label: 'Payments' },
    { key: 'settings', label: 'Settings' }
  ];

  let activePage = $state<PageKey>('overview');
  let theme = $state<ThemeName>('dark');
  let appInfo = $state<AppInfo | null>(null);
  let savingTheme = $state(false);
  let themeError = $state('');
  let loadError = $state('');
  let userChangedTheme = false;

  function applyTheme(next: ThemeName) {
    document.documentElement.setAttribute('data-theme', next);
  }

  onMount(async () => {
    applyTheme('dark');
    try {
      const info = await getAppInfo();
      if (userChangedTheme) {
        appInfo = { ...info, theme };
        return;
      }
      appInfo = info;
      if (info.theme === 'light' || info.theme === 'dark') {
        theme = info.theme;
        applyTheme(info.theme);
      }
    } catch {
      loadError = 'Backend metadata is unavailable. Using default dark theme.';
    }
  });

  async function handleThemeChange(next: ThemeName) {
    if (next === theme || savingTheme) return;
    userChangedTheme = true;
    const previous = theme;
    themeError = '';
    savingTheme = true;
    theme = next;
    applyTheme(next);
    try {
      await persistTheme(next);
      if (appInfo) {
        appInfo = { ...appInfo, theme: next };
      }
    } catch (err) {
      theme = previous;
      applyTheme(previous);
      themeError = err instanceof Error ? err.message : 'Unable to save theme preference.';
    } finally {
      savingTheme = false;
    }
  }
</script>

<div class="flex h-full bg-base-200 text-base-content">
  <aside class="flex w-56 shrink-0 flex-col border-r pv-divider bg-base-100">
    <div class="flex items-center gap-2.5 border-b pv-divider px-4 py-4">
      <div class="flex h-7 w-7 items-center justify-center rounded-md bg-primary text-xs font-semibold text-primary-content">
        PV
      </div>
      <div class="min-w-0">
        <p class="truncate text-sm font-semibold leading-tight">PayVault</p>
        <p class="truncate text-[11px] pv-muted tabular-nums">{appInfo ? `v${appInfo.version}` : 'Unavailable'}</p>
      </div>
    </div>

    <nav aria-label="Primary" class="flex-1 space-y-0.5 p-2.5">
      {#each navItems as item}
        <button
          type="button"
          aria-current={activePage === item.key ? 'page' : undefined}
          class="flex w-full items-center gap-2.5 rounded-md px-3 py-2 text-left text-sm font-medium transition-colors {activePage === item.key
            ? 'bg-base-300 text-base-content'
            : 'pv-muted hover:bg-base-200 hover:text-base-content'}"
          onclick={() => (activePage = item.key)}
        >
          {#if item.key === 'overview'}
            <svg class="h-4 w-4 shrink-0" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true">
              <rect x="2" y="2" width="5" height="5" rx="1" />
              <rect x="9" y="2" width="5" height="5" rx="1" />
              <rect x="2" y="9" width="5" height="5" rx="1" />
              <rect x="9" y="9" width="5" height="5" rx="1" />
            </svg>
          {:else if item.key === 'clients'}
            <svg class="h-4 w-4 shrink-0" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true">
              <circle cx="8" cy="5.5" r="2.5" />
              <path d="M3 13c0-2.5 2.2-4 5-4s5 1.5 5 4" stroke-linecap="round" />
            </svg>
          {:else if item.key === 'payments'}
            <svg class="h-4 w-4 shrink-0" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true">
              <rect x="2" y="3.5" width="12" height="9" rx="1.5" />
              <path d="M2 6.5h12" />
            </svg>
          {:else}
            <svg class="h-4 w-4 shrink-0" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true">
              <circle cx="8" cy="8" r="2.2" />
              <path d="M8 2v1.6M8 12.4V14M2 8h1.6M12.4 8H14M3.8 3.8l1.1 1.1M11.1 11.1l1.1 1.1M12.2 3.8l-1.1 1.1M4.9 11.1l-1.1 1.1" stroke-linecap="round" />
            </svg>
          {/if}
          <span>{item.label}</span>
        </button>
      {/each}
    </nav>

    <div class="border-t pv-divider px-4 py-3 text-[11px] pv-muted">
      Local-first SQLite
    </div>
  </aside>

  <main class="flex-1 overflow-y-auto px-8 py-7">
    <div class="mx-auto max-w-4xl">
      {#if activePage === 'overview'}
        <Overview />
      {:else if activePage === 'clients'}
        <Clients />
      {:else if activePage === 'payments'}
        <Payments />
      {:else}
        <Settings
          {appInfo}
          {theme}
          {savingTheme}
          {themeError}
          {loadError}
          onThemeChange={handleThemeChange}
        />
      {/if}
    </div>
  </main>
</div>
