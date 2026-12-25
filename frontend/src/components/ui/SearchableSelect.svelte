<script lang="ts">
  import { onDestroy } from 'svelte';

  export interface SelectOption {
    value: string;
    label: string;
    meta?: string;
  }

  interface Props {
    id: string;
    value: string;
    options: SelectOption[];
    placeholder?: string;
    searchPlaceholder?: string;
    disabled?: boolean;
    allowCustom?: boolean;
    customLabel?: string;
    onSelect: (value: string) => void;
  }

  let {
    id,
    value,
    options,
    placeholder = 'Select...',
    searchPlaceholder = 'Search...',
    disabled = false,
    allowCustom = false,
    customLabel = 'Custom service',
    onSelect
  }: Props = $props();

  let open = $state(false);
  let rawQuery = $state('');
  let debouncedQuery = $state('');
  let timer: ReturnType<typeof setTimeout> | null = null;
  let rootEl: HTMLDivElement | undefined = $state();

  const selectedOption = $derived(options.find((opt) => opt.value === value) ?? null);
  const displayLabel = $derived(
    selectedOption ? selectedOption.label : allowCustom && value === '' ? customLabel : placeholder
  );

  const filtered = $derived.by(() => {
    const q = debouncedQuery.trim().toLowerCase();
    if (!q) return options;
    return options.filter(
      (opt) => opt.label.toLowerCase().includes(q) || (opt.meta?.toLowerCase().includes(q) ?? false)
    );
  });

  function handleQueryInput(event: Event) {
    const next = (event.currentTarget as HTMLInputElement).value;
    rawQuery = next;
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      debouncedQuery = next;
    }, 180);
  }

  function toggleOpen() {
    if (disabled) return;
    open = !open;
    if (open) {
      rawQuery = '';
      debouncedQuery = '';
    }
  }

  function pick(nextValue: string) {
    onSelect(nextValue);
    open = false;
    rawQuery = '';
    debouncedQuery = '';
  }

  function handleKeydown(event: KeyboardEvent) {
    if (event.key === 'Escape') {
      open = false;
    }
  }

  function handleWindowClick(event: MouseEvent) {
    if (!open || !rootEl) return;
    if (!rootEl.contains(event.target as Node)) {
      open = false;
    }
  }

  onDestroy(() => {
    if (timer) clearTimeout(timer);
  });
</script>

<svelte:window onclick={handleWindowClick} />

<div bind:this={rootEl} class="relative w-full">
  <button
    {id}
    type="button"
    role="combobox"
    aria-haspopup="listbox"
    aria-expanded={open}
    aria-controls="{id}-listbox"
    class="flex h-8 w-full items-center justify-between gap-2 rounded-md border pv-divider bg-base-200 px-2.5 text-left text-xs transition-colors hover:border-primary/60 disabled:opacity-50"
    onclick={toggleOpen}
    {disabled}
  >
    <span class="truncate {selectedOption || (allowCustom && value === '') ? 'text-base-content' : 'pv-muted'}">
      {displayLabel}
    </span>
    <svg class="h-3.5 w-3.5 shrink-0 pv-muted" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true">
      <path d="M4.5 6.5L8 10l3.5-3.5" stroke-linecap="round" stroke-linejoin="round" />
    </svg>
  </button>

  {#if open}
    <div
      class="absolute left-0 right-0 z-50 mt-1 overflow-hidden rounded-md border pv-divider bg-base-100 shadow-lg"
      onkeydown={handleKeydown}
      role="presentation"
    >
      <div class="border-b pv-divider p-1.5">
        <input
          type="search"
          aria-label="Filter options"
          class="input input-xs w-full border pv-divider bg-base-200 text-xs"
          placeholder={searchPlaceholder}
          value={rawQuery}
          oninput={handleQueryInput}
        />
      </div>
      <ul id="{id}-listbox" role="listbox" class="max-h-52 overflow-y-auto py-1 text-xs">
        {#if allowCustom}
          <li>
            <button
              type="button"
              role="option"
              aria-selected={value === ''}
              class="flex w-full items-center justify-between px-3 py-1.5 text-left transition-colors hover:bg-base-300 {value === '' ? 'bg-base-300/70 font-medium' : ''}"
              onclick={() => pick('')}
            >
              <span>{customLabel}</span>
              <span class="text-[10.5px] pv-muted">Manual</span>
            </button>
          </li>
        {/if}
        {#if filtered.length === 0}
          <li class="px-3 py-2 text-center pv-muted">No matches</li>
        {:else}
          {#each filtered as opt (opt.value)}
            <li>
              <button
                type="button"
                role="option"
                aria-selected={opt.value === value}
                class="flex w-full items-center justify-between gap-2 px-3 py-1.5 text-left transition-colors hover:bg-base-300 {opt.value === value ? 'bg-base-300/70 font-medium text-base-content' : ''}"
                onclick={() => pick(opt.value)}
              >
                <span class="truncate">{opt.label}</span>
                {#if opt.meta}
                  <span class="shrink-0 text-[10.5px] pv-muted">{opt.meta}</span>
                {/if}
              </button>
            </li>
          {/each}
        {/if}
      </ul>
    </div>
  {/if}
</div>
