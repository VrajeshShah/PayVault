<script lang="ts">
  import type { AppInfo, ThemeName } from '../lib/api';

  interface Props {
    appInfo: AppInfo | null;
    theme: ThemeName;
    savingTheme: boolean;
    themeError: string;
    loadError?: string;
    onThemeChange: (next: ThemeName) => void;
  }

  let { appInfo, theme, savingTheme, themeError, loadError = '', onThemeChange }: Props = $props();
</script>

<div class="space-y-6">
  <header>
    <h1 class="text-xl font-semibold tracking-tight">Settings</h1>
    <p class="mt-1 text-sm pv-muted">Configure appearance and inspect local database metadata.</p>
    {#if loadError}
      <p role="status" class="mt-2 text-xs pv-muted">{loadError}</p>
    {/if}
  </header>

  <section aria-labelledby="settings-appearance" class="pv-panel divide-y pv-divider">
    <div class="px-5 py-4">
      <h2 id="settings-appearance" class="text-sm font-semibold">Appearance</h2>
      <p class="mt-1 text-sm pv-muted">
        Dark mode is the first-launch default. Your explicit choice is saved locally and never overridden by OS settings.
      </p>
    </div>
    <div class="flex flex-wrap items-center justify-between gap-4 px-5 py-4">
      <div>
        <p class="text-sm font-medium">Theme</p>
        <p class="text-xs pv-muted">Applies immediately across the application.</p>
      </div>
      <div class="flex flex-col items-end gap-1.5">
        <div role="radiogroup" aria-label="Application theme" class="inline-flex rounded-md border pv-divider bg-base-200 p-0.5">
          <button
            type="button"
            role="radio"
            aria-checked={theme === 'dark'}
            disabled={savingTheme}
            class="rounded px-3.5 py-1.5 text-xs font-medium transition-colors {theme === 'dark'
              ? 'bg-primary text-primary-content'
              : 'pv-muted hover:text-base-content'}"
            onclick={() => onThemeChange('dark')}
          >
            Dark
          </button>
          <button
            type="button"
            role="radio"
            aria-checked={theme === 'light'}
            disabled={savingTheme}
            class="rounded px-3.5 py-1.5 text-xs font-medium transition-colors {theme === 'light'
              ? 'bg-primary text-primary-content'
              : 'pv-muted hover:text-base-content'}"
            onclick={() => onThemeChange('light')}
          >
            Light
          </button>
        </div>
        {#if themeError}
          <p role="alert" class="text-xs text-error">{themeError}</p>
        {/if}
      </div>
    </div>
  </section>

  <section aria-labelledby="settings-database" class="pv-panel divide-y pv-divider">
    <div class="px-5 py-4">
      <h2 id="settings-database" class="text-sm font-semibold">Database</h2>
      <p class="mt-1 text-sm pv-muted">Your SQLite database lives outside the application bundle in your user data directory.</p>
    </div>
    <div class="space-y-3 px-5 py-4">
      <div>
        <p class="text-xs font-medium pv-muted">Database file path</p>
        <p class="mt-1 select-all break-all rounded border pv-divider bg-base-200 px-3 py-2 font-mono text-xs tabular-nums">
          {appInfo?.databasePath ?? 'Unavailable outside desktop runtime'}
        </p>
      </div>
    </div>
  </section>

  <section aria-labelledby="settings-about" class="pv-panel divide-y pv-divider">
    <div class="px-5 py-4">
      <h2 id="settings-about" class="text-sm font-semibold">About</h2>
      <p class="mt-1 text-sm pv-muted">Application version and database schema version are tracked independently.</p>
    </div>
    <dl class="divide-y pv-divider px-5">
      <div class="flex items-center justify-between py-3 text-sm">
        <dt class="pv-muted">Application</dt>
        <dd class="font-medium">{appInfo?.name ?? 'PayVault'}</dd>
      </div>
      <div class="flex items-center justify-between py-3 text-sm">
        <dt class="pv-muted">Application version</dt>
        <dd class="font-medium tabular-nums">{appInfo?.version ?? 'Unavailable'}</dd>
      </div>
      <div class="flex items-center justify-between py-3 text-sm">
        <dt class="pv-muted">Database schema version</dt>
        <dd class="font-medium tabular-nums">{appInfo ? String(appInfo.schemaVersion) : 'Unavailable'}</dd>
      </div>
    </dl>
  </section>
</div>
