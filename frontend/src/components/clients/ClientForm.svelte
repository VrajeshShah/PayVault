<script lang="ts">
  import { normalizeIndianPhone } from '../../../../shared/phone';
  import type { Client, ClientInput } from '../../lib/api';

  interface Props {
    mode: 'create' | 'edit';
    initial?: Client | null;
    submitting?: boolean;
    serverError?: string;
    onSave: (input: ClientInput) => Promise<void> | void;
    onCancel: () => void;
  }

  let { mode, initial = null, submitting = false, serverError = '', onSave, onCancel }: Props = $props();

  let name = $state('');
  let phone = $state('');
  let nameError = $state('');
  let phoneError = $state('');

  $effect(() => {
    name = initial?.name ?? '';
    phone = initial?.phone ?? '';
    nameError = '';
    phoneError = '';
  });

  function handlePhoneBlur() {
    phone = normalizeIndianPhone(phone);
  }

  function validate(): boolean {
    nameError = '';
    phoneError = '';
    const trimmedName = name.trim();
    const normalizedPhone = normalizeIndianPhone(phone);
    phone = normalizedPhone;
    if (!trimmedName) {
      nameError = 'Client name is required.';
    } else if (trimmedName.length > 160) {
      nameError = 'Client name must be 160 characters or fewer.';
    }
    if (!normalizedPhone) {
      phoneError = 'Mobile number is required.';
    } else if (normalizedPhone.length > 40) {
      phoneError = 'Mobile number must be 40 characters or fewer.';
    }
    return !nameError && !phoneError;
  }

  async function handleSubmit(event: SubmitEvent) {
    event.preventDefault();
    if (submitting || !validate()) return;
    await onSave({
      name: name.trim(),
      phone: normalizeIndianPhone(phone)
    });
  }
</script>

<div class="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" role="presentation">
  <div
    role="dialog"
    aria-modal="true"
    aria-labelledby="client-form-title"
    class="pv-panel w-full max-w-md shadow-xl"
  >
    <div class="border-b pv-divider px-5 py-4">
      <h2 id="client-form-title" class="text-base font-semibold">
        {mode === 'create' ? 'Add client' : 'Edit client'}
      </h2>
      <p class="mt-0.5 text-xs pv-muted">
        {mode === 'create' ? 'Create a client with name and mobile number.' : 'Update client name or mobile number.'}
      </p>
    </div>

    <form class="space-y-4 px-5 py-4" onsubmit={handleSubmit} novalidate>
      {#if serverError}
        <div role="alert" class="rounded-md border border-error/40 bg-error/10 px-3 py-2 text-xs text-error">
          {serverError}
        </div>
      {/if}

      <div>
        <label for="client-name" class="block text-xs font-medium">
          Client name <span class="text-error" aria-hidden="true">*</span>
        </label>
        <input
          id="client-name"
          type="text"
          class="input input-sm mt-1 w-full border pv-divider bg-base-200 text-sm"
          bind:value={name}
          disabled={submitting}
          aria-required="true"
          aria-invalid={nameError ? 'true' : undefined}
          placeholder="Acme Studio"
        />
        {#if nameError}
          <p role="alert" class="mt-1 text-xs text-error">{nameError}</p>
        {/if}
      </div>

      <div>
        <label for="client-phone" class="block text-xs font-medium">
          Mobile number <span class="text-error" aria-hidden="true">*</span>
        </label>
        <input
          id="client-phone"
          type="tel"
          class="input input-sm mt-1 w-full border pv-divider bg-base-200 text-sm"
          bind:value={phone}
          onblur={handlePhoneBlur}
          disabled={submitting}
          aria-required="true"
          aria-invalid={phoneError ? 'true' : undefined}
          placeholder="+91 9876543210"
        />
        <p class="mt-1 text-xs pv-muted">Default +91 if no country code.</p>
        {#if phoneError}
          <p role="alert" class="mt-1 text-xs text-error">{phoneError}</p>
        {/if}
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
          {submitting ? 'Saving...' : mode === 'create' ? 'Create client' : 'Save changes'}
        </button>
      </div>
    </form>
  </div>
</div>
