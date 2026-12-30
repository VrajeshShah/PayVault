import { afterEach, describe, expect, it, vi } from 'vitest';
import type { BusinessProfile, Estimate, Obligation } from './api';
import { buildEstimatePdfBlob } from './estimatePdf';
import {
  buildEstimateTableRows,
  buildPaymentTableRows,
  copyBlobToClipboard,
  decodeBase64DataUrl,
  wrapText
} from './shareCard';

const business: BusinessProfile = {
  businessName: 'Shah Advisory',
  payeeName: 'Vrajesh Shah',
  upiId: 'shahadvisory@okaxis',
  qrImageDataUrl:
    'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='
};

const baseObligation: Obligation = {
  id: 'ob-1',
  clientId: 'cli-1',
  clientName: 'Acme Studio',
  clientPhone: '+91 9876543210',
  serviceId: null,
  serviceName: '',
  agreementId: null,
  estimateId: 'est-1',
  estimateNumber: 'EST-2026-0001-ABCD',
  title: 'Q4 Compliance Retainer',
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
    { serviceName: 'Bookkeeping & Advisory', amountPaise: 1800000 }
  ],
  createdAt: '2026-12-25T10:00:00Z',
  updatedAt: '2026-12-25T10:00:00Z'
};

const baseEstimate: Estimate = {
  id: 'est-1',
  estimateNumber: 'EST-2026-0001-ABCD',
  clientId: null,
  clientName: 'Rohan Mehta',
  clientPhone: '+91 9820012345',
  title: 'FY 2026-27 Compliance Package',
  billingTerm: '1_year',
  customDays: null,
  status: 'draft',
  totalPaise: 12400000,
  dueDate: '2027-01-05',
  notes: 'All filings included (subject to timely documents).',
  approvedAt: '',
  items: [
    { id: 'i1', estimateId: 'est-1', catalogServiceId: 'cat-1', serviceName: 'GST Filing', amountPaise: 4200000, sortOrder: 0 },
    { id: 'i2', estimateId: 'est-1', catalogServiceId: 'cat-2', serviceName: 'Bookkeeping', amountPaise: 8200000, sortOrder: 1 }
  ],
  createdAt: '2026-12-25T10:00:00Z',
  updatedAt: '2026-12-25T10:00:00Z'
};

