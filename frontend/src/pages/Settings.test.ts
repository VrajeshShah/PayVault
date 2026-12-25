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
  billingType: 'recurring',
  status: 'active',
  createdAt: '2026-12-25T00:00:00Z',
  updatedAt: '2026-12-25T00:00:00Z'
};

describe('Settings page (v0.2.0)', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mockGetBusinessProfile.mockResolvedValue({
      businessName: 'Shah Advisory',
      payeeName: 'Vrajesh',
      upiId: 'vrajesh@upi',
      qrImageDataUrl: ''
    });
    mockListCatalogServices.mockResolvedValue([baseService]);
    mockCreateCatalogService.mockResolvedValue({ ...baseService, id: 'cat-2', name: 'ITR Filing', billingType: 'one_time' });
    mockUpdateCatalogService.mockResolvedValue({ ...baseService, name: 'GST Returns' });
    mockSetCatalogServiceStatus.mockResolvedValue({ ...baseService, status: 'archived' });
  });

  afterEach(() => {
    cleanup();
  });

  it('omits Default INR and About card, and creates/edits/archives/restores catalog services with smart toggle', async () => {
    render(Settings, { loadError: '' });

    await waitFor(() => {
      expect(screen.getByText('GST Filing')).toBeTruthy();
    });
    expect(screen.queryByLabelText(/Default INR/i)).toBeNull();
    expect(screen.queryByRole('heading', { name: 'About' })).toBeNull();

    // Create using One-time toggle
    await fireEvent.input(screen.getByLabelText('Service name *'), { target: { value: 'ITR Filing' } });
    await fireEvent.click(screen.getByRole('button', { name: 'One-time' }));
    await fireEvent.click(screen.getByRole('button', { name: 'Add service' }));
    await waitFor(() => {
      expect(mockCreateCatalogService).toHaveBeenCalledWith({
        name: 'ITR Filing',
        description: '',
        defaultAmountPaise: 0,
        billingType: 'one_time'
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
        defaultAmountPaise: 0,
        billingType: 'recurring'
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
