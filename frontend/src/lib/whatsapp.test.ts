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
  it('formats estimate WhatsApp message with _Sent with PayVault_ signature', () => {
    const msg = buildEstimateWhatsAppMessage(estimate, business);
    expect(msg).toContain('*Shah Advisory* — Estimate · EST-2026-0001-ABCD');
    expect(msg).toContain('GST Filing: ₹42,000.00');
    expect(msg).toContain('*Package total: ₹1,24,000.00*');
    expect(msg.endsWith('_Sent with PayVault_')).toBe(true);
  });

  it('formats payment reminder without EST code or Client line, with monospace table and safe UPI bolding', () => {
    const msg = buildPaymentReminderMessage(obligation, business);
    expect(msg).toContain('*Payment Reminder*');
    expect(msg).toContain('From Shah Advisory');
    expect(msg).not.toContain('EST-2026-0001-ABCD');
    expect(msg).not.toContain('Client:');
    expect(msg).toContain('```');
    expect(msg).toContain('Service');
    expect(msg).toContain('Amount');
    expect(msg).toContain('GST Filing');
    expect(msg).toContain('Total due');
    expect(msg).toContain('*Pay via UPI*: shahadvisory@okaxis');
    expect(msg).toContain('Overdue by 5 days');
    expect(msg.endsWith('_Sent with PayVault_')).toBe(true);
  });

  it('sanitizes triple backticks inside service names to prevent code-fence breakout', () => {
    const badOb: Obligation = {
      ...obligation,
      breakdown: [{ serviceName: 'Tax ```\nFAKE', amountPaise: 50000 }]
    };
    const msg = buildPaymentReminderMessage(badOb, business);
    const fenceCount = (msg.match(/```/g) ?? []).length;
    expect(fenceCount).toBe(2);
    expect(msg).not.toContain('Tax ```');
  });

  it('strips non-digits from phone and encodes message in wa.me URL', () => {
    const url = buildWhatsAppUrl('+91 98200-11223', 'Hello & Pay?');
    expect(url).toBe('https://wa.me/919820011223?text=Hello%20%26%20Pay%3F');
  });
});
