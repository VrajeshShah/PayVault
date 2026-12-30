import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/svelte';
import type { CatalogService, Client } from '../../lib/api';
import AddPaymentModal from './AddPaymentModal.svelte';

const clients: Client[] = [
  {
    id: 'c-1',
    name: 'Acme Studio',
    phone: '+91 9876543210',
    status: 'active',
    isBlocked: false,
    blockedAt: '',
    blockReason: '',
    createdAt: '2026-12-01T00:00:00Z',
    updatedAt: '2026-12-01T00:00:00Z'
  },
  {
    id: 'c-2',
    name: 'Beacon Co',
    phone: '+91 9123456789',
    status: 'active',
    isBlocked: false,
    blockedAt: '',
    blockReason: '',
    createdAt: '2026-12-01T00:00:00Z',
    updatedAt: '2026-12-01T00:00:00Z'
  }
];

const catalogServices: CatalogService[] = [
  {
    id: 'cat-1',
    name: 'GST Filing',
    defaultAmountPaise: 0,
    status: 'active',
    createdAt: '2026-12-01T00:00:00Z',
    updatedAt: '2026-12-01T00:00:00Z'
  },
  {
    id: 'cat-2',
    name: 'Bookkeeping',
    defaultAmountPaise: 0,
    status: 'active',
    createdAt: '2026-12-01T00:00:00Z',
    updatedAt: '2026-12-01T00:00:00Z'
  }
];

describe('AddPaymentModal', () => {
  afterEach(() => {
    cleanup();
  });

  it('shows read-only client chip when lockedClient is passed and no Link estimate dropdown', () => {
    render(AddPaymentModal, {
      lockedClient: clients[0],
      catalogServices,
      submitting: false,
      serverError: '',
      onSave: vi.fn(),
      onCancel: vi.fn()
    });

    expect(screen.getByText('Acme Studio · +91 9876543210')).toBeTruthy();
    expect(screen.queryByLabelText(/Link estimate/i)).toBeNull();
    expect(screen.queryByLabelText('Client *')).toBeNull();
  });

  it('shows searchable client dropdown when unlocked and computes live sum across multiple service rows', async () => {
    const onSave = vi.fn().mockResolvedValue(undefined);
    render(AddPaymentModal, {
      clients,
      catalogServices,
      submitting: false,
      serverError: '',
      onSave,
      onCancel: vi.fn()
    });

    expect(screen.getByLabelText('Client *')).toBeTruthy();
    expect(screen.queryByLabelText(/Link estimate/i)).toBeNull();

    // First row defaults to GST Filing
    await fireEvent.input(screen.getByLabelText('Service 1 amount in INR'), { target: { value: '1200' } });
    expect(screen.getByText('₹1,200.00')).toBeTruthy();

    // Add second service row and pick Bookkeeping
    await fireEvent.click(screen.getByRole('button', { name: '+ Add service' }));
    const secondSelect = screen.getByLabelText('Service 2');
    await fireEvent.click(secondSelect);
    await fireEvent.click(screen.getByRole('option', { name: 'Bookkeeping' }));
    await fireEvent.input(screen.getByLabelText('Service 2 amount in INR'), { target: { value: '800.50' } });
    expect(screen.getByText('₹2,000.50')).toBeTruthy();

    // Enable Mark paid now and verify cash disables reference
    await fireEvent.click(screen.getByLabelText('Mark paid now'));
    const methodSelect = screen.getByLabelText('Payment method') as HTMLSelectElement;
    expect(methodSelect.value).toBe('upi');
    await fireEvent.change(methodSelect, { target: { value: 'cash' } });
    expect((screen.getByLabelText('Reference number') as HTMLInputElement).disabled).toBe(true);

    await fireEvent.click(screen.getByRole('button', { name: 'Save & mark paid' }));
    await waitFor(() => {
      expect(onSave).toHaveBeenCalledWith(
        expect.objectContaining({
          markPaid: true,
          payment: expect.objectContaining({ method: 'cash', reference: '' }),
          obligation: expect.objectContaining({
            clientId: 'c-1',
            amountPaise: 200050,
            items: [
              { catalogServiceId: 'cat-1', serviceName: 'GST Filing', amountPaise: 120000 },
              { catalogServiceId: 'cat-2', serviceName: 'Bookkeeping', amountPaise: 80050 }
            ]
          })
        })
      );
    });
  });

  it('disables submit and guides user to Settings when catalogServices is empty', () => {
    render(AddPaymentModal, {
      lockedClient: clients[0],
      catalogServices: [],
      submitting: false,
      serverError: '',
      onSave: vi.fn(),
      onCancel: vi.fn()
    });

    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText(/Add services in Settings before creating a payment/)).toBeTruthy();
    expect((within(dialog).getByRole('button', { name: 'Add payment' }) as HTMLButtonElement).disabled).toBe(true);
  });
});
