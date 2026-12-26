import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/svelte';
import type { Client, ClientInput, ClientPage, Estimate, ListClientsFilter } from '../lib/api';

const mockListClients = vi.fn<(filter: ListClientsFilter) => Promise<ClientPage>>();
const mockCreateClient = vi.fn<(input: ClientInput) => Promise<Client>>();
const mockUpdateClient = vi.fn<(id: string, input: ClientInput) => Promise<Client>>();
const mockSetClientStatus = vi.fn<(id: string, status: 'active' | 'archived') => Promise<Client>>();
const mockBlockClient = vi.fn();
const mockUnblockClient = vi.fn();
const mockExtendClient = vi.fn();
const mockListEstimates = vi.fn();
const mockListObligations = vi.fn();
const mockListCatalogServices = vi.fn();
const mockGetBusinessProfile = vi.fn();
const mockCreateEstimate = vi.fn();
const mockSetEstimateStatus = vi.fn();
const mockRecordPayment = vi.fn();

vi.mock('../lib/api', () => ({
  listClients: (filter: ListClientsFilter) => mockListClients(filter),
  createClient: (input: ClientInput) => mockCreateClient(input),
  updateClient: (id: string, input: ClientInput) => mockUpdateClient(id, input),
  setClientStatus: (id: string, status: 'active' | 'archived') => mockSetClientStatus(id, status),
  blockClient: (id: string, input: unknown) => mockBlockClient(id, input),
  unblockClient: (id: string, input: unknown) => mockUnblockClient(id, input),
  extendClient: (id: string, input: unknown) => mockExtendClient(id, input),
  listEstimates: (...args: unknown[]) => mockListEstimates(...args),
  listObligations: (...args: unknown[]) => mockListObligations(...args),
  listCatalogServices: () => mockListCatalogServices(),
  getBusinessProfile: () => mockGetBusinessProfile(),
  createEstimate: (input: unknown) => mockCreateEstimate(input),
  setEstimateStatus: (id: string, status: string) => mockSetEstimateStatus(id, status),
  recordPayment: (input: unknown) => mockRecordPayment(input)
}));

import Clients from './Clients.svelte';

const sampleClient: Client = {
  id: 'c-1',
  name: 'Acme Studio',
  contactName: 'Ada Lovelace',
  email: 'ada@acme.example',
  phone: '+91 9876543210',
  notes: 'Retainer account',
  status: 'active',
  isBlocked: false,
  blockedAt: '',
  blockReason: '',
  pendingObligationsCount: 0,
  pendingBalancePaise: 0,
  createdAt: '2026-12-20T10:00:00Z',
  updatedAt: '2026-12-21T10:00:00Z'
};

const sampleEstimate: Estimate = {
  id: 'e-1',
  estimateNumber: 'EST-2026-0001-ABCD',
  clientId: 'c-1',
  clientName: 'Acme Studio',
  clientPhone: '+91 9876543210',
  title: 'Annual GST Package',
  billingTerm: '1_year',
  customDays: null,
  status: 'draft',
  totalPaise: 450000,
  dueDate: '2027-01-10',
  notes: '',
  approvedAt: '',
  items: [
    { id: 'ei-1', estimateId: 'e-1', catalogServiceId: 'cat-1', serviceName: 'GST Filing', amountPaise: 450000, sortOrder: 0 }
  ],
  createdAt: '2026-12-25T10:00:00Z',
  updatedAt: '2026-12-25T10:00:00Z'
};

