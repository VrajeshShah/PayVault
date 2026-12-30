<script lang="ts">
  import type { BusinessProfile, Obligation } from '../../lib/api';
  import { formatDate, formatINR } from '../../lib/format';
  import {
    copyBlobToClipboard,
    dataUrlToPngBlob,
    renderPaymentReminderCard
  } from '../../lib/shareCard';
  import { buildPaymentReminderMessage, buildWhatsAppUrl } from '../../lib/whatsapp';

  interface Props {
    obligation: Obligation;
    business: BusinessProfile | null;
    onClose: () => void;
  }

  let { obligation, business, onClose }: Props = $props();
  let copiedText = $state(false);
  let cardStatus = $state<'idle' | 'copied' | 'error'>('idle');
  let qrStatus = $state<'idle' | 'copied' | 'error'>('idle');
  let waHint = $state('');

  const message = $derived(buildPaymentReminderMessage(obligation, business));
  const waUrl = $derived(buildWhatsAppUrl(obligation.clientPhone, message));
  const canShareFiles = $derived(
    typeof navigator !== 'undefined' && typeof navigator.canShare === 'function'
  );

  function downloadBlob(blob: Blob, filename: string) {
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function handleOpenWhatsApp() {
    // Construct ClipboardItem synchronously inside click handler for Safari compatibility.
    const copiedPromise = copyBlobToClipboard(renderPaymentReminderCard(obligation, business));
    window.open(waUrl, '_blank', 'noopener,noreferrer');
    copiedPromise.then((ok) => {
      if (ok) {
        waHint = 'Card copied — press ⌘V / Ctrl+V';
        setTimeout(() => (waHint = ''), 4000);
      }
    });
  }

  async function handleShareOnWhatsApp() {
    try {
      const cardBlob = await renderPaymentReminderCard(obligation, business);
      const file = new File([cardBlob], 'payvault-payment-reminder.png', { type: 'image/png' });
      if (navigator.canShare?.({ files: [file] })) {
        await navigator.share({ files: [file], text: message });
        return;
      }
      downloadBlob(cardBlob, 'payvault-payment-reminder.png');
    } catch {
      // User dismissed share sheet or rendering failed; fall back silently.
    }
  }

  async function handleCopyCard() {
    const ok = await copyBlobToClipboard(renderPaymentReminderCard(obligation, business));
    cardStatus = ok ? 'copied' : 'error';
    setTimeout(() => (cardStatus = 'idle'), 2500);
  }

  async function handleCopyQrOnly() {
    if (!business?.qrImageDataUrl) return;
    const ok = await copyBlobToClipboard(dataUrlToPngBlob(business.qrImageDataUrl));
    qrStatus = ok ? 'copied' : 'error';
    setTimeout(() => (qrStatus = 'idle'), 2500);
  }

  async function handleDownloadCard() {
    try {
      const cardBlob = await renderPaymentReminderCard(obligation, business);
      downloadBlob(cardBlob, 'payvault-payment-reminder.png');
    } catch {
      if (!business?.qrImageDataUrl) return;
      const link = document.createElement('a');
      link.href = business.qrImageDataUrl;
      link.download = 'payvault-payment-qr.png';
      link.click();
    }
  }

  async function handleCopyText() {
    try {
      await navigator.clipboard.writeText(message);
      copiedText = true;
      setTimeout(() => (copiedText = false), 2000);
    } catch {
      copiedText = false;
    }
  }
</script>

<div class="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4" role="presentation">
  <div role="dialog" aria-modal="true" aria-labelledby="reminder-modal-title" class="pv-panel flex max-h-full w-full max-w-lg flex-col shadow-2xl">
    <div class="border-b pv-divider px-5 py-4 flex items-center justify-between gap-3">
      <div class="min-w-0">
        <h2 id="reminder-modal-title" class="text-base font-semibold">Payment reminder</h2>
        <p class="mt-0.5 text-xs pv-muted truncate">{obligation.clientName} · Due {formatDate(obligation.dueDate)}</p>
      </div>
      <span class="shrink-0 text-sm font-semibold tabular-nums">{formatINR(obligation.outstandingPaise)}</span>
    </div>

    <div class="flex-1 space-y-4 overflow-y-auto px-5 py-4">
      {#if waHint}
        <div role="status" class="rounded-md border border-success/40 bg-success/10 px-3 py-2 text-xs text-success">
          {waHint}
        </div>
      {/if}

      {#if business?.qrImageDataUrl}
        <div class="flex items-start gap-4 rounded-md border pv-divider bg-base-200/60 p-3">
          <img
            src={business.qrImageDataUrl}
            alt="Payment QR code"
            class="h-24 w-24 shrink-0 rounded-md border pv-divider bg-white object-contain p-1"
          />
          <div class="min-w-0 space-y-1.5">
            <p class="text-xs font-medium">{business.payeeName || business.businessName || 'Payment QR'}</p>
            {#if business.upiId}
              <p class="truncate text-xs pv-muted tabular-nums">{business.upiId}</p>
            {/if}
            <p class="text-xs leading-snug pv-muted">
              Open WhatsApp copies the payment card PNG with your QR &amp; breakdown ready to paste.
            </p>
          </div>
        </div>
      {:else}
        <div class="rounded-md border border-warning/40 bg-warning/10 px-3 py-2 text-xs text-warning">
          No payment QR uploaded yet. Upload your UPI QR image in Settings → Business &amp; Payment QR.
        </div>
      {/if}

      {#if obligation.periodTags.length > 0}
        <div class="flex flex-wrap gap-1.5">
          {#each obligation.periodTags as tag (tag)}
            <span class="rounded-full border border-primary/40 bg-primary/10 px-2.5 py-0.5 text-xs font-medium text-primary">
              {tag}
            </span>
          {/each}
        </div>
      {/if}

      <div class="divide-y pv-divider rounded-md border pv-divider">
        {#each obligation.breakdown as item}
          <div class="flex items-center justify-between gap-3 px-3 py-2 text-xs">
            <span class="font-medium truncate">{item.serviceName}</span>
            <span class="shrink-0 tabular-nums font-medium">{formatINR(item.amountPaise)}</span>
          </div>
        {/each}
        {#if obligation.paidPaise > 0}
          <div class="flex items-center justify-between gap-3 px-3 py-2 text-xs pv-muted">
            <span>Paid</span>
            <span class="shrink-0 tabular-nums">-{formatINR(obligation.paidPaise)}</span>
          </div>
        {/if}
        <div class="flex items-center justify-between gap-3 bg-base-200/60 px-3 py-2 text-xs font-semibold">
          <span>Total due</span>
          <span class="shrink-0 tabular-nums">{formatINR(obligation.outstandingPaise)}</span>
        </div>
      </div>

      <div>
        <label for="reminder-msg-preview" class="block text-xs font-semibold uppercase tracking-wide pv-muted">
          WhatsApp message
        </label>
        <textarea
          id="reminder-msg-preview"
          readonly
          rows="8"
          class="textarea textarea-sm mt-1 w-full border pv-divider bg-base-200 font-mono text-xs leading-relaxed"
          value={message}
        ></textarea>
      </div>

      <div class="flex flex-wrap items-center gap-1.5">
        <button type="button" class="btn btn-xs btn-outline" onclick={handleCopyCard}>
          {cardStatus === 'copied' ? 'Card copied!' : cardStatus === 'error' ? 'Copy failed' : 'Copy card'}
        </button>
        {#if business?.qrImageDataUrl}
          <button type="button" class="btn btn-xs btn-outline" onclick={handleCopyQrOnly}>
            {qrStatus === 'copied' ? 'QR copied!' : qrStatus === 'error' ? 'Copy failed' : 'Copy QR only'}
          </button>
        {/if}
        <button type="button" class="btn btn-xs btn-outline" onclick={handleDownloadCard}>
          Download
        </button>
        <button type="button" class="btn btn-xs btn-outline" onclick={handleCopyText}>
          {copiedText ? 'Copied!' : 'Copy text'}
        </button>
      </div>
    </div>

    <div class="flex flex-wrap items-center justify-end gap-2 border-t pv-divider px-5 py-3">
      <button type="button" class="btn btn-sm btn-ghost" onclick={onClose}>Close</button>
      {#if canShareFiles}
        <button type="button" class="btn btn-sm btn-outline" onclick={handleShareOnWhatsApp}>
          Share on WhatsApp
        </button>
      {/if}
      <button type="button" class="btn btn-sm btn-primary" onclick={handleOpenWhatsApp}>
        Open WhatsApp
      </button>
    </div>
  </div>
</div>
