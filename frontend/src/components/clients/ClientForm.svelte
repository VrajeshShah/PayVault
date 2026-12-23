<script lang="ts">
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
  let contactName = $state('');
  let email = $state('');
  let phone = $state('');
  let notes = $state('');
  let nameError = $state('');
  let emailError = $state('');

  $effect(() => {
    name = initial?.name ?? '';
    contactName = initial?.contactName ?? '';
    email = initial?.email ?? '';
    phone = initial?.phone ?? '';
    notes = initial?.notes ?? '';
    nameError = '';
    emailError = '';
  });

  function isValidEmail(value: string): boolean {
    return /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(value);
  }

  function validate(): boolean {
    nameError = '';
    emailError = '';
    const trimmedName = name.trim();
    const trimmedEmail = email.trim();
    if (!trimmedName) {
      nameError = 'Client name is required.';
    } else if (trimmedName.length > 160) {
      nameError = 'Client name must be 160 characters or fewer.';
    }
    if (trimmedEmail.length > 254) {
      emailError = 'Email must be 254 characters or fewer.';
    } else if (trimmedEmail && !isValidEmail(trimmedEmail)) {
      emailError = 'Enter a valid email address.';
    }
    return !nameError && !emailError;
  }

  async function handleSubmit(event: SubmitEvent) {
    event.preventDefault();
    if (submitting || !validate()) return;
    await onSave({
      name: name.trim(),
      contactName: contactName.trim(),
      email: email.trim(),
      phone: phone.trim(),
      notes: notes.trim()
    });
  }
</script>

<div class="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" role="presentation">
  <div
    role="dialog"
    aria-modal="true"
    aria-labelledby="client-form-title"
    class="pv-panel w-full max-w-lg shadow-xl"
  >
    <div class="border-b pv-divider px-5 py-4">
      <h2 id="client-form-title" class="text-base font-semibold">
        {mode === 'create' ? 'Add client' : 'Edit client'}
      </h2>
      <p class="mt-0.5 text-xs pv-muted">
        {mode === 'create' ? 'Create a new local client record.' : 'Update contact details for this client.'}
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
          Name <span class="text-error" aria-hidden="true">*</span>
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

      <div class="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div>
          <label for="client-contact" class="block text-xs font-medium">Contact name</label>
          <input
            id="client-contact"
            type="text"
            class="input input-sm mt-1 w-full border pv-divider bg-base-200 text-sm"
            bind:value={contactName}
            disabled={submitting}
            placeholder="Ada Lovelace"
          />
        </div>
        <div>
          <label for="client-phone" class="block text-xs font-medium">Phone</label>
          <input
            id="client-phone"
            type="tel"
            class="input input-sm mt-1 w-full border pv-divider bg-base-200 text-sm"
            bind:value={phone}
            disabled={submitting}
            placeholder="+1 555 0100"
          />
        </div>
      </div>

      <div>
        <label for="client-email" class="block text-xs font-medium">Email</label>
        <input
          id="client-email"
          type="email"
          class="input input-sm mt-1 w-full border pv-divider bg-base-200 text-sm"
          bind:value={email}
          disabled={submitting}
          aria-invalid={emailError ? 'true' : undefined}
          placeholder="billing@example.com"
        />
        {#if emailError}
          <p role="alert" class="mt-1 text-xs text-error">{emailError}</p>
        {/if}
      </div>

      <div>
        <label for="client-notes" class="block text-xs font-medium">Notes</label>
        <textarea
          id="client-notes"
          rows="3"
          class="textarea textarea-sm mt-1 w-full border pv-divider bg-base-200 text-sm"
          bind:value={notes}
          disabled={submitting}
          placeholder="Optional internal notes"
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
          {submitting ? 'Saving...' : mode === 'create' ? 'Create client' : 'Save changes'}
        </button>
      </div>
    </form>
  </div>
</div>
