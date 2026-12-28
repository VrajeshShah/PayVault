import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import type { CatalogService } from '../lib/api';

const mockGetBusinessProfile = vi.fn();
const mockSaveBusinessProfile = vi.fn();
const mockListCatalogServices = vi.fn();
const mockCreateCatalogService = vi.fn();
const mockUpdateCatalogService = vi.fn();
const mockSetCatalogServiceStatus = vi.fn();

vi.mock('../lib/api', () => ({
  getBusinessProfile: () => mockGetBusinessProfile(),
  saveBusinessProfile: (p: unknown) => mockSaveBusinessProfile(p),
  listCatalogServices: () => mockListCatalogServices(),
  createCatalogService: (i: unknown) => mockCreateCatalogService(i),
  updateCatalogService: (id: string, i: unknown) => mockUpdateCatalogService(id, i),
  setCatalogServiceStatus: (id: string, s: string) => mockSetCatalogServiceStatus(id, s)
}));

import Settings from './Settings.svelte';

const baseService: CatalogService = {
  id: 'cat-1',
  name: 'GST Filing',
  description: 'Monthly compliance',
  defaultAmountPaise: 0,
  status: 'active',
  createdAt: '2026-12-25T00:00:00Z',
  updatedAt: '2026-12-25T00:00:00Z'
};

describe('Settings page (v0.5.0)', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mockGetBusinessProfile.mockResolvedValue({
      businessName: 'Shah Advisory',
      payeeName: 'Vrajesh',
      upiId: 'vrajesh@upi',
      qrImageDataUrl: ''
    });
    mockListCatalogServices.mockResolvedValue([baseService]);
    mockCreateCatalogService.mockResolvedValue({ ...baseService, id: 'cat-2', name: 'ITR Filing' });
    mockUpdateCatalogService.mockResolvedValue({ ...baseService, name: 'GST Returns' });
    mockSetCatalogServiceStatus.mockResolvedValue({ ...baseService, status: 'archived' });
  });

  afterEach(() => {
    cleanup();
  });

  it('omits billing type toggle, Default INR, and About card while creating/editing/archiving catalog services', async () => {
    render(Settings, { loadError: '' });

    await waitFor(() => {
      expect(screen.getByText('GST Filing')).toBeTruthy();
    });
    expect(screen.queryByLabelText(/Default INR/i)).toBeNull();
    expect(screen.queryByRole('heading', { name: 'About' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Recurring' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'One-time' })).toBeNull();

    // Create with name and description only
    await fireEvent.input(screen.getByLabelText('Service name *'), { target: { value: 'ITR Filing' } });
    await fireEvent.input(screen.getByLabelText('Description'), { target: { value: 'Annual return' } });
    await fireEvent.click(screen.getByRole('button', { name: 'Add service' }));
    await waitFor(() => {
      expect(mockCreateCatalogService).toHaveBeenCalledWith({
        name: 'ITR Filing',
        description: 'Annual return',
        defaultAmountPaise: 0
      });
    });

    // Edit existing
    await fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
    await fireEvent.input(screen.getByLabelText('Service name *'), { target: { value: 'GST Returns' } });
    await fireEvent.click(screen.getByRole('button', { name: 'Update' }));
    await waitFor(() => {
      expect(mockUpdateCatalogService).toHaveBeenCalledWith('cat-1', {
        name: 'GST Returns',
        description: 'Monthly compliance',
        defaultAmountPaise: 0
      });
    });

    // Archive and restore
    mockListCatalogServices.mockResolvedValueOnce([{ ...baseService, status: 'archived' }]);
    await fireEvent.click(screen.getByRole('button', { name: 'Archive' }));
    await waitFor(() => {
      expect(mockSetCatalogServiceStatus).toHaveBeenCalledWith('cat-1', 'archived');
      expect(screen.getByRole('button', { name: 'Restore' })).toBeTruthy();
    });
    await fireEvent.click(screen.getByRole('button', { name: 'Restore' }));
    await waitFor(() => {
      expect(mockSetCatalogServiceStatus).toHaveBeenCalledWith('cat-1', 'active');
    });
  });
});
