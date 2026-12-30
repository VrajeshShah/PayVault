import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/svelte';
import type { CatalogService, Client, ClientInput, ClientPage, ListClientsFilter, Obligation } from '../lib/api';

const mockListClients = vi.fn<(filter: ListClientsFilter) => Promise<ClientPage>>();
const mockListCatalogServices = vi.fn<(status?: string) => Promise<CatalogService[]>>();
const mockCreateClient = vi.fn<(input: ClientInput) => Promise<Client>>();
const mockUpdateClient = vi.fn<(id: string, input: ClientInput) => Promise<Client>>();
const mockSetClientStatus = vi.fn<(id: string, status: 'active' | 'archived') => Promise<Client>>();
const mockBlockClient = vi.fn();
const mockUnblockClient = vi.fn();
const mockExtendClient = vi.fn();
const mockExtendObligation = vi.fn();
const mockCreateObligation = vi.fn();
const mockListObligations = vi.fn();
const mockGetBusinessProfile = vi.fn();
const mockRecordPayment = vi.fn();

vi.mock('../lib/api', () => ({
  listClients: (filter: ListClientsFilter) => mockListClients(filter),
  listCatalogServices: (status?: string) => mockListCatalogServices(status),
  createClient: (input: ClientInput) => mockCreateClient(input),
  updateClient: (id: string, input: ClientInput) => mockUpdateClient(id, input),
  setClientStatus: (id: string, status: 'active' | 'archived') => mockSetClientStatus(id, status),
  blockClient: (id: string, input: unknown) => mockBlockClient(id, input),
  unblockClient: (id: string, input: unknown) => mockUnblockClient(id, input),
  extendClient: (id: string, input: unknown) => mockExtendClient(id, input),
  extendObligation: (...args: unknown[]) => mockExtendObligation(...args),
  createObligation: (input: unknown) => mockCreateObligation(input),
  listObligations: (...args: unknown[]) => mockListObligations(...args),
  getBusinessProfile: () => mockGetBusinessProfile(),
  recordPayment: (input: unknown) => mockRecordPayment(input)
}));

import Clients from './Clients.svelte';

const sampleClient: Client = {
  id: 'c-1',
  name: 'Acme Studio',
  phone: '+91 9876543210',
  status: 'active',
  isBlocked: false,
  blockedAt: '',
  blockReason: '',
  pendingObligationsCount: 0,
  pendingBalancePaise: 0,
  createdAt: '2026-12-20T10:00:00Z',
  updatedAt: '2026-12-21T10:00:00Z'
};

const sampleCatalog: CatalogService[] = [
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
    name: 'ITR Filing',
    defaultAmountPaise: 0,
    status: 'active',
    createdAt: '2026-12-01T00:00:00Z',
    updatedAt: '2026-12-01T00:00:00Z'
  }
];

function makeObligation(overrides: Partial<Obligation> = {}): Obligation {
  return {
    id: 'ob-1',
    clientId: 'c-1',
    clientName: 'Acme Studio',
    clientPhone: '+91 9876543210',
    serviceId: null,
    serviceName: '',
    agreementId: null,
    estimateId: null,
    estimateNumber: '',
    title: 'December Retainer',
    amountPaise: 50000,
    paidPaise: 0,
    outstandingPaise: 50000,
    originalDueDate: '2026-12-10',
    dueDate: '2026-12-10',
    overdueDays: 16,
    status: 'pending',
    notes: '',
    extensionCount: 0,
    periodTags: [],
    breakdown: [],
    createdAt: '2026-12-01T00:00:00Z',
    updatedAt: '2026-12-01T00:00:00Z',
    ...overrides
  };
}