describe('Clients page (v0.2.0)', () => {
  beforeEach(() => {
    mockListClients.mockReset();
    mockCreateClient.mockReset();
    mockUpdateClient.mockReset();
    mockSetClientStatus.mockReset();
    mockBlockClient.mockReset();
    mockUnblockClient.mockReset();
    mockExtendClient.mockReset();
    mockListEstimates.mockReset();
    mockListObligations.mockReset();
    mockListCatalogServices.mockReset();
    mockGetBusinessProfile.mockReset();
    mockCreateEstimate.mockReset();
    mockSetEstimateStatus.mockReset();
    mockRecordPayment.mockReset();

    mockListClients.mockResolvedValue({ items: [], total: 0, limit: 25, offset: 0 });
    mockListEstimates.mockResolvedValue({ items: [], total: 0, limit: 25, offset: 0 });
    mockListObligations.mockResolvedValue({ items: [], total: 0, limit: 25, offset: 0 });
    mockListCatalogServices.mockResolvedValue([]);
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

  it('lists clients, filters by status, searches with debounce, and paginates', async () => {
    mockListClients
      .mockResolvedValueOnce({ items: [sampleClient], total: 30, limit: 25, offset: 0 })
      .mockResolvedValueOnce({ items: [{ ...sampleClient, id: 'c-2', name: 'Page Two Client' }], total: 30, limit: 25, offset: 25 })
      .mockResolvedValueOnce({ items: [{ ...sampleClient, id: 'c-3', name: 'Archived Client', status: 'archived' }], total: 1, limit: 25, offset: 0 })
      .mockResolvedValueOnce({ items: [], total: 0, limit: 25, offset: 0 });

    render(Clients);
    await waitFor(() => {
      expect(screen.getByText('Acme Studio')).toBeTruthy();
    });
    expect(screen.getByText('Showing 1–1 of 30')).toBeTruthy();

    await fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    await waitFor(() => {
      expect(screen.getByText('Page Two Client')).toBeTruthy();
    });

    await fireEvent.click(screen.getByRole('tab', { name: 'Archived' }));
    await waitFor(() => {
      expect(screen.getByText('Archived Client')).toBeTruthy();
    });

    await fireEvent.input(screen.getByLabelText('Search clients'), { target: { value: 'missing' } });
    await waitFor(() => {
      expect(screen.getByText('No matching clients')).toBeTruthy();
    }, { timeout: 1000 });
  });

  it('validates create client form inline and submits valid input', async () => {
    mockCreateClient.mockResolvedValueOnce(sampleClient);
    render(Clients);
    await waitFor(() => {
      expect(screen.getByText('No clients yet')).toBeTruthy();
    });

    await fireEvent.click(screen.getAllByRole('button', { name: 'Add client' })[0]);
    await fireEvent.input(screen.getByLabelText('Email'), { target: { value: 'not-an-email' } });
    await fireEvent.click(screen.getByRole('button', { name: 'Create client' }));
    expect(screen.getByText('Client name is required.')).toBeTruthy();
    expect(screen.getByText('Enter a valid email address.')).toBeTruthy();

    await fireEvent.input(screen.getByLabelText(/Name/), { target: { value: 'Acme Studio' } });
    await fireEvent.input(screen.getByLabelText('Email'), { target: { value: 'ada@acme.example' } });
    await fireEvent.click(screen.getByRole('button', { name: 'Create client' }));

    await waitFor(() => {
      expect(mockCreateClient).toHaveBeenCalledWith({
        name: 'Acme Studio',
        contactName: '',
        email: 'ada@acme.example',
        phone: '',
        notes: ''
      });
    });
  });

  it('opens client detail, shows package estimates, approves, edits, and archives client', async () => {
    mockListClients.mockResolvedValue({ items: [sampleClient], total: 1, limit: 25, offset: 0 });
    mockListEstimates
      .mockResolvedValueOnce({ items: [sampleEstimate], total: 1, limit: 25, offset: 0 })
      .mockResolvedValue({ items: [{ ...sampleEstimate, status: 'approved' }], total: 1, limit: 25, offset: 0 });
    mockSetEstimateStatus.mockResolvedValueOnce({ ...sampleEstimate, status: 'approved' });
    mockUpdateClient.mockResolvedValueOnce({ ...sampleClient, name: 'Acme Studio Intl' });
    mockSetClientStatus
      .mockResolvedValueOnce({ ...sampleClient, status: 'archived' })
      .mockResolvedValueOnce({ ...sampleClient, status: 'active' });

    render(Clients);
    await waitFor(() => {
      expect(screen.getByText('Acme Studio')).toBeTruthy();
    });

    await fireEvent.click(screen.getByRole('button', { name: 'View' }));
    await waitFor(() => {
      expect(screen.getByText('Annual GST Package')).toBeTruthy();
      expect(screen.getByText('1 year')).toBeTruthy();
    });

    await fireEvent.click(screen.getByRole('button', { name: 'Approve' }));
    await waitFor(() => {
      expect(mockSetEstimateStatus).toHaveBeenCalledWith('e-1', 'approved');
    });

    await fireEvent.click(screen.getByRole('button', { name: 'Edit client' }));
    await fireEvent.input(screen.getByLabelText(/Name/), { target: { value: 'Acme Studio Intl' } });
    await fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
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

  it('displays an error banner when loading clients fails', async () => {
    mockListClients.mockRejectedValueOnce(new Error('database locked'));
    render(Clients);
    await waitFor(() => {
      expect(screen.getByRole('alert').textContent).toContain('database locked');
    });
  });

  it('supports Blocked filter tab, manual block, unblock popup (UPI default, no Card, Cash disables ref), and extend', async () => {
    const pendingObligation = {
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
      updatedAt: '2026-12-01T00:00:00Z'
    };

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
      .mockResolvedValueOnce({ items: [clientWithPending], total: 1, limit: 25, offset: 0 })
      .mockResolvedValueOnce({ items: [blockedClient], total: 1, limit: 25, offset: 0 });
    mockListObligations.mockResolvedValue({ items: [pendingObligation], total: 1, limit: 100, offset: 0 });
    mockBlockClient.mockResolvedValueOnce(blockedClient);
    mockUnblockClient
      .mockRejectedValueOnce(new Error('server rejected reference'))
      .mockResolvedValueOnce({ client: { ...clientWithPending, pendingObligationsCount: 0, pendingBalancePaise: 0 }, transaction: null });
    mockExtendClient.mockResolvedValueOnce({ client: clientWithPending, extensions: [] });

    render(Clients);
    await waitFor(() => {
      expect(screen.getByText('Acme Studio')).toBeTruthy();
    });

    // Blocked tab triggers status=blocked query and displays Blocked badge
    await fireEvent.click(screen.getByRole('tab', { name: 'Blocked' }));
    await waitFor(() => {
      expect(mockListClients).toHaveBeenCalledWith(expect.objectContaining({ status: 'blocked' }));
      const listSection = screen.getByRole('region', { name: 'Clients list' });
      expect(within(listSection).getByText('Blocked')).toBeTruthy();
    });

    // Open client detail for blocked client
    await fireEvent.click(screen.getByRole('button', { name: 'View' }));
    await waitFor(() => {
      expect(screen.getByText(/Client is manually blocked/)).toBeTruthy();
      expect(screen.getByText(/Overdue invoice/)).toBeTruthy();
    });

    // Open Unblock popup
    await fireEvent.click(screen.getByRole('button', { name: 'Unblock client' }));
    await waitFor(() => {
      expect(
        screen.getByText('These payments are missing. Please pay via UPI, Cash, Bank transfer, or Other only.')
      ).toBeTruthy();
    });

    const methodSelect = screen.getByLabelText(/Payment method/) as HTMLSelectElement;
    expect(methodSelect.value).toBe('upi');
    const optionValues = Array.from(methodSelect.options).map((o) => o.value);
    expect(optionValues).toEqual(['upi', 'cash', 'bank_transfer', 'other']);
    expect(optionValues).not.toContain('card');

    // Empty reference for UPI shows inline validation
    await fireEvent.click(screen.getByRole('button', { name: 'Mark paid & Unblock' }));
    expect(screen.getByText('Reference number is required for UPI payments.')).toBeTruthy();

    // Switching to Cash clears and disables reference input
    const refInput = screen.getByLabelText(/Reference number/) as HTMLInputElement;
    await fireEvent.input(refInput, { target: { value: 'UTR-123' } });
    await fireEvent.change(methodSelect, { target: { value: 'cash' } });
    expect(refInput.disabled).toBe(true);
    expect(refInput.value).toBe('');
    expect(screen.getByText('Not required for Cash.')).toBeTruthy();

    // First submit returns server error and keeps modal open
    await fireEvent.click(screen.getByRole('button', { name: 'Mark paid & Unblock' }));
    await waitFor(() => {
      expect(screen.getByText('server rejected reference')).toBeTruthy();
    });

    // Second submit succeeds
    await fireEvent.click(screen.getByRole('button', { name: 'Mark paid & Unblock' }));
    await waitFor(() => {
      expect(mockUnblockClient).toHaveBeenCalledWith('c-1', {
        payment: expect.objectContaining({ method: 'cash', reference: '' })
      });
      expect(screen.getByRole('button', { name: 'Block client' })).toBeTruthy();
    });

    // Re-block manually with reason
    await fireEvent.click(screen.getByRole('button', { name: 'Block client' }));
    await fireEvent.input(screen.getByLabelText('Reason (optional)'), { target: { value: 'Overdue invoice' } });
    await fireEvent.click(screen.getByRole('button', { name: 'Confirm block' }));
    await waitFor(() => {
      expect(mockBlockClient).toHaveBeenCalledWith('c-1', { reason: 'Overdue invoice' });
    });

    // Extend & Unblock from header Extend button
    await fireEvent.click(screen.getByRole('button', { name: 'Extend' }));
    await fireEvent.input(screen.getByLabelText('New due date *'), { target: { value: '2027-01-15' } });
    await fireEvent.input(screen.getByLabelText('Reason'), { target: { value: 'Grace week' } });
    await fireEvent.click(screen.getByRole('button', { name: 'Extend & Unblock' }));
    await waitFor(() => {
      expect(mockExtendClient).toHaveBeenCalledWith('c-1', {
        newDueDate: '2027-01-15',
        reason: 'Grace week'
      });
    });
  });

  it('hides Block button when client has zero pending payments or is archived', async () => {
    const archivedWithPending: Client = {
      ...sampleClient,
      id: 'c-arch',
      name: 'Archived Pending Co',
      status: 'archived',
      pendingObligationsCount: 1,
      pendingBalancePaise: 50000
    };
    const pendingOb = {
      id: 'ob-arch',
      clientId: 'c-arch',
      clientName: 'Archived Pending Co',
      clientPhone: '',
      serviceId: null,
      serviceName: '',
      agreementId: null,
      estimateId: null,
      estimateNumber: '',
      title: 'Old Fee',
      amountPaise: 50000,
      paidPaise: 0,
      outstandingPaise: 50000,
      originalDueDate: '2026-12-01',
      dueDate: '2026-12-01',
      overdueDays: 25,
      status: 'pending',
      notes: '',
      extensionCount: 0,
      periodTags: [],
      breakdown: [],
      createdAt: '2026-12-01T00:00:00Z',
      updatedAt: '2026-12-01T00:00:00Z'
    };

    mockListClients.mockResolvedValueOnce({ items: [sampleClient], total: 1, limit: 25, offset: 0 });
    render(Clients);
    await waitFor(() => {
      expect(screen.getByText('Acme Studio')).toBeTruthy();
    });
    await fireEvent.click(screen.getByRole('button', { name: 'View' }));
    await waitFor(() => {
      expect(screen.getByText('No payments yet for Acme Studio.')).toBeTruthy();
    });
    expect(screen.queryByRole('button', { name: 'Block client' })).toBeNull();

    cleanup();
    mockListClients.mockResolvedValueOnce({ items: [archivedWithPending], total: 1, limit: 25, offset: 0 });
    mockListObligations.mockImplementation(async (filter: string) =>
      filter === 'open' || filter === 'all'
        ? { items: [pendingOb], total: 1, limit: 100, offset: 0 }
        : { items: [], total: 0, limit: 100, offset: 0 }
    );
    render(Clients);
    await waitFor(() => {
      expect(screen.getByText('Archived Pending Co')).toBeTruthy();
    });
    await fireEvent.click(screen.getByRole('button', { name: 'View' }));
    await waitFor(() => {
      expect(screen.getByText('Old Fee')).toBeTruthy();
    });
    expect(screen.queryByRole('button', { name: 'Block client' })).toBeNull();
  });

  it('lists partial missing balance, validates Bank transfer/Other/Extend tab, and keeps client blocked on server reject', async () => {
    const partialOb = {
      id: 'ob-p',
      clientId: 'c-1',
      clientName: 'Acme Studio',
      clientPhone: '',
      serviceId: null,
      serviceName: '',
      agreementId: null,
      estimateId: null,
      estimateNumber: '',
      title: 'GST Retainer Partial',
      amountPaise: 100000,
      paidPaise: 35000,
      outstandingPaise: 65000,
      originalDueDate: '2026-12-10',
      dueDate: '2026-12-10',
      overdueDays: 16,
      status: 'partial',
      notes: '',
      extensionCount: 0,
      periodTags: [],
      breakdown: [],
      createdAt: '2026-12-01T00:00:00Z',
      updatedAt: '2026-12-01T00:00:00Z'
    };
    const blockedClient: Client = {
      ...sampleClient,
      isBlocked: true,
      blockedAt: '2026-12-26T00:00:00Z',
      blockReason: 'Partial unpaid',
      pendingObligationsCount: 1,
      pendingBalancePaise: 65000
    };

    mockListClients.mockResolvedValue({ items: [blockedClient], total: 1, limit: 25, offset: 0 });
    mockListObligations.mockResolvedValue({ items: [partialOb], total: 1, limit: 100, offset: 0 });
    mockUnblockClient.mockRejectedValueOnce(new Error('HTTP 409 conflict'));

    render(Clients);
    await waitFor(() => {
      expect(screen.getByText('Acme Studio')).toBeTruthy();
    });
    await fireEvent.click(screen.getByRole('button', { name: 'View' }));
    await waitFor(() => {
      expect(screen.getByText(/Client is manually blocked/)).toBeTruthy();
    });

    await fireEvent.click(screen.getByRole('button', { name: 'Unblock client' }));
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText('GST Retainer Partial')).toBeTruthy();
    expect(within(dialog).getByText('Missing payments (1)')).toBeTruthy();
    expect(within(dialog).getAllByText(/650/).length).toBeGreaterThanOrEqual(2);

    const methodSelect = within(dialog).getByLabelText(/Payment method/) as HTMLSelectElement;
    await fireEvent.change(methodSelect, { target: { value: 'bank_transfer' } });
    await fireEvent.click(within(dialog).getByRole('button', { name: 'Mark paid & Unblock' }));
    expect(within(dialog).getByText('Reference number is required for Bank transfer payments.')).toBeTruthy();

    await fireEvent.change(methodSelect, { target: { value: 'other' } });
    await fireEvent.click(within(dialog).getByRole('button', { name: 'Mark paid & Unblock' }));
    expect(within(dialog).getByText('Reference number is required for Other payments.')).toBeTruthy();

    await fireEvent.input(within(dialog).getByLabelText(/Reference number/), { target: { value: 'CHQ-77' } });
    await fireEvent.click(within(dialog).getByRole('button', { name: 'Mark paid & Unblock' }));
    await waitFor(() => {
      expect(within(dialog).getByText('HTTP 409 conflict')).toBeTruthy();
    });

    // Switch to Extend & Unblock tab inside the modal and test invalid due date guard
    await fireEvent.click(within(dialog).getByRole('tab', { name: 'Extend & Unblock' }));
    await fireEvent.input(within(dialog).getByLabelText('New due date *'), { target: { value: '2026-12-10' } });
    await fireEvent.click(within(dialog).getByRole('button', { name: 'Extend & Unblock' }));
    expect(within(dialog).getByText(/New due date must be later than/)).toBeTruthy();

    // Cancelling keeps client blocked
    await fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(screen.getByText(/Client is manually blocked/)).toBeTruthy();
  });

  it('shows settled state and manually unblocks when blocked client has no remaining open obligations', async () => {
    const blockedSettled: Client = {
      ...sampleClient,
      isBlocked: true,
      blockedAt: '2026-12-26T00:00:00Z',
      blockReason: 'Already paid elsewhere',
      pendingObligationsCount: 0,
      pendingBalancePaise: 0
    };
    mockListClients.mockResolvedValue({ items: [blockedSettled], total: 1, limit: 25, offset: 0 });
    mockListObligations.mockResolvedValue({ items: [], total: 0, limit: 100, offset: 0 });
    mockUnblockClient.mockResolvedValueOnce({
      client: { ...blockedSettled, isBlocked: false, blockedAt: '', blockReason: '' },
      transaction: null
    });

    render(Clients);
    await waitFor(() => {
      expect(screen.getByText('Acme Studio')).toBeTruthy();
    });
    await fireEvent.click(screen.getByRole('button', { name: 'View' }));
    await waitFor(() => {
      expect(screen.getByText(/Client is manually blocked/)).toBeTruthy();
    });

    await fireEvent.click(screen.getByRole('button', { name: 'Unblock client' }));
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText('All pending payments are settled. You can unblock this client now.')).toBeTruthy();
    expect(within(dialog).queryByLabelText(/Payment method/)).toBeNull();
    expect(within(dialog).queryByLabelText(/Reference number/)).toBeNull();

    await fireEvent.click(within(dialog).getByRole('button', { name: 'Unblock client' }));
    await waitFor(() => {
      expect(mockUnblockClient).toHaveBeenCalledWith('c-1', {});
      expect(screen.queryByText(/Client is manually blocked/)).toBeNull();
    });
  });

  it('loads open obligations past >100 paid history, clears error on tab switch, and blocks invisible Unicode refs', async () => {
    const newerOpenOb = {
      id: 'ob-101',
      clientId: 'c-1',
      clientName: 'Acme Studio',
      clientPhone: '',
      serviceId: null,
      serviceName: '',
      agreementId: null,
      estimateId: null,
      estimateNumber: '',
      title: 'Invoice #101 Pending',
      amountPaise: 75000,
      paidPaise: 0,
      outstandingPaise: 75000,
      originalDueDate: '2026-12-20',
      dueDate: '2026-12-20',
      overdueDays: 6,
      status: 'pending',
      notes: '',
      extensionCount: 0,
      periodTags: [],
      breakdown: [],
      createdAt: '2026-12-20T00:00:00Z',
      updatedAt: '2026-12-20T00:00:00Z'
    };
    const blockedClient: Client = {
      ...sampleClient,
      isBlocked: true,
      blockedAt: '2026-12-26T00:00:00Z',
      blockReason: 'Old history + new pending',
      pendingObligationsCount: 1,
      pendingBalancePaise: 75000
    };

    mockListClients.mockResolvedValue({ items: [blockedClient], total: 1, limit: 25, offset: 0 });
    mockListObligations.mockImplementation(async (filter: string) =>
      filter === 'open'
        ? { items: [newerOpenOb], total: 1, limit: 100, offset: 0 }
        : { items: [], total: 105, limit: 100, offset: 0 }
    );
    mockUnblockClient.mockRejectedValueOnce(new Error('stale server error'));

    render(Clients);
    await waitFor(() => {
      expect(screen.getByText('Acme Studio')).toBeTruthy();
    });
    await fireEvent.click(screen.getByRole('button', { name: 'View' }));
    await waitFor(() => {
      expect(screen.getByText(/Client is manually blocked/)).toBeTruthy();
    });

    await fireEvent.click(screen.getByRole('button', { name: 'Unblock client' }));
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText('Invoice #101 Pending')).toBeTruthy();
    expect(within(dialog).getByText('Missing payments (1)')).toBeTruthy();
    expect(within(dialog).queryByText('All pending payments are settled.')).toBeNull();

    // Invisible Unicode reference is rejected client-side
    const refInput = within(dialog).getByLabelText(/Reference number/) as HTMLInputElement;
    await fireEvent.input(refInput, { target: { value: '\u200B' } });
    await fireEvent.click(within(dialog).getByRole('button', { name: 'Mark paid & Unblock' }));
    expect(within(dialog).getByText(/unsupported control or invisible characters/)).toBeTruthy();
    expect(mockUnblockClient).not.toHaveBeenCalled();

    // Server error clears when switching tabs
    await fireEvent.input(refInput, { target: { value: 'UTR-VALID-101' } });
    await fireEvent.click(within(dialog).getByRole('button', { name: 'Mark paid & Unblock' }));
    await waitFor(() => {
      expect(within(dialog).getByText('stale server error')).toBeTruthy();
    });
    await fireEvent.click(within(dialog).getByRole('tab', { name: 'Extend & Unblock' }));
    expect(within(dialog).queryByText('stale server error')).toBeNull();
  });

  it('disables unblock payment submit when open list is incomplete vs expectedOpenCount', async () => {
    const blockedClient: Client = {
      ...sampleClient,
      isBlocked: true,
      blockedAt: '2026-12-26T00:00:00Z',
      blockReason: 'Many open',
      pendingObligationsCount: 120,
      pendingBalancePaise: 500000
    };
    mockListClients.mockResolvedValue({ items: [blockedClient], total: 1, limit: 25, offset: 0 });
    mockListObligations.mockImplementation(async (filter: string) =>
      filter === 'open'
        ? { items: [], total: 120, limit: 100, offset: 0 }
        : { items: [], total: 120, limit: 100, offset: 0 }
    );

    render(Clients);
    await waitFor(() => {
      expect(screen.getByText('Acme Studio')).toBeTruthy();
    });
    await fireEvent.click(screen.getByRole('button', { name: 'View' }));
    await waitFor(() => {
      expect(screen.getByText(/Client is manually blocked/)).toBeTruthy();
    });

    await fireEvent.click(screen.getByRole('button', { name: 'Unblock client' }));
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText(/Showing 0 of 120 pending payments/)).toBeTruthy();
    const submitBtn = within(dialog).getByRole('button', { name: 'Unblock client' }) as HTMLButtonElement;
    expect(submitBtn.disabled).toBe(true);
  });
});
