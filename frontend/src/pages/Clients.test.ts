import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import type { Client, ClientInput, ClientPage, ListClientsFilter, ListServicesFilter, Service, ServiceInput, ServicePage } from '../lib/api';

const mockListClients = vi.fn<(filter: ListClientsFilter) => Promise<ClientPage>>();
const mockCreateClient = vi.fn<(input: ClientInput) => Promise<Client>>();
const mockUpdateClient = vi.fn<(id: string, input: ClientInput) => Promise<Client>>();
const mockSetClientStatus = vi.fn<(id: string, status: 'active' | 'archived') => Promise<Client>>();
const mockListServices = vi.fn<(filter: ListServicesFilter) => Promise<ServicePage>>();
const mockCreateService = vi.fn<(input: ServiceInput) => Promise<Service>>();
const mockUpdateService = vi.fn<(id: string, input: ServiceInput) => Promise<Service>>();
const mockSetServiceStatus = vi.fn<(id: string, status: 'active' | 'restricted' | 'inactive', reason: string) => Promise<Service>>();

vi.mock('../lib/api', () => ({
  listClients: (filter: ListClientsFilter) => mockListClients(filter),
  createClient: (input: ClientInput) => mockCreateClient(input),
  updateClient: (id: string, input: ClientInput) => mockUpdateClient(id, input),
  setClientStatus: (id: string, status: 'active' | 'archived') => mockSetClientStatus(id, status),
  listServices: (filter: ListServicesFilter) => mockListServices(filter),
  createService: (input: ServiceInput) => mockCreateService(input),
  updateService: (id: string, input: ServiceInput) => mockUpdateService(id, input),
  setServiceStatus: (id: string, status: 'active' | 'restricted' | 'inactive', reason: string) =>
    mockSetServiceStatus(id, status, reason)
}));

import Clients from './Clients.svelte';

const sampleClient: Client = {
  id: 'c-1',
  name: 'Acme Studio',
  contactName: 'Ada Lovelace',
  email: 'ada@acme.example',
  phone: '+1 555 0100',
  notes: 'Retainer account',
  status: 'active',
  createdAt: '2026-12-20T10:00:00Z',
  updatedAt: '2026-12-21T10:00:00Z'
};

const sampleService: Service = {
  id: 's-1',
  clientId: 'c-1',
  name: 'Managed Hosting',
  description: 'Production cluster',
  status: 'active',
  restrictionReason: '',
  restrictedAt: '',
  createdAt: '2026-12-20T10:00:00Z',
  updatedAt: '2026-12-20T10:00:00Z'
};