describe('Clients page (v0.4.0)', () => {
  beforeEach(() => {
    mockListClients.mockReset();
    mockListCatalogServices.mockReset();
    mockCreateClient.mockReset();
    mockUpdateClient.mockReset();
    mockSetClientStatus.mockReset();
    mockBlockClient.mockReset();
    mockUnblockClient.mockReset();
    mockExtendClient.mockReset();
    mockExtendObligation.mockReset();
    mockCreateObligation.mockReset();
    mockListObligations.mockReset();
    mockGetBusinessProfile.mockReset();
    mockRecordPayment.mockReset();

    mockListClients.mockResolvedValue({ items: [], total: 0, limit: 25, offset: 0 });
    mockListCatalogServices.mockResolvedValue(sampleCatalog);
    mockListObligations.mockResolvedValue({ items: [], total: 0, limit: 25, offset: 0 });
    mockGetBusinessProfile.mockResolvedValue({ businessName: '', payeeName: '', upiId: '', qrImageDataUrl: '' });
  });

  afterEach(() => {
    cleanup();
  });

  it('shows honest empty state when no clients exist', async () => {
    render(Clients);
    await waitFor(() => {
      expect(screen.getByText('No clients yet')).toBeTruthy();
    });
  });

  it('renders desktop table and mobile stacked card layout with clickable name and zero View button', async () => {
    const clientWithPending: Client = {
      ...sampleClient,
      pendingObligationsCount: 2,
      pendingBalancePaise: 120000
    };
    mockListClients.mockResolvedValue({ items: [clientWithPending], total: 1, limit: 25, offset: 0 });

    render(Clients);
    await waitFor(() => {
      expect(screen.getAllByRole('button', { name: 'Acme Studio' }).length).toBe(2);
    });

    const listSection = screen.getByRole('region', { name: 'Clients list' });
    expect(within(listSection).queryByRole('button', { name: 'View' })).toBeNull();
    expect(listSection.querySelector('.md\\:hidden')).toBeTruthy();
    expect(listSection.querySelector('.hidden.md\\:block')).toBeTruthy();
    expect(listSection.querySelector('.overflow-x-auto')).toBeNull();
    // On-demand fetching only: initial Clients list load must not fetch obligations per row.
    expect(mockListObligations).not.toHaveBeenCalled();

    // Inline actions appear in exact order: Mark paid -> Remind -> Add payment -> Block
    const desktopButtons = Array.from(
      listSection.querySelectorAll('.hidden.md\\:block tbody button')
    )
      .map((el) => el.textContent?.trim())
      .filter((t) => t !== 'Acme Studio');
    expect(desktopButtons).toEqual(['Mark paid', 'Remind', 'Add payment', 'Block']);

    const mobileGrid = listSection.querySelector('.md\\:hidden .grid.grid-cols-2');
    expect(mobileGrid).toBeTruthy();
    const mobileButtons = Array.from(mobileGrid?.querySelectorAll('button') ?? []).map((el) =>
      el.textContent?.trim()
    );
    expect(mobileButtons).toEqual(['Mark paid', 'Remind', 'Add payment', 'Block']);
    expect(within(listSection).queryByRole('button', { name: 'Extend' })).toBeNull();
  });

  it('lists clients, filters by status, searches with debounce, and paginates', async () => {
    mockListClients
      .mockResolvedValueOnce({ items: [sampleClient], total: 30, limit: 25, offset: 0 })
      .mockResolvedValueOnce({ items: [{ ...sampleClient, id: 'c-2', name: 'Page Two Client' }], total: 30, limit: 25, offset: 25 })
      .mockResolvedValueOnce({ items: [{ ...sampleClient, id: 'c-3', name: 'Archived Client', status: 'archived' }], total: 1, limit: 25, offset: 0 })
      .mockResolvedValueOnce({ items: [], total: 0, limit: 25, offset: 0 });

    render(Clients);
    await waitFor(() => {
      expect(screen.getAllByText('Acme Studio').length).toBeGreaterThanOrEqual(1);
    });
    expect(screen.getByText('Showing 1–1 of 30')).toBeTruthy();

    await fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    await waitFor(() => {
      expect(screen.getAllByText('Page Two Client').length).toBeGreaterThanOrEqual(1);
    });

    await fireEvent.click(screen.getByRole('tab', { name: 'Archived' }));
    await waitFor(() => {
      expect(screen.getAllByText('Archived Client').length).toBeGreaterThanOrEqual(1);
    });

    await fireEvent.input(screen.getByLabelText('Search clients'), { target: { value: 'missing' } });
    await waitFor(() => {
      expect(screen.getByText('No matching clients')).toBeTruthy();
    }, { timeout: 1000 });
  });

  it('renders only Client name and Mobile number in Add client form and validates both required', async () => {
    mockCreateClient.mockResolvedValueOnce(sampleClient);
    render(Clients);
    await waitFor(() => {
      expect(screen.getByText('No clients yet')).toBeTruthy();
    });

    await fireEvent.click(screen.getAllByRole('button', { name: 'Add client' })[0]);
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).queryByLabelText(/Contact name/i)).toBeNull();
    expect(within(dialog).queryByLabelText(/Email/i)).toBeNull();
    expect(within(dialog).queryByLabelText(/Notes/i)).toBeNull();

    await fireEvent.click(within(dialog).getByRole('button', { name: 'Create client' }));
    expect(within(dialog).getByText('Client name is required.')).toBeTruthy();
    expect(within(dialog).getByText('Mobile number is required.')).toBeTruthy();

    await fireEvent.input(within(dialog).getByLabelText(/Client name/), { target: { value: 'Acme Studio' } });
    await fireEvent.input(within(dialog).getByLabelText(/Mobile number/), { target: { value: '+91 9876543210' } });
    await fireEvent.click(within(dialog).getByRole('button', { name: 'Create client' }));

    await waitFor(() => {
      expect(mockCreateClient).toHaveBeenCalledWith({
        name: 'Acme Studio',
        phone: '+91 9876543210'
      });
    });
  });

  it('opens ClientDetail by clicking client name with NO Estimates section and NO New estimate button', async () => {
    mockListClients.mockResolvedValue({ items: [sampleClient], total: 1, limit: 25, offset: 0 });
    mockUpdateClient.mockResolvedValueOnce({ ...sampleClient, name: 'Acme Studio Intl', phone: '+91 9000012345' });
    mockSetClientStatus
      .mockResolvedValueOnce({ ...sampleClient, status: 'archived' })
      .mockResolvedValueOnce({ ...sampleClient, status: 'active' });

    render(Clients);
    await waitFor(() => {
      expect(screen.getAllByRole('button', { name: 'Acme Studio' }).length).toBeGreaterThanOrEqual(1);
    });

    await fireEvent.click(screen.getAllByRole('button', { name: 'Acme Studio' })[0]);
    await waitFor(() => {
      expect(screen.getByText('Payments')).toBeTruthy();
    });

    expect(screen.queryByRole('heading', { name: 'Estimates' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'New estimate' })).toBeNull();

    await fireEvent.click(screen.getByRole('button', { name: 'Edit client' }));
    const editDialog = screen.getByRole('dialog');
    await fireEvent.input(within(editDialog).getByLabelText(/Client name/), { target: { value: 'Acme Studio Intl' } });
    await fireEvent.input(within(editDialog).getByLabelText(/Mobile number/), { target: { value: '+91 9000012345' } });
    await fireEvent.click(within(editDialog).getByRole('button', { name: 'Save changes' }));
    await waitFor(() => {
      expect(screen.getByText('Acme Studio Intl')).toBeTruthy();
    });

    await fireEvent.click(screen.getByRole('button', { name: 'Archive client' }));
    await fireEvent.click(screen.getByRole('button', { name: 'Confirm archive' }));
    await waitFor(() => {
      expect(mockSetClientStatus).toHaveBeenCalledWith('c-1', 'archived');
    });

    await fireEvent.click(screen.getByRole('button', { name: 'Reactivate client' }));
    await waitFor(() => {
      expect(mockSetClientStatus).toHaveBeenCalledWith('c-1', 'active');
    });
  });

  it('opens AddPaymentModal with locked client chip, defaults to 1 Year, requires service rows, and supports Mark paid now', async () => {
    const createdOb = makeObligation({ id: 'ob-new', title: 'Quarterly Package — Feb 2027, Mar 2027, Apr 2027', amountPaise: 1500000, periodTags: ['Feb 2027', 'Mar 2027', 'Apr 2027'] });
    mockListClients.mockResolvedValue({ items: [sampleClient], total: 1, limit: 25, offset: 0 });
    mockCreateObligation.mockResolvedValueOnce(createdOb);
    mockRecordPayment.mockResolvedValueOnce({ id: 'tx-1' });

    render(Clients);
    await waitFor(() => {
      expect(screen.getAllByRole('button', { name: 'Add payment' }).length).toBeGreaterThanOrEqual(1);
    });

    await fireEvent.click(screen.getAllByRole('button', { name: 'Add payment' })[0]);
    const dialog = await screen.findByRole('dialog');

    // Locked client chip shown
    expect(within(dialog).getByText('Acme Studio · +91 9876543210')).toBeTruthy();

    // Defaults to 1 Year (year selector only)
    const oneYearBtn = within(dialog).getByRole('button', { name: '1 Year' });
    expect(oneYearBtn.getAttribute('aria-pressed')).toBe('true');
    expect(within(dialog).getByLabelText(/Year/)).toBeTruthy();
    expect(within(dialog).queryByLabelText(/Quarter/)).toBeNull();
    expect(within(dialog).queryByLabelText(/Half/)).toBeNull();
    expect(within(dialog).queryByLabelText(/Month/)).toBeNull();

    // Switch to 6 Months -> auto-selects 6 consecutive months
    await fireEvent.click(within(dialog).getByRole('button', { name: '6 Months' }));
    expect(within(dialog).getByText('6 selected')).toBeTruthy();

    // Switch to 1 Month -> single month dropdown
    await fireEvent.click(within(dialog).getByRole('button', { name: '1 Month' }));
    expect(within(dialog).getByLabelText(/Month/)).toBeTruthy();

    // Switch to Quarter -> clicking Nov 2026 auto-selects Nov 2026, Dec 2026, Jan 2027 (circular wrap!)
    await fireEvent.click(within(dialog).getByRole('button', { name: 'Quarter' }));
    await fireEvent.change(within(dialog).getByLabelText(/Year/), { target: { value: '2026' } });
    await fireEvent.click(within(dialog).getByRole('button', { name: 'Nov' }));
    expect(within(dialog).getByText('3 selected')).toBeTruthy();
    expect(within(dialog).getByText('Nov 2026')).toBeTruthy();
    expect(within(dialog).getByText('Dec 2026')).toBeTruthy();
    expect(within(dialog).getByText('Jan 2027')).toBeTruthy();

    await fireEvent.input(within(dialog).getByLabelText('Service 1 amount in INR'), { target: { value: '15000' } });

    // Enable Mark paid now
    await fireEvent.click(within(dialog).getByLabelText('Mark paid now'));
    const methodSelect = within(dialog).getByLabelText('Payment method') as HTMLSelectElement;
    expect(methodSelect.value).toBe('upi');
    await fireEvent.input(within(dialog).getByLabelText('Reference number'), { target: { value: 'UTR-2027-Q1' } });

    await fireEvent.click(within(dialog).getByRole('button', { name: 'Save & mark paid' }));
    await waitFor(() => {
      expect(mockCreateObligation).toHaveBeenCalledWith(
        expect.objectContaining({
          clientId: 'c-1',
          title: 'Quarterly Package — Nov 2026, Dec 2026, Jan 2027',
          amountPaise: 1500000,
          periodTags: ['Nov 2026', 'Dec 2026', 'Jan 2027'],
          items: [{ catalogServiceId: 'cat-1', serviceName: 'GST Filing', amountPaise: 1500000 }]
        })
      );
      expect(mockRecordPayment).toHaveBeenCalledWith(
        expect.objectContaining({
          clientId: 'c-1',
          amountPaise: 1500000,
          method: 'upi',
          reference: 'UTR-2027-Q1',
          allocations: [{ obligationId: 'ob-new', amountPaise: 1500000 }]
        })
      );
    });
  });

  it('displays red Blocked badge, red System Notice Unblock popup with NO Extend option, and separate Extend modal', async () => {
    const pendingObligation = makeObligation();
    const clientWithPending: Client = {
      ...sampleClient,
      pendingObligationsCount: 1,
      pendingBalancePaise: 50000
    };
    const blockedClient: Client = {
      ...clientWithPending,
      isBlocked: true,
      blockedAt: '2026-12-26T00:00:00Z',
      blockReason: 'Overdue invoice'
    };

    mockListClients
      .mockResolvedValueOnce({ items: [blockedClient], total: 1, limit: 25, offset: 0 })
      .mockResolvedValue({ items: [blockedClient], total: 1, limit: 25, offset: 0 });
    mockListObligations.mockResolvedValue({ items: [pendingObligation], total: 1, limit: 100, offset: 0 });
    mockUnblockClient
      .mockRejectedValueOnce(new Error('server rejected reference'))
      .mockResolvedValueOnce({ client: { ...clientWithPending, pendingObligationsCount: 0, pendingBalancePaise: 0 }, transaction: null });
    mockExtendClient.mockResolvedValueOnce({ client: clientWithPending, extensions: [] });

    render(Clients);
    await waitFor(() => {
      const listSection = screen.getByRole('region', { name: 'Clients list' });
      const badges = within(listSection).getAllByText('Blocked');
      expect(badges.length).toBeGreaterThanOrEqual(1);
      expect(badges[0].className).toContain('text-error');
      // Only Blocked badge renders (no contradictory Active badge alongside Blocked)
      expect(within(listSection).queryByText('Active')).toBeNull();
      const unblockButtons = within(listSection).getAllByRole('button', { name: 'Unblock' });
      expect(unblockButtons[0].className).toContain('btn-error');
    });

    // Click inline Unblock button directly on Clients list
    await fireEvent.click(screen.getAllByRole('button', { name: 'Unblock' })[0]);
    const dialog = await screen.findByRole('dialog');
    const heading = within(dialog).getByText('System Notice — Access Suspended');
    expect(heading.className).toContain('text-error');
    expect(heading.parentElement?.className).toContain('bg-error/10');
    expect(heading.parentElement?.className).toContain('border-error/40');
    expect(within(dialog).getByText('Access suspended — pending payment. Clear total due via UPI, Cash, Bank transfer, or Other.')).toBeTruthy();
    expect(within(dialog).queryByText(/transaction reference required/)).toBeNull();
    expect(within(dialog).getByText(/Total Due/)).toBeTruthy();
    expect(within(dialog).getAllByText(/500\.00/).length).toBeGreaterThanOrEqual(2);
    expect(within(dialog).getByText('December Retainer')).toBeTruthy();
    // MUST NOT have ANY Extend button/tab inside the Unblock popup!
    expect(within(dialog).queryByRole('tab', { name: /Extend/i })).toBeNull();
    expect(within(dialog).queryByRole('button', { name: /Extend/i })).toBeNull();
    expect(within(dialog).queryByText(/manually/i)).toBeNull();

    const methodSelect = within(dialog).getByLabelText(/Payment method/) as HTMLSelectElement;
    expect(methodSelect.value).toBe('upi');
    const optionValues = Array.from(methodSelect.options).map((o) => o.value);
    expect(optionValues).toEqual(['upi', 'cash', 'bank_transfer', 'other']);
    expect(optionValues).not.toContain('card');

    // Empty reference for UPI shows inline validation
    await fireEvent.click(within(dialog).getByRole('button', { name: 'Mark paid & Unblock' }));
    expect(within(dialog).getByText('Reference number is required for UPI payments.')).toBeTruthy();

    // Invisible Unicode reference is rejected client-side
    const refInput = within(dialog).getByLabelText(/Reference number/) as HTMLInputElement;
    await fireEvent.input(refInput, { target: { value: '\u200B' } });
    await fireEvent.click(within(dialog).getByRole('button', { name: 'Mark paid & Unblock' }));
    expect(within(dialog).getByText(/unsupported control or invisible characters/)).toBeTruthy();

    // Switching to Cash clears and disables reference input
    await fireEvent.input(refInput, { target: { value: 'UTR-123' } });
    await fireEvent.change(methodSelect, { target: { value: 'cash' } });
    expect(refInput.disabled).toBe(true);
    expect(refInput.value).toBe('');
    expect(within(dialog).getByText('Not required for Cash.')).toBeTruthy();

    // First submit returns server error and keeps modal open
    await fireEvent.click(within(dialog).getByRole('button', { name: 'Mark paid & Unblock' }));
    await waitFor(() => {
      expect(within(dialog).getByText('server rejected reference')).toBeTruthy();
    });

    // Second submit succeeds
    await fireEvent.click(within(dialog).getByRole('button', { name: 'Mark paid & Unblock' }));
    await waitFor(() => {
      expect(mockUnblockClient).toHaveBeenCalledWith('c-1', {
        payment: expect.objectContaining({ method: 'cash', reference: '' })
      });
    });

    // Extend lives inside ClientDetail (not on Clients list row)
    await fireEvent.click(screen.getAllByRole('button', { name: 'Acme Studio' })[0]);
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Extend' })).toBeTruthy();
    });
    await fireEvent.click(screen.getByRole('button', { name: 'Extend' }));
    const extDialog = await screen.findByRole('dialog');
    expect(within(extDialog).getByText(/Extend due date — Acme Studio/)).toBeTruthy();
    await fireEvent.input(within(extDialog).getByLabelText('New due date *'), { target: { value: '2026-12-10' } });
    await fireEvent.click(within(extDialog).getByRole('button', { name: 'Extend & Unblock' }));
    expect(within(extDialog).getByText(/New due date must be later than/)).toBeTruthy();

    await fireEvent.input(within(extDialog).getByLabelText('New due date *'), { target: { value: '2027-01-15' } });
    await fireEvent.input(within(extDialog).getByLabelText('Reason'), { target: { value: 'Grace week' } });
    await fireEvent.click(within(extDialog).getByRole('button', { name: 'Extend & Unblock' }));
    await waitFor(() => {
      expect(mockExtendClient).toHaveBeenCalledWith('c-1', {
        newDueDate: '2027-01-15',
        reason: 'Grace week'
      });
    });
  });

  it('supports inline Remind and inline Mark paid (with picker for multiple pending payments)', async () => {
    const ob1 = makeObligation({ id: 'ob-1', title: 'December Retainer', outstandingPaise: 50000 });
    const ob2 = makeObligation({ id: 'ob-2', title: 'January Retainer', outstandingPaise: 75000 });
    const clientWithPending: Client = {
      ...sampleClient,
      pendingObligationsCount: 2,
      pendingBalancePaise: 125000
    };
    mockListClients.mockResolvedValue({ items: [clientWithPending], total: 1, limit: 25, offset: 0 });
    mockListObligations.mockResolvedValue({ items: [ob1, ob2], total: 2, limit: 100, offset: 0 });
    mockRecordPayment.mockResolvedValueOnce({ id: 'tx-paid' });

    render(Clients);
    await waitFor(() => {
      expect(screen.getAllByRole('button', { name: 'Remind' }).length).toBeGreaterThanOrEqual(1);
    });

    await fireEvent.click(screen.getAllByRole('button', { name: 'Remind' })[0]);
    const remindDialog = await screen.findByRole('dialog');
    expect(within(remindDialog).getByText('Payment reminder')).toBeTruthy();
    await fireEvent.click(within(remindDialog).getByRole('button', { name: 'Close' }));

    await fireEvent.click(screen.getAllByRole('button', { name: 'Mark paid' })[0]);
    const pickerDialog = await screen.findByRole('dialog');
    expect(within(pickerDialog).getByText('Select payment — Acme Studio')).toBeTruthy();
    await fireEvent.click(within(pickerDialog).getAllByRole('button', { name: 'Pay' })[1]);

    const recordDialog = await screen.findByRole('dialog');
    expect(within(recordDialog).getByText('Record payment')).toBeTruthy();
    await fireEvent.click(within(recordDialog).getByRole('button', { name: 'Mark paid' }));
    await waitFor(() => {
      expect(mockRecordPayment).toHaveBeenCalledWith(
        expect.objectContaining({
          clientId: 'c-1',
          amountPaise: 75000,
          allocations: [{ obligationId: 'ob-2', amountPaise: 75000 }]
        })
      );
    });
  });

  it('displays red System Notice banner and red Unblock button on ClientDetail, and disables incomplete unblock batch', async () => {
    const blockedClient: Client = {
      ...sampleClient,
      isBlocked: true,
      blockedAt: '2026-12-26T00:00:00Z',
      blockReason: 'Many open',
      pendingObligationsCount: 120,
      pendingBalancePaise: 500000
    };
    mockListClients.mockResolvedValue({ items: [blockedClient], total: 1, limit: 25, offset: 0 });
    mockListObligations.mockResolvedValue({ items: [], total: 120, limit: 100, offset: 0 });

    render(Clients);
    await waitFor(() => {
      expect(screen.getAllByRole('button', { name: 'Acme Studio' }).length).toBeGreaterThanOrEqual(1);
    });
    await fireEvent.click(screen.getAllByRole('button', { name: 'Acme Studio' })[0]);
    await waitFor(() => {
      const bannerText = screen.getByText(/System Notice: Access is suspended due to pending payment/);
      expect(bannerText.closest('[role="status"]')?.className).toContain('border-error/40');
      expect(bannerText.closest('[role="status"]')?.className).toContain('bg-error/10');
      expect(bannerText.closest('[role="status"]')?.className).toContain('text-error');
    });

    const unblockBtn = screen.getByRole('button', { name: 'Unblock client' });
    expect(unblockBtn.className).toContain('btn-error');

    await fireEvent.click(unblockBtn);
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText(/Showing 0 of 120 pending payments/)).toBeTruthy();
    const submitBtn = within(dialog).getByRole('button', { name: 'Unblock client' }) as HTMLButtonElement;
    expect(submitBtn.disabled).toBe(true);
  });

  it('supports AddPaymentModal unpaid creation, period tag generation, and partial error when mark-paid fails', async () => {
    const createdOb = makeObligation({ id: 'ob-unpaid', title: 'Half-Yearly Package — H2 2027', amountPaise: 900000 });
    mockListClients.mockResolvedValue({ items: [sampleClient], total: 1, limit: 25, offset: 0 });
    mockCreateObligation
      .mockResolvedValueOnce(createdOb)
      .mockResolvedValueOnce(makeObligation({ id: 'ob-partial-err', amountPaise: 400000 }));
    mockRecordPayment.mockRejectedValueOnce(new Error('UPI gateway timeout'));

    render(Clients);
    await waitFor(() => {
      expect(screen.getAllByRole('button', { name: 'Add payment' }).length).toBeGreaterThanOrEqual(1);
    });

    // 1. Create unpaid 6-Month payment (no recordPayment call)
    await fireEvent.click(screen.getAllByRole('button', { name: 'Add payment' })[0]);
    const dialog1 = await screen.findByRole('dialog');
    await fireEvent.click(within(dialog1).getByRole('button', { name: 'Add payment' }));
    expect(within(dialog1).getByText('Enter a valid positive INR amount for "GST Filing".')).toBeTruthy();
    expect(mockCreateObligation).not.toHaveBeenCalled();

    await fireEvent.click(within(dialog1).getByRole('button', { name: '6 Months' }));
    await fireEvent.change(within(dialog1).getByLabelText(/Year/), { target: { value: '2027' } });
    await fireEvent.click(within(dialog1).getByRole('button', { name: 'Jul' }));
    await fireEvent.input(within(dialog1).getByLabelText('Service 1 amount in INR'), { target: { value: '9000' } });
    await fireEvent.click(within(dialog1).getByRole('button', { name: 'Add payment' }));

    await waitFor(() => {
      expect(mockCreateObligation).toHaveBeenCalledWith(
        expect.objectContaining({
          clientId: 'c-1',
          title: '6-Month Package — Jul 2027, Aug 2027, Sep 2027, Oct 2027, Nov 2027, Dec 2027',
          amountPaise: 900000,
          periodTags: ['Jul 2027', 'Aug 2027', 'Sep 2027', 'Oct 2027', 'Nov 2027', 'Dec 2027'],
          items: [{ catalogServiceId: 'cat-1', serviceName: 'GST Filing', amountPaise: 900000 }]
        })
      );
    });
    expect(mockRecordPayment).not.toHaveBeenCalled();

    // 2. Create 1-Month payment with Mark paid now where createObligation succeeds and recordPayment fails
    await fireEvent.click(screen.getAllByRole('button', { name: 'Add payment' })[0]);
    const dialog2 = await screen.findByRole('dialog');
    await fireEvent.click(within(dialog2).getByRole('button', { name: '1 Month' }));
    await fireEvent.change(within(dialog2).getByLabelText(/Year/), { target: { value: '2027' } });
    await fireEvent.change(within(dialog2).getByLabelText(/Month/), { target: { value: '2' } });
    expect(within(dialog2).getByText('Mar 2027')).toBeTruthy();
    await fireEvent.input(within(dialog2).getByLabelText('Service 1 amount in INR'), { target: { value: '4000' } });
    await fireEvent.click(within(dialog2).getByLabelText('Mark paid now'));
    await fireEvent.click(within(dialog2).getByRole('button', { name: 'Save & mark paid' }));

    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
      expect(screen.getByRole('alert').textContent).toContain(
        'Payment created for Acme Studio, but marking it paid failed: UPI gateway timeout'
      );
    });
    expect(mockCreateObligation).toHaveBeenLastCalledWith(
      expect.objectContaining({
        title: 'Monthly Package — Mar 2027',
        amountPaise: 400000,
        periodTags: ['Mar 2027'],
        items: [{ catalogServiceId: 'cat-1', serviceName: 'GST Filing', amountPaise: 400000 }]
      })
    );
  });

  it('opens inline Block confirmation dialog on Clients row and calls blockClient', async () => {
    const clientWithPending: Client = {
      ...sampleClient,
      pendingObligationsCount: 1,
      pendingBalancePaise: 50000
    };
    mockListClients.mockResolvedValue({ items: [clientWithPending], total: 1, limit: 25, offset: 0 });
    mockBlockClient.mockResolvedValueOnce({ ...clientWithPending, isBlocked: true, blockReason: 'Overdue' });

    render(Clients);
    await waitFor(() => {
      expect(screen.getAllByRole('button', { name: 'Block' }).length).toBeGreaterThanOrEqual(1);
    });

    await fireEvent.click(screen.getAllByRole('button', { name: 'Block' })[0]);
    const dialog = screen.getByRole('dialog');
    await fireEvent.input(within(dialog).getByLabelText('Reason (optional)'), { target: { value: '  Overdue  ' } });
    await fireEvent.click(within(dialog).getByRole('button', { name: 'Confirm block' }));

    await waitFor(() => {
      expect(mockBlockClient).toHaveBeenCalledWith('c-1', { reason: 'Overdue' });
    });
  });

  it('displays an error banner when loading clients fails', async () => {
    mockListClients.mockRejectedValueOnce(new Error('database locked'));
    render(Clients);
    await waitFor(() => {
      expect(screen.getByRole('alert').textContent).toContain('database locked');
    });
  });
});
