<script lang="ts">
  import type { Service, ServiceInput } from '../../lib/api';

  interface Props {
    mode: 'create' | 'edit';
    clientId: string;
    initial?: Service | null;
    submitting?: boolean;
    serverError?: string;
    onSave: (input: ServiceInput) => Promise<void> | void;
    onCancel: () => void;
  }

  let { mode, clientId, initial = null, submitting = false, serverError = '', onSave, onCancel }: Props = $props();

  let name = $state('');
  let description = $state('');
  let nameError = $state('');

  $effect(() => {
    name = initial?.name ?? '';
    description = initial?.description ?? '';
    nameError = '';
  });

  function validate(): boolean {
    nameError = '';
    const trimmedName = name.trim();
    if (!trimmedName) {
      nameError = 'Service name is required.';
    } else if (trimmedName.length > 160) {
      nameError = 'Service name must be 160 characters or fewer.';
    }
    return !nameError;
  }

  async function handleSubmit(event: SubmitEvent) {
    event.preventDefault();
    if (submitting || !validate()) return;
    await onSave({
      clientId,
      name: name.trim(),
      description: description.trim()
    });
  }
</script>

<div class="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" role="presentation">
  <div
    role="dialog"
    aria-modal="true"
    aria-labelledby="service-form-title"
    class="pv-panel w-full max-w-md shadow-xl"
  >
    <div class="border-b pv-divider px-5 py-4">
      <h2 id="service-form-title" class="text-base font-semibold">
        {mode === 'create' ? 'Add service' : 'Edit service'}
      </h2>
      <p class="mt-0.5 text-xs pv-muted">
        {mode === 'create' ? 'Track a service provided to this client.' : 'Update service name or description.'}
      </p>
    </div>

    <form class="space-y-4 px-5 py-4" onsubmit={handleSubmit} novalidate>
      {#if serverError}
        <div role="alert" class="rounded-md border border-error/40 bg-error/10 px-3 py-2 text-xs text-error">
          {serverError}
        </div>
      {/if}

      <div>
        <label for="service-name" class="block text-xs font-medium">
          Service name <span class="text-error" aria-hidden="true">*</span>
        </label>
        <input
          id="service-name"
          type="text"
          class="input input-sm mt-1 w-full border pv-divider bg-base-200 text-sm"
          bind:value={name}
          disabled={submitting}
          aria-required="true"
          aria-invalid={nameError ? 'true' : undefined}
          placeholder="Managed Hosting"
        />
        {#if nameError}
          <p role="alert" class="mt-1 text-xs text-error">{nameError}</p>
        {/if}
      </div>

      <div>
        <label for="service-description" class="block text-xs font-medium">Description</label>
        <textarea
          id="service-description"
          rows="3"
          class="textarea textarea-sm mt-1 w-full border pv-divider bg-base-200 text-sm"
          bind:value={description}
          disabled={submitting}
          placeholder="Optional scope or plan details"
        ></textarea>
      </div>

      <div class="flex items-center justify-end gap-2 border-t pv-divider pt-4">
        <button
          type="button"
          class="btn btn-sm btn-ghost"
          disabled={submitting}
          onclick={onCancel}
        >
          Cancel
        </button>
        <button
          type="submit"
          class="btn btn-sm btn-primary"
          disabled={submitting}
        >
          {submitting ? 'Saving...' : mode === 'create' ? 'Add service' : 'Save changes'}
        </button>
      </div>
    </form>
  </div>
</div>