describe('Clients page', () => {
  beforeEach(() => {
    mockListClients.mockReset();
    mockCreateClient.mockReset();
    mockUpdateClient.mockReset();
    mockSetClientStatus.mockReset();
    mockListServices.mockReset();
    mockCreateService.mockReset();
    mockUpdateService.mockReset();
    mockSetServiceStatus.mockReset();

    mockListClients.mockResolvedValue({ items: [], total: 0, limit: 25, offset: 0 });
    mockListServices.mockResolvedValue({ items: [], total: 0, limit: 25, offset: 0 });
  });

  afterEach(() => {
    cleanup();
  });

  it('shows honest empty state when no clients exist', async () => {
    render(Clients);

    await waitFor(() => {
      expect(screen.getByText('No clients yet')).toBeTruthy();
    });
    expect(mockListClients).toHaveBeenCalledWith({
      search: '',
      status: 'all',
      limit: 25,
      offset: 0
    });
  });

  it('lists clients, filters by status, searches with debounce, and paginates', async () => {
    mockListClients
      .mockResolvedValueOnce({
        items: [sampleClient],
        total: 30,
        limit: 25,
        offset: 0
      })
      .mockResolvedValueOnce({
        items: [{ ...sampleClient, id: 'c-2', name: 'Page Two Client', status: 'active' }],
        total: 30,
        limit: 25,
        offset: 25
      })
      .mockResolvedValueOnce({
        items: [{ ...sampleClient, id: 'c-3', name: 'Archived Client', status: 'archived' }],
        total: 1,
        limit: 25,
        offset: 0
      })
      .mockResolvedValueOnce({
        items: [],
        total: 0,
        limit: 25,
        offset: 0
      });

    render(Clients);

    await waitFor(() => {
      expect(screen.getByText('Acme Studio')).toBeTruthy();
    });
    expect(screen.getByText('Showing 1–1 of 30')).toBeTruthy();

    await fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    await waitFor(() => {
      expect(mockListClients).toHaveBeenLastCalledWith({
        search: '',
        status: 'all',
        limit: 25,
        offset: 25
      });
    });
    expect(screen.getByText('Page Two Client')).toBeTruthy();

    await fireEvent.click(screen.getByRole('tab', { name: 'Archived' }));
    await waitFor(() => {
      expect(mockListClients).toHaveBeenLastCalledWith({
        search: '',
        status: 'archived',
        limit: 25,
        offset: 0
      });
    });
    expect(screen.getByText('Archived Client')).toBeTruthy();

    const searchInput = screen.getByLabelText('Search clients');
    await fireEvent.input(searchInput, { target: { value: 'missing' } });
    await waitFor(
      () => {
        expect(mockListClients).toHaveBeenLastCalledWith({
          search: 'missing',
          status: 'archived',
          limit: 25,
          offset: 0
        });
      },
      { timeout: 1000 }
    );
    await waitFor(() => {
      expect(screen.getByText('No matching clients')).toBeTruthy();
    });
  });

  it('validates create client form inline and submits valid input', async () => {
    mockCreateClient.mockResolvedValueOnce(sampleClient);

    render(Clients);
    await waitFor(() => {
      expect(screen.getByText('No clients yet')).toBeTruthy();
    });

    await fireEvent.click(screen.getAllByRole('button', { name: 'Add client' })[0]);
    expect(screen.getByRole('dialog')).toBeTruthy();

    // Empty name & invalid email blocked inline.
    await fireEvent.input(screen.getByLabelText('Email'), { target: { value: 'not-an-email' } });
    await fireEvent.click(screen.getByRole('button', { name: 'Create client' }));

    expect(screen.getByText('Client name is required.')).toBeTruthy();
    expect(screen.getByText('Enter a valid email address.')).toBeTruthy();
    expect(mockCreateClient).not.toHaveBeenCalled();

    // Valid values submit cleanly.
    await fireEvent.input(screen.getByLabelText(/Name/), { target: { value: '  Acme Studio  ' } });
    await fireEvent.input(screen.getByLabelText('Contact name'), { target: { value: 'Ada Lovelace' } });
    await fireEvent.input(screen.getByLabelText('Email'), { target: { value: 'ada@acme.example' } });
    await fireEvent.click(screen.getByRole('button', { name: 'Create client' }));

    await waitFor(() => {
      expect(mockCreateClient).toHaveBeenCalledWith({
        name: 'Acme Studio',
        contactName: 'Ada Lovelace',
        email: 'ada@acme.example',
        phone: '',
        notes: ''
      });
    });
  });

  it('opens client detail, manages services, restricts with honest copy, and archives/reactivates client', async () => {
    mockListClients.mockResolvedValue({
      items: [sampleClient],
      total: 1,
      limit: 25,
      offset: 0
    });
    mockListServices
      .mockResolvedValueOnce({ items: [], total: 0, limit: 25, offset: 0 })
      .mockResolvedValueOnce({ items: [sampleService], total: 1, limit: 25, offset: 0 })
      .mockResolvedValueOnce({
        items: [
          {
            ...sampleService,
            status: 'restricted',
            restrictionReason: 'Invoice overdue 14 days',
            restrictedAt: '2026-12-22T12:00:00Z'
          }
        ],
        total: 1,
        limit: 25,
        offset: 0
      })
      .mockResolvedValueOnce({ items: [sampleService], total: 1, limit: 25, offset: 0 });

    mockCreateService.mockResolvedValueOnce(sampleService);
    mockSetServiceStatus
      .mockResolvedValueOnce({
        ...sampleService,
        status: 'restricted',
        restrictionReason: 'Invoice overdue 14 days',
        restrictedAt: '2026-12-22T12:00:00Z'
      })
      .mockResolvedValueOnce(sampleService);
    mockSetClientStatus
      .mockResolvedValueOnce({ ...sampleClient, status: 'archived' })
      .mockResolvedValueOnce({ ...sampleClient, status: 'active' });

    render(Clients);
    await waitFor(() => {
      expect(screen.getByText('Acme Studio')).toBeTruthy();
    });

    await fireEvent.click(screen.getByRole('button', { name: 'View' }));
    await waitFor(() => {
      expect(screen.getByText('No services yet')).toBeTruthy();
    });

    // Add service.
    await fireEvent.click(screen.getByRole('button', { name: 'Add service' }));
    await fireEvent.input(screen.getByLabelText(/Service name/), { target: { value: 'Managed Hosting' } });
    await fireEvent.input(screen.getByLabelText('Description'), { target: { value: 'Production cluster' } });
    const modalButtons = screen.getAllByRole('button', { name: 'Add service' });
    await fireEvent.click(modalButtons[modalButtons.length - 1]);

    await waitFor(() => {
      expect(mockCreateService).toHaveBeenCalledWith({
        clientId: 'c-1',
        name: 'Managed Hosting',
        description: 'Production cluster'
      });
    });
    await waitFor(() => {
      expect(screen.getByText('Managed Hosting')).toBeTruthy();
    });

    // Restrict service and verify honest local-record wording.
    await fireEvent.click(screen.getByRole('button', { name: 'Restrict' }));
    expect(
      screen.getByText('Records a local restriction note only. PayVault does not block access in external services.')
    ).toBeTruthy();
    await fireEvent.input(screen.getByLabelText('Reason (optional)'), {
      target: { value: 'Invoice overdue 14 days' }
    });
    await fireEvent.click(screen.getByRole('button', { name: 'Save restriction' }));

    await waitFor(() => {
      expect(mockSetServiceStatus).toHaveBeenCalledWith('s-1', 'restricted', 'Invoice overdue 14 days');
    });
    await waitFor(() => {
      expect(screen.getByText('Restricted')).toBeTruthy();
      expect(screen.getByText('Invoice overdue 14 days')).toBeTruthy();
    });

    // Reactivate service.
    await fireEvent.click(screen.getByRole('button', { name: 'Reactivate' }));
    await waitFor(() => {
      expect(mockSetServiceStatus).toHaveBeenCalledWith('s-1', 'active', '');
    });

    // Archive client with confirmation, then reactivate.
    await fireEvent.click(screen.getByRole('button', { name: 'Archive client' }));
    expect(screen.getByRole('alertdialog')).toBeTruthy();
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

  it('validates and submits client and service edit forms', async () => {
    const updatedClient = {
      ...sampleClient,
      name: 'Acme Studio International',
      email: 'billing@acme.example'
    };
    const updatedService = {
      ...sampleService,
      name: 'Managed Hosting Pro',
      description: 'Multi-region cluster'
    };

    mockListClients.mockResolvedValue({
      items: [sampleClient],
      total: 1,
      limit: 25,
      offset: 0
    });
    mockListServices
      .mockResolvedValueOnce({ items: [sampleService], total: 1, limit: 25, offset: 0 })
      .mockResolvedValueOnce({ items: [updatedService], total: 1, limit: 25, offset: 0 });
    mockUpdateClient.mockResolvedValueOnce(updatedClient);
    mockUpdateService.mockResolvedValueOnce(updatedService);

    render(Clients);
    await waitFor(() => {
      expect(screen.getByText('Acme Studio')).toBeTruthy();
    });

    await fireEvent.click(screen.getByRole('button', { name: 'View' }));
    await waitFor(() => {
      expect(screen.getByText('Managed Hosting')).toBeTruthy();
    });

    // Edit client: verify pre-population and inline validation before saving.
    await fireEvent.click(screen.getByRole('button', { name: 'Edit client' }));
    const nameInput = screen.getByLabelText(/Name/) as HTMLInputElement;
    const emailInput = screen.getByLabelText('Email') as HTMLInputElement;
    expect(nameInput.value).toBe('Acme Studio');
    expect(emailInput.value).toBe('ada@acme.example');

    await fireEvent.input(nameInput, { target: { value: '   ' } });
    await fireEvent.input(emailInput, { target: { value: 'bad-email' } });
    await fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    expect(screen.getByText('Client name is required.')).toBeTruthy();
    expect(screen.getByText('Enter a valid email address.')).toBeTruthy();
    expect(mockUpdateClient).not.toHaveBeenCalled();

    await fireEvent.input(nameInput, { target: { value: 'Acme Studio International' } });
    await fireEvent.input(emailInput, { target: { value: 'billing@acme.example' } });
    await fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => {
      expect(mockUpdateClient).toHaveBeenCalledWith('c-1', {
        name: 'Acme Studio International',
        contactName: 'Ada Lovelace',
        email: 'billing@acme.example',
        phone: '+1 555 0100',
        notes: 'Retainer account'
      });
    });
    await waitFor(() => {
      expect(screen.getByText('Acme Studio International')).toBeTruthy();
    });

    // Edit service: verify pre-population and valid update submission.
    await fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
    const serviceNameInput = screen.getByLabelText(/Service name/) as HTMLInputElement;
    const serviceDescInput = screen.getByLabelText('Description') as HTMLInputElement;
    expect(serviceNameInput.value).toBe('Managed Hosting');
    expect(serviceDescInput.value).toBe('Production cluster');

    await fireEvent.input(serviceNameInput, { target: { value: 'Managed Hosting Pro' } });
    await fireEvent.input(serviceDescInput, { target: { value: 'Multi-region cluster' } });
    await fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => {
      expect(mockUpdateService).toHaveBeenCalledWith('s-1', {
        clientId: 'c-1',
        name: 'Managed Hosting Pro',
        description: 'Multi-region cluster'
      });
    });
    await waitFor(() => {
      expect(screen.getByText('Managed Hosting Pro')).toBeTruthy();
    });
  });
});
