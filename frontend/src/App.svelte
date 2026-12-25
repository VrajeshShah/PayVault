<script lang="ts">
  import { onMount } from 'svelte';
  import { getAppInfo, setTheme as persistTheme, type AppInfo, type ThemeName } from './lib/api';
  import VaultIcon from './components/ui/VaultIcon.svelte';
  import Overview from './pages/Overview.svelte';
  import Clients from './pages/Clients.svelte';
  import Estimates from './pages/Estimates.svelte';
  import Payments from './pages/Payments.svelte';
  import Settings from './pages/Settings.svelte';

  type PageKey = 'overview' | 'clients' | 'estimates' | 'payments' | 'settings';

  const navItems: { key: PageKey; label: string }[] = [
    { key: 'overview', label: 'Overview' },
    { key: 'clients', label: 'Clients' },
    { key: 'estimates', label: 'Estimates' },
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
      loadError = 'Workspace metadata is currently unavailable. Using default dark theme.';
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

<div class="flex h-full flex-col bg-base-200 text-base-content md:flex-row">
  <!-- Mobile top bar -->
  <header class="flex shrink-0 items-center justify-between border-b pv-divider bg-base-100 px-4 py-2.5 md:hidden">
    <div class="flex items-center gap-2">
      <div class="flex h-6 w-6 items-center justify-center rounded-md bg-primary text-primary-content">
        <VaultIcon size="h-4 w-4" />
      </div>
      <span class="text-[13px] font-semibold tracking-tight">PayVault</span>
      {#if appInfo}
        <span class="text-[11px] pv-muted tabular-nums">v{appInfo.version}</span>
      {/if}
    </div>
    <button
      type="button"
      class="flex h-7 w-7 items-center justify-center rounded-md border pv-divider pv-muted hover:text-base-content"
      onclick={() => handleThemeChange(theme === 'dark' ? 'light' : 'dark')}
      disabled={savingTheme}
      aria-label="Toggle theme"
      title={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
    >
      {#if theme === 'dark'}
        <svg class="h-3.5 w-3.5" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" aria-hidden="true">
          <circle cx="8" cy="8" r="2.8" />
          <path d="M8 1.8v1.4M8 12.8v1.4M1.8 8h1.4M12.8 8h1.4M3.6 3.6l1 1M11.4 11.4l1 1M12.4 3.6l-1 1M4.6 11.4l-1 1" />
        </svg>
      {:else}
        <svg class="h-3.5 w-3.5" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="M13.2 9.6A5.5 5.5 0 0 1 6.4 2.8a5.5 5.5 0 1 0 6.8 6.8Z" />
        </svg>
      {/if}
    </button>
  </header>

  <!-- Desktop Linear sidebar -->
  <aside class="pv-sidebar hidden w-56 shrink-0 flex-col md:flex">
    <div class="flex items-center gap-2.5 px-4 py-4">
      <div class="flex h-7 w-7 items-center justify-center rounded-md bg-primary text-primary-content">
        <VaultIcon size="h-[17px] w-[17px]" />
      </div>
      <div class="min-w-0 flex-1">
        <p class="truncate text-[13.5px] font-semibold leading-tight tracking-tight">PayVault</p>
      </div>
    </div>

    <nav aria-label="Primary" class="flex-1 space-y-0.5 px-2.5 py-1">
      {#each navItems as item}
        <button
          type="button"
          aria-current={activePage === item.key ? 'page' : undefined}
          class="flex w-full items-center gap-2.5 rounded-md px-2.5 py-1.5 text-left text-[13px] font-medium transition-colors {activePage === item.key
            ? 'bg-base-300 text-base-content'
            : 'pv-muted hover:bg-base-300/60 hover:text-base-content'}"
          onclick={() => (activePage = item.key)}
        >
          {#if item.key === 'overview'}
            <svg class="h-4 w-4 shrink-0" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" aria-hidden="true">
              <rect x="2" y="2" width="5" height="5" rx="1" />
              <rect x="9" y="2" width="5" height="5" rx="1" />
              <rect x="2" y="9" width="5" height="5" rx="1" />
              <rect x="9" y="9" width="5" height="5" rx="1" />
            </svg>
          {:else if item.key === 'clients'}
            <svg class="h-4 w-4 shrink-0" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" aria-hidden="true">
              <circle cx="8" cy="5.5" r="2.5" />
              <path d="M3 13c0-2.5 2.2-4 5-4s5 1.5 5 4" stroke-linecap="round" />
            </svg>
          {:else if item.key === 'estimates'}
            <svg class="h-4 w-4 shrink-0" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round" aria-hidden="true">
              <path d="M4 2h5.5L13 5.5V14H4z" />
              <path d="M9 2v4h4M6 9h4.5M6 11.5h3" stroke-linecap="round" />
            </svg>
          {:else if item.key === 'payments'}
            <svg class="h-4 w-4 shrink-0" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" aria-hidden="true">
              <rect x="2" y="3.5" width="12" height="9" rx="1.5" />
              <path d="M2 6.5h12" />
            </svg>
          {:else}
            <svg class="h-4 w-4 shrink-0" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linejoin="round" aria-hidden="true">
              <circle cx="8" cy="8" r="2.1" />
              <path d="M6.8 1.9h2.4l.35 1.55a4.6 4.6 0 0 1 1.25.52l1.36-.85 1.7 1.7-.85 1.36c.22.39.4.81.52 1.25l1.55.35v2.4l-1.55.35a4.6 4.6 0 0 1-.52 1.25l.85 1.36-1.7 1.7-1.36-.85a4.6 4.6 0 0 1-1.25.52l-.35 1.55H6.8l-.35-1.55a4.6 4.6 0 0 1-1.25-.52l-1.36.85-1.7-1.7.85-1.36a4.6 4.6 0 0 1-.52-1.25L1.9 9.2V6.8l1.55-.35c.12-.44.3-.86.52-1.25l-.85-1.36 1.7-1.7 1.36.85c.39-.22.81-.4 1.25-.52L6.8 1.9Z" />
            </svg>
          {/if}
          <span>{item.label}</span>
        </button>
      {/each}
    </nav>

    <div class="space-y-2 border-t pv-divider px-3 py-3">
      <div role="group" aria-label="Theme selection" class="grid grid-cols-2 rounded-md border pv-divider bg-base-200 p-0.5">
        <button
          type="button"
          aria-pressed={theme === 'dark'}
          disabled={savingTheme}
          class="flex items-center justify-center gap-1.5 rounded px-2 py-1 text-[11.5px] font-medium transition-colors {theme === 'dark'
            ? 'bg-base-100 text-base-content shadow-xs'
            : 'pv-muted hover:text-base-content'}"
          onclick={() => handleThemeChange('dark')}
        >
          <svg class="h-3 w-3" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M13.2 9.6A5.5 5.5 0 0 1 6.4 2.8a5.5 5.5 0 1 0 6.8 6.8Z" />
          </svg>
          Dark
        </button>
        <button
          type="button"
          aria-pressed={theme === 'light'}
          disabled={savingTheme}
          class="flex items-center justify-center gap-1.5 rounded px-2 py-1 text-[11.5px] font-medium transition-colors {theme === 'light'
            ? 'bg-base-100 text-base-content shadow-xs'
            : 'pv-muted hover:text-base-content'}"
          onclick={() => handleThemeChange('light')}
        >
          <svg class="h-3 w-3" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" aria-hidden="true">
            <circle cx="8" cy="8" r="2.8" />
            <path d="M8 1.8v1.4M8 12.8v1.4M1.8 8h1.4M12.8 8h1.4M3.6 3.6l1 1M11.4 11.4l1 1M12.4 3.6l-1 1M4.6 11.4l-1 1" />
          </svg>
          Light
        </button>
      </div>
      {#if themeError}
        <p role="alert" class="px-1 text-[11px] text-error">{themeError}</p>
      {/if}
      <p
        class="px-1 text-[10.5px] leading-none pv-muted opacity-55 tabular-nums select-none"
        title={appInfo ? `PayVault v${appInfo.version} · Schema v${appInfo.schemaVersion}` : 'PayVault'}
      >
        PayVault · {appInfo ? `v${appInfo.version}` : '—'}
      </p>
    </div>
  </aside>

  <!-- Main workspace -->
  <main class="flex-1 overflow-x-hidden overflow-y-auto px-4 py-5 pb-24 md:px-8 md:py-7 md:pb-7">
    <div class="mx-auto max-w-5xl">
      {#if activePage === 'overview'}
        <Overview onNavigate={(page) => (activePage = page)} />
      {:else if activePage === 'clients'}
        <Clients />
      {:else if activePage === 'estimates'}
        <Estimates />
      {:else if activePage === 'payments'}
        <Payments />
      {:else}
        <Settings {loadError} />
      {/if}
    </div>
  </main>

  <!-- Mobile bottom tab bar -->
  <nav aria-label="Mobile navigation" class="fixed inset-x-0 bottom-0 z-40 grid grid-cols-5 border-t pv-divider bg-base-100/95 backdrop-blur md:hidden">
    {#each navItems as item}
      <button
        type="button"
        aria-current={activePage === item.key ? 'page' : undefined}
        class="flex flex-col items-center justify-center gap-0.5 py-2 text-[10.5px] font-medium transition-colors {activePage === item.key
          ? 'text-primary'
          : 'pv-muted'}"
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
        {:else if item.key === 'estimates'}
          <svg class="h-4 w-4 shrink-0" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round" aria-hidden="true">
            <path d="M4 2h5.5L13 5.5V14H4z" />
            <path d="M9 2v4h4M6 9h4.5" stroke-linecap="round" />
          </svg>
        {:else if item.key === 'payments'}
          <svg class="h-4 w-4 shrink-0" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true">
            <rect x="2" y="3.5" width="12" height="9" rx="1.5" />
            <path d="M2 6.5h12" />
          </svg>
        {:else}
          <svg class="h-4 w-4 shrink-0" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round" aria-hidden="true">
            <circle cx="8" cy="8" r="2.1" />
            <path d="M6.8 1.9h2.4l.35 1.55a4.6 4.6 0 0 1 1.25.52l1.36-.85 1.7 1.7-.85 1.36c.22.39.4.81.52 1.25l1.55.35v2.4l-1.55.35a4.6 4.6 0 0 1-.52 1.25l.85 1.36-1.7 1.7-1.36-.85a4.6 4.6 0 0 1-1.25.52l-.35 1.55H6.8l-.35-1.55a4.6 4.6 0 0 1-1.25-.52l-1.36.85-1.7-1.7.85-1.36a4.6 4.6 0 0 1-.52-1.25L1.9 9.2V6.8l1.55-.35c.12-.44.3-.86.52-1.25l-.85-1.36 1.7-1.7 1.36.85c.39-.22.81-.4 1.25-.52L6.8 1.9Z" />
          </svg>
        {/if}
        <span>{item.label}</span>
      </button>
    {/each}
  </nav>
</div>
