import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import type { BusinessProfile, Obligation } from '../../lib/api';

const mockRenderPaymentReminderCard = vi.fn<() => Promise<Blob>>();
const mockCopyBlobToClipboard = vi.fn<(p: Promise<Blob>) => Promise<boolean>>();
const mockDataUrlToPngBlob = vi.fn<() => Promise<Blob>>();

vi.mock('../../lib/shareCard', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../lib/shareCard')>();
  return {
    ...actual,
    renderPaymentReminderCard: () => mockRenderPaymentReminderCard(),
    copyBlobToClipboard: (p: Promise<Blob>) => mockCopyBlobToClipboard(p),
    dataUrlToPngBlob: () => mockDataUrlToPngBlob()
  };
});

import PaymentReminderModal from './PaymentReminderModal.svelte';

const obligation: Obligation = {
  id: 'ob-1',
  clientId: 'cli-1',
  clientName: 'Kite Labs',
  clientPhone: '98111 44556',
  serviceId: null,
  serviceName: '',
  agreementId: null,
  estimateId: 'est-1',
  estimateNumber: 'EST-2026-0002-BE7B',
  title: 'Q1 Compliance Retainer',
  amountPaise: 2850000,
  paidPaise: 850000,
  outstandingPaise: 2000000,
  originalDueDate: '2026-12-20',
  dueDate: '2026-12-20',
  overdueDays: 5,
  status: 'partial',
  notes: '',
  extensionCount: 0,
  periodTags: ['Dec 2026', 'Jan 2027'],
  breakdown: [
    { serviceName: 'GST Filing', amountPaise: 1050000 },
    { serviceName: 'Bookkeeping', amountPaise: 1800000 }
  ],
  createdAt: '2026-12-25T10:00:00Z',
  updatedAt: '2026-12-25T10:00:00Z'
};

const business: BusinessProfile = {
  businessName: 'Shah Advisory',
  payeeName: 'Vrajesh Shah',
  upiId: 'shahadvisory@okaxis',
  qrImageDataUrl:
    'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='
};

describe('PaymentReminderModal', () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('renders Paid and Total due rows, QR preview, fallback buttons, and concise WhatsApp preview', () => {
    mockRenderPaymentReminderCard.mockResolvedValue(new Blob(['card'], { type: 'image/png' }));
    mockCopyBlobToClipboard.mockResolvedValue(true);

    render(PaymentReminderModal, {
      obligation,
      business,
      onClose: vi.fn()
    });

    expect(screen.getByAltText('Payment QR code')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Copy card' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Copy QR only' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Download' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Copy text' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Open WhatsApp' })).toBeTruthy();
    expect(screen.getByText('Dec 2026')).toBeTruthy();
    expect(screen.getByText('Jan 2027')).toBeTruthy();
    expect(screen.getByText('GST Filing')).toBeTruthy();
    expect(screen.getByText('Bookkeeping')).toBeTruthy();
    expect(screen.getByText('Paid')).toBeTruthy();
    expect(screen.getByText('-₹8,500.00')).toBeTruthy();
    expect(screen.getByText('Total due')).toBeTruthy();

    const preview = screen.getByLabelText('WhatsApp message') as HTMLTextAreaElement;
    expect(preview.value).toContain('```');
    expect(preview.value).toContain('GST Filing');
    expect(preview.value).toContain('Bookkeeping');
    expect(preview.value).toContain('-₹8,500.00');
    expect(preview.value).toContain('*Total due: ₹20,000.00*');
    expect(preview.value).not.toContain('EST-2026-0002-BE7B');
    expect(preview.value).not.toContain('Client:');
    expect(preview.value.endsWith('_Sent with PayVault_')).toBe(true);
  });

  it('auto-copies card PNG on Open WhatsApp, opens digits-only wa.me link, and shares PNG on mobile', async () => {
    const cardBlob = new Blob(['card-png'], { type: 'image/png' });
    mockRenderPaymentReminderCard.mockResolvedValue(cardBlob);
    mockCopyBlobToClipboard.mockResolvedValue(true);
    const openSpy = vi.spyOn(window, 'open').mockImplementation(() => null);
    const shareSpy = vi.fn().mockResolvedValue(undefined);
    const canShareSpy = vi.fn().mockReturnValue(true);
    vi.stubGlobal('navigator', { canShare: canShareSpy, share: shareSpy });

    render(PaymentReminderModal, {
      obligation,
      business,
      onClose: vi.fn()
    });

    await fireEvent.click(screen.getByRole('button', { name: 'Open WhatsApp' }));
    expect(mockRenderPaymentReminderCard).toHaveBeenCalledTimes(1);
    expect(mockCopyBlobToClipboard).toHaveBeenCalledTimes(1);
    expect(openSpy).toHaveBeenCalledWith(
      expect.stringMatching(/^https:\/\/wa\.me\/919811144556\?text=/),
      '_blank',
      'noopener,noreferrer'
    );
    await waitFor(() => {
      expect(screen.getByText('Card copied — press ⌘V / Ctrl+V')).toBeTruthy();
    });

    await fireEvent.click(screen.getByRole('button', { name: 'Share on WhatsApp' }));
    await waitFor(() => {
      expect(shareSpy).toHaveBeenCalledTimes(1);
    });
    const shareArg = shareSpy.mock.calls[0][0] as { files: File[]; text: string };
    expect(shareArg.files[0].type).toBe('image/png');
    expect(shareArg.text).toContain('*Total due: ₹20,000.00*');
  });
});
