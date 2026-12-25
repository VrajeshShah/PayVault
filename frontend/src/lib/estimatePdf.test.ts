import { describe, expect, it, vi } from 'vitest';
import type { BusinessProfile, Estimate } from './api';
import { openPrintableEstimate } from './estimatePdf';

describe('openPrintableEstimate', () => {
  it('escapes HTML, wires print listener without inline onclick, and clears opener', () => {
    let writtenHtml = '';
    const printSpy = vi.fn();
    let clickHandler: (() => void) | null = null;
    const fakeButton = {
      addEventListener: (event: string, fn: () => void) => {
        if (event === 'click') clickHandler = fn;
      }
    };
    const fakeWin = {
      opener: window,
      print: printSpy,
      document: {
        open: vi.fn(),
        write: (html: string) => {
          writtenHtml = html;
        },
        close: vi.fn(),
        getElementById: (id: string) => (id === 'pv-print-btn' ? fakeButton : null)
      }
    };
    const openSpy = vi.spyOn(window, 'open').mockReturnValue(fakeWin as unknown as Window);

    const estimate: Estimate = {
      id: 'est-1',
      estimateNumber: 'EST-2026-0001-XXXX',
      clientId: 'cli-1',
      clientName: '<img src=x onerror=alert(1)>',
      clientPhone: '',
      title: 'Annual <script>alert(2)</script>',
      billingTerm: '1_year',
      customDays: null,
      status: 'draft',
      totalPaise: 100000,
      dueDate: '2027-01-05',
      notes: 'Note <b>bold</b>',
      approvedAt: '',
      items: [
        { id: 'i1', estimateId: 'est-1', catalogServiceId: null, serviceName: 'Svc <svg onload=alert(3)>', amountPaise: 100000, sortOrder: 0 }
      ],
      createdAt: '2026-12-25T00:00:00Z',
      updatedAt: '2026-12-25T00:00:00Z'
    };
    const biz: BusinessProfile = {
      businessName: 'Shah & Co',
      payeeName: 'Vrajesh',
      upiId: 'vrajesh@upi',
      qrImageDataUrl: ''
    };

    const ok = openPrintableEstimate(estimate, biz);
    expect(ok).toBe(true);
    expect(writtenHtml).not.toContain('<script>');
    expect(writtenHtml).not.toContain('<img src=x');
    expect(writtenHtml).not.toContain('<svg onload=');
    expect(writtenHtml).not.toContain('onclick=');
    expect(writtenHtml).toContain('&lt;script&gt;alert(2)&lt;/script&gt;');
    expect(writtenHtml).toContain('Shah &amp; Co');
    expect(writtenHtml).toContain('Generated with PayVault');
    expect(fakeWin.opener).toBeNull();
    expect(clickHandler).not.toBeNull();
    clickHandler!();
    expect(printSpy).toHaveBeenCalledTimes(1);

    openSpy.mockRestore();
  });

  it('returns false when popup is blocked', () => {
    const openSpy = vi.spyOn(window, 'open').mockReturnValue(null);
    const ok = openPrintableEstimate(
      {
        id: 'e',
        estimateNumber: 'EST-1',
        clientId: 'c',
        clientName: 'C',
        clientPhone: '',
        title: 'T',
        billingTerm: '1_year',
        customDays: null,
        status: 'draft',
        totalPaise: 100,
        dueDate: '',
        notes: '',
        approvedAt: '',
        items: [],
        createdAt: '',
        updatedAt: ''
      },
      null
    );
    expect(ok).toBe(false);
    openSpy.mockRestore();
  });
});
