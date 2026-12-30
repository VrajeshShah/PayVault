import { describe, expect, it } from 'vitest';
import type { BusinessProfile, Estimate, Obligation } from './api';
import { buildEstimateWhatsAppMessage, buildPaymentReminderMessage, buildWhatsAppUrl } from './whatsapp';

const business: BusinessProfile = {
  businessName: 'Shah Advisory',
  payeeName: 'Vrajesh Shah',
  upiId: 'shahadvisory@okaxis',
  qrImageDataUrl: 'data:image/png;base64,iVBORw0KGgo='
};

const estimate: Estimate = {
  id: 'est-1',
  estimateNumber: 'EST-2026-0001-ABCD',
  clientId: 'cli-1',
  clientName: 'Acme Studio',
  clientPhone: '+91 98200 11223',
  title: 'FY 2026-27 Compliance Package',
  billingTerm: '1_year',
  customDays: null,
  status: 'approved',
  totalPaise: 12400000,
  dueDate: '2027-01-05',
  notes: 'All filings included.',
  approvedAt: '2026-12-25T10:00:00Z',
  items: [
    { id: 'i1', estimateId: 'est-1', catalogServiceId: 'cat-1', serviceName: 'GST Filing', amountPaise: 4200000, sortOrder: 0 },
    { id: 'i2', estimateId: 'est-1', catalogServiceId: 'cat-2', serviceName: 'Bookkeeping', amountPaise: 8200000, sortOrder: 1 }
  ],
  createdAt: '2026-12-25T10:00:00Z',
  updatedAt: '2026-12-25T10:00:00Z'
};

const obligation: Obligation = {
  id: 'ob-1',
  clientId: 'cli-1',
  clientName: 'Acme Studio',
  clientPhone: '+91 98200 11223',
  serviceId: null,
  serviceName: '',
  agreementId: null,
  estimateId: 'est-1',
  estimateNumber: 'EST-2026-0001-ABCD',
  title: 'FY 2026-27 Q4 Instalment',
  amountPaise: 2850000,
  paidPaise: 0,
  outstandingPaise: 2850000,
  originalDueDate: '2026-12-20',
  dueDate: '2026-12-20',
  overdueDays: 5,
  status: 'pending',
  notes: '',
  extensionCount: 0,
  periodTags: ['Dec 2026'],
  breakdown: [
    { serviceName: 'GST Filing', amountPaise: 1050000 },
    { serviceName: 'Bookkeeping', amountPaise: 1800000 }
  ],
  createdAt: '2026-12-25T10:00:00Z',
  updatedAt: '2026-12-25T10:00:00Z'
};

describe('whatsapp message builders', () => {
  it('formats concise estimate WhatsApp message paired with PDF/card attachment', () => {
    const msg = buildEstimateWhatsAppMessage(estimate, business);
    expect(msg).toContain('*Shah Advisory* — Estimate · EST-2026-0001-ABCD');
    expect(msg).toContain('FY 2026-27 Compliance Package (1 year)');
    expect(msg).toContain('*Package total: ₹1,24,000.00*');
    expect(msg).toContain('Estimate PDF / card is attached.');
    expect(msg).not.toContain('GST Filing: ₹42,000.00');
    expect(msg.endsWith('_Sent with PayVault_')).toBe(true);
  });

  it('formats payment reminder with aligned monospace breakdown table matching buildPaymentTableRows', () => {
    const msg = buildPaymentReminderMessage(obligation, business);
    expect(msg).toContain('*Payment Reminder*');
    expect(msg).toContain('From Shah Advisory');
    expect(msg).toContain('Period: Dec 2026');
    expect(msg).toContain('```');
    expect(msg).toContain('Service');
    expect(msg).toContain('Amount');
    expect(msg).toContain('GST Filing');
    expect(msg).toContain('₹10,500.00');
    expect(msg).toContain('Bookkeeping');
    expect(msg).toContain('₹18,000.00');
    expect(msg).toContain('Total due');
    expect(msg).toContain('*Total due: ₹28,500.00*');
    expect(msg).toContain('Overdue by 5 days');
    expect(msg).toContain('*Pay via UPI*: shahadvisory@okaxis');
    expect(msg).toContain('Name: Vrajesh Shah');
    expect(msg).toContain('_(Payment card & QR attached)_');
    expect(msg).not.toContain('EST-2026-0001-ABCD');
    expect(msg).not.toContain('Client:');
    expect(msg.endsWith('_Sent with PayVault_')).toBe(true);
  });

  it('includes Paid row inside table for partial obligations and drops QR mention when no QR exists', () => {
    const msg = buildPaymentReminderMessage(
      { ...obligation, paidPaise: 1000000, outstandingPaise: 1850000, overdueDays: 0 },
      { ...business, qrImageDataUrl: '' }
    );
    expect(msg).toContain('```');
    expect(msg).toContain('Paid');
    expect(msg).toContain('-₹10,000.00');
    expect(msg).toContain('Total due');
    expect(msg).toContain('*Total due: ₹18,500.00*');
    expect(msg).toContain('_(Payment card attached)_');
  });

  it('normalizes Indian phones and strips non-digits in wa.me URL', () => {
    expect(buildWhatsAppUrl('9876543210', 'Hi')).toBe('https://wa.me/919876543210?text=Hi');
    expect(buildWhatsAppUrl('09876543210', 'Hi')).toBe('https://wa.me/919876543210?text=Hi');
    expect(buildWhatsAppUrl('919876543210', 'Hi')).toBe('https://wa.me/919876543210?text=Hi');
    expect(buildWhatsAppUrl('+91 98200-11223', 'Hello & Pay?')).toBe(
      'https://wa.me/919820011223?text=Hello%20%26%20Pay%3F'
    );
    expect(buildWhatsAppUrl('+44 7700 900077', 'Hi')).toBe('https://wa.me/447700900077?text=Hi');
    expect(buildWhatsAppUrl('', 'Hi')).toBe('https://wa.me/?text=Hi');
  });
});