describe('shareCard pure layout & clipboard helpers', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('wraps text across word boundaries, explicit newlines, and oversized single words', () => {
    const measure = (s: string) => s.length * 8;
    expect(wrapText('', 80, measure)).toEqual(['']);
    expect(wrapText('GST Filing Annual Return Package', 88, measure)).toEqual([
      'GST Filing',
      'Annual',
      'Return',
      'Package'
    ]);
    expect(wrapText('Line 1\nLine 2', 200, measure)).toEqual(['Line 1', 'Line 2']);
    expect(wrapText('ABCDEFGHIJK', 40, measure)).toEqual(['ABCDE', 'FGHIJ', 'K']);
  });

  it('builds payment table rows with breakdown, optional Paid row, and fallback title row', () => {
    const fullRows = buildPaymentTableRows(baseObligation);
    expect(fullRows).toEqual([
      { label: 'GST Filing', amount: '₹10,500.00', tone: 'normal' },
      { label: 'Bookkeeping & Advisory', amount: '₹18,000.00', tone: 'normal' },
      { label: 'Total due', amount: '₹28,500.00', tone: 'total' }
    ]);

    const partialRows = buildPaymentTableRows({
      ...baseObligation,
      paidPaise: 850000,
      outstandingPaise: 2000000,
      breakdown: []
    });
    expect(partialRows).toEqual([
      { label: 'Q4 Compliance Retainer', amount: '₹28,500.00', tone: 'normal' },
      { label: 'Paid', amount: '-₹8,500.00', tone: 'muted' },
      { label: 'Total due', amount: '₹20,000.00', tone: 'total' }
    ]);
  });

  it('builds estimate table rows with billing term in Package total', () => {
    const rows = buildEstimateTableRows(baseEstimate);
    expect(rows).toEqual([
      { label: 'GST Filing', amount: '₹42,000.00', tone: 'normal' },
      { label: 'Bookkeeping', amount: '₹82,000.00', tone: 'normal' },
      { label: 'Package total (1 year)', amount: '₹1,24,000.00', tone: 'total' }
    ]);
  });

  it('decodes base64 PNG data URLs into Blobs', async () => {
    const blob = decodeBase64DataUrl(business.qrImageDataUrl, 'image/png');
    expect(blob.type).toBe('image/png');
    expect(blob.size).toBeGreaterThan(0);
  });

  it('constructs ClipboardItem synchronously with blob promise and handles missing/failing APIs', async () => {
    const write = vi.fn().mockResolvedValue(undefined);
    const createdItems: Array<Record<string, unknown>> = [];
    class MockClipboardItem {
      constructor(public data: Record<string, unknown>) {
        createdItems.push(data);
      }
    }
    vi.stubGlobal('ClipboardItem', MockClipboardItem);
    vi.stubGlobal('navigator', { clipboard: { write } });

    const blobPromise = new Promise<Blob>((resolve) => {
      setTimeout(() => resolve(new Blob(['png'], { type: 'image/png' })), 5);
    });
    // Must invoke ClipboardItem & clipboard.write synchronously before awaiting.
    const resultPromise = copyBlobToClipboard(blobPromise);
    expect(createdItems).toHaveLength(1);
    expect(createdItems[0]['image/png']).toBe(blobPromise);
    expect(write).toHaveBeenCalledTimes(1);
    expect(await resultPromise).toBe(true);

    write.mockRejectedValueOnce(new Error('denied'));
    expect(await copyBlobToClipboard(Promise.resolve(new Blob(['png'])))).toBe(false);

    vi.stubGlobal('navigator', {});
    expect(await copyBlobToClipboard(Promise.resolve(new Blob(['png'])))).toBe(false);
  });
});

describe('buildEstimatePdfBlob', () => {
  it('generates a valid PDF 1.4 Blob containing estimate header, items, totals, and notes', async () => {
    const blob = buildEstimatePdfBlob(baseEstimate, business);
    expect(blob.type).toBe('application/pdf');
    expect(blob.size).toBeGreaterThan(200);

    const bytes = new Uint8Array(await blob.arrayBuffer());
    const text = new TextDecoder().decode(bytes);
    expect(text.startsWith('%PDF-1.4\n')).toBe(true);
    expect(text.trimEnd().endsWith('%%EOF')).toBe(true);
    expect(text).toContain('Shah Advisory');
    expect(text).toContain('EST-2026-0001-ABCD');
    expect(text).toContain('Rohan Mehta');
    expect(text).toContain('GST Filing');
    expect(text).toContain('Rs. 42,000.00');
    expect(text).toContain('Rs. 82,000.00');
    expect(text).toContain('Rs. 1,24,000.00');
    expect(text).toContain('Package Total \\(1 year\\)');
    expect(text).toContain('All filings included');
    expect(text).toContain('xref');
    expect(text).toContain('startxref');
  });

  it('paginates cleanly when an estimate has many line items', async () => {
    const manyItems = Array.from({ length: 45 }, (_, idx) => ({
      id: `item-${idx}`,
      estimateId: 'est-1',
      catalogServiceId: null,
      serviceName: `Compliance Service Line Item Number ${idx + 1} With Extended Label`,
      amountPaise: 100000,
      sortOrder: idx
    }));
    const blob = buildEstimatePdfBlob({ ...baseEstimate, items: manyItems, totalPaise: 4500000 }, null);
    const text = new TextDecoder().decode(await blob.arrayBuffer());
    expect(text).toContain('/Count 2');
    expect(text.trimEnd().endsWith('%%EOF')).toBe(true);
  });
});
