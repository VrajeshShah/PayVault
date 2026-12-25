<script lang="ts">
  import type { BusinessProfile, Obligation } from '../../lib/api';
  import { formatDate, formatINR } from '../../lib/format';
  import { buildPaymentReminderMessage, buildWhatsAppUrl } from '../../lib/whatsapp';

  interface Props {
    obligation: Obligation;
    business: BusinessProfile | null;
    onClose: () => void;
  }

  let { obligation, business, onClose }: Props = $props();
  let copied = $state(false);
  let qrStatus = $state<'idle' | 'copied' | 'error'>('idle');

  const message = $derived(buildPaymentReminderMessage(obligation, business));
  const waUrl = $derived(buildWhatsAppUrl(obligation.clientPhone, message));
  const canShareFiles = $derived(
    typeof navigator !== 'undefined' && typeof navigator.canShare === 'function'
  );

  function decodeBase64DataUrl(dataUrl: string, mime: string): Blob {
    const comma = dataUrl.indexOf(',');
    const b64 = comma >= 0 ? dataUrl.slice(comma + 1) : dataUrl;
    const binary = atob(b64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return new Blob([bytes], { type: mime });
  }

  async function dataUrlToPngBlob(dataUrl: string): Promise<Blob> {
    if (dataUrl.startsWith('data:image/png;base64,')) {
      return decodeBase64DataUrl(dataUrl, 'image/png');
    }
    const img = new Image();
    img.src = dataUrl;
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error('Unable to load QR image'));
    });
    const maxDim = 2048;
    const rawW = img.naturalWidth || 512;
    const rawH = img.naturalHeight || 512;
    const scale = Math.min(1, maxDim / Math.max(rawW, rawH));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(rawW * scale));
    canvas.height = Math.max(1, Math.round(rawH * scale));
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas unavailable');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    return await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('PNG export failed'))), 'image/png');
    });
  }

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(message);
      copied = true;
      setTimeout(() => (copied = false), 2000);
    } catch {
      copied = false;
    }
  }

  async function handleCopyQr() {
    if (!business?.qrImageDataUrl) return;
    try {
      const pngBlob = await dataUrlToPngBlob(business.qrImageDataUrl);
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': pngBlob })]);
      qrStatus = 'copied';
      setTimeout(() => (qrStatus = 'idle'), 2500);
    } catch {
      qrStatus = 'error';
      setTimeout(() => (qrStatus = 'idle'), 3000);
    }
  }

  async function handleShareQr() {
    if (!business?.qrImageDataUrl) return;
    try {
      const pngBlob = await dataUrlToPngBlob(business.qrImageDataUrl);
      const file = new File([pngBlob], 'payvault-payment-qr.png', { type: 'image/png' });
      if (navigator.canShare?.({ files: [file] })) {
        await navigator.share({ files: [file], text: message });
        return;
      }
      handleDownloadQr();
    } catch {
      // User dismissed share sheet or unsupported browser
    }
  }

  function handleDownloadQr() {
    if (!business?.qrImageDataUrl) return;
    const ext = business.qrImageDataUrl.startsWith('data:image/jpeg')
      ? 'jpg'
      : business.qrImageDataUrl.startsWith('data:image/webp')
        ? 'webp'
        : 'png';
    const link = document.createElement('a');
    link.href = business.qrImageDataUrl;
    link.download = `payvault-payment-qr.${ext}`;
    link.click();
  }
</script>

<div class="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4" role="presentation">
  <div role="dialog" aria-modal="true" aria-labelledby="reminder-modal-title" class="pv-panel flex max-h-[90vh] w-full max-w-lg flex-col shadow-2xl">
    <div class="border-b pv-divider px-5 py-4 flex items-center justify-between gap-3">
      <div class="min-w-0">
        <h2 id="reminder-modal-title" class="text-[15px] font-semibold">Payment reminder</h2>
        <p class="mt-0.5 text-xs pv-muted truncate">{obligation.clientName} · Due {formatDate(obligation.dueDate)}</p>
      </div>
      <span class="shrink-0 text-sm font-semibold tabular-nums">{formatINR(obligation.outstandingPaise)}</span>
    </div>

    <div class="flex-1 space-y-4 overflow-y-auto px-5 py-4">
      {#if business?.qrImageDataUrl}
        <div class="flex items-start gap-4 rounded-md border pv-divider bg-base-200/60 p-3">
          <img
            src={business.qrImageDataUrl}
            alt="Payment QR code"
            class="h-28 w-28 shrink-0 rounded-md border pv-divider bg-white object-contain p-1"
          />
          <div class="min-w-0 space-y-2">
            <div>
              <p class="text-xs font-medium">{business.payeeName || business.businessName || 'Payment QR'}</p>
              {#if business.upiId}
                <p class="truncate text-xs pv-muted tabular-nums">{business.upiId}</p>
              {/if}
            </div>
            <p class="text-[11px] leading-snug pv-muted">
              WhatsApp links can't auto-attach images. Copy QR and paste (⌘V / Ctrl+V) into the chat, or download &amp; attach.
            </p>
            <div class="flex flex-wrap gap-1.5">
              <button type="button" class="btn btn-xs btn-primary" onclick={handleCopyQr}>
                {qrStatus === 'copied' ? 'QR copied!' : qrStatus === 'error' ? 'Copy failed' : 'Copy QR image'}
              </button>
              <button type="button" class="btn btn-xs btn-outline" onclick={handleDownloadQr}>Download</button>
              {#if canShareFiles}
                <button type="button" class="btn btn-xs btn-outline" onclick={handleShareQr}>Share QR</button>
              {/if}
            </div>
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
            <span class="rounded-full border border-primary/40 bg-primary/10 px-2.5 py-0.5 text-[11px] font-medium text-primary">
              {tag}
            </span>
          {/each}
        </div>
      {/if}

      {#if obligation.breakdown.length > 0}
        <div>
          <p class="mb-1.5 text-[11px] font-semibold uppercase tracking-wide pv-muted">Linked estimate services</p>
          <div class="divide-y pv-divider rounded-md border pv-divider">
            {#each obligation.breakdown as item}
              <div class="flex items-center justify-between gap-3 px-3 py-2 text-xs">
                <span class="font-medium truncate">{item.serviceName}</span>
                <span class="shrink-0 tabular-nums font-medium">{formatINR(item.amountPaise)}</span>
              </div>
            {/each}
          </div>
        </div>
      {/if}

      <div>
        <label for="reminder-msg-preview" class="block text-[11px] font-semibold uppercase tracking-wide pv-muted">
          WhatsApp message
        </label>
        <textarea
          id="reminder-msg-preview"
          readonly
          rows="11"
          class="textarea textarea-sm mt-1 w-full border pv-divider bg-base-200 font-mono text-[11.5px] leading-relaxed"
          value={message}
        ></textarea>
      </div>
    </div>

    <div class="flex items-center justify-end gap-2 border-t pv-divider px-5 py-3">
      <button type="button" class="btn btn-sm btn-ghost" onclick={onClose}>Close</button>
      <button type="button" class="btn btn-sm btn-outline" onclick={handleCopy}>
        {copied ? 'Copied' : 'Copy message'}
      </button>
      <a href={waUrl} target="_blank" rel="noopener noreferrer" class="btn btn-sm btn-primary">
        Open WhatsApp
      </a>
    </div>
  </div>
</div>
