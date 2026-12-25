import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/svelte';
import type { BusinessProfile, Obligation } from '../../lib/api';
import PaymentReminderModal from './PaymentReminderModal.svelte';

const obligation: Obligation = {
  id: 'ob-1',
  clientId: 'cli-1',
  clientName: 'Kite Labs',
  clientPhone: '+91 98111 44556',
  serviceId: null,
  serviceName: '',
  agreementId: null,
  estimateId: 'est-1',
  estimateNumber: 'EST-2026-0002-BE7B',
  title: 'Q1 Compliance Retainer',
  amountPaise: 2850000,
  paidPaise: 0,
  outstandingPaise: 2850000,
  originalDueDate: '2026-12-20',
  dueDate: '2026-12-20',
  overdueDays: 5,
  status: 'pending',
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
  });

  it('renders uploaded QR image, action buttons, month tags, breakdown, and tabulated WhatsApp preview', () => {
    render(PaymentReminderModal, {
      obligation,
      business,
      onClose: vi.fn()
    });

    expect(screen.getByAltText('Payment QR code')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Copy QR image' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Download' })).toBeTruthy();
    expect(screen.getByText('Dec 2026')).toBeTruthy();
    expect(screen.getByText('Jan 2027')).toBeTruthy();
    expect(screen.getByText('GST Filing')).toBeTruthy();
    expect(screen.getByText('Bookkeeping')).toBeTruthy();

    const preview = screen.getByLabelText('WhatsApp message') as HTMLTextAreaElement;
    expect(preview.value).toContain('```');
    expect(preview.value).not.toContain('EST-2026-0002-BE7B');
    expect(preview.value).not.toContain('Client:');
    expect(preview.value.endsWith('_Sent with PayVault_')).toBe(true);
  });
});
