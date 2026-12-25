import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import type { Client, ClientInput, ClientPage, Estimate, ListClientsFilter } from '../lib/api';

const mockListClients = vi.fn<(filter: ListClientsFilter) => Promise<ClientPage>>();
const mockCreateClient = vi.fn<(input: ClientInput) => Promise<Client>>();
const mockUpdateClient = vi.fn<(id: string, input: ClientInput) => Promise<Client>>();
const mockSetClientStatus = vi.fn<(id: string, status: 'active' | 'archived') => Promise<Client>>();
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
});
