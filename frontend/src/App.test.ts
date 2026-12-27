import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/svelte';
import type { AppInfo } from './lib/api';

const mockGetAppInfo = vi.fn<() => Promise<AppInfo>>();
const mockSetTheme = vi.fn<(theme: 'dark' | 'light') => Promise<void>>();
const mockGetBusinessProfile = vi.fn();
const mockSaveBusinessProfile = vi.fn();
const mockListCatalogServices = vi.fn();
const mockListClients = vi.fn();
const mockListEstimates = vi.fn();
const mockGetOverviewSummary = vi.fn();
const mockListObligations = vi.fn();
const mockListTransactions = vi.fn();

vi.mock('./lib/api', () => ({
  getAppInfo: () => mockGetAppInfo(),
  setTheme: (theme: 'dark' | 'light') => mockSetTheme(theme),
  getBusinessProfile: () => mockGetBusinessProfile(),
  saveBusinessProfile: (p: unknown) => mockSaveBusinessProfile(p),
  listCatalogServices: () => mockListCatalogServices(),
  listClients: (filter: unknown) => mockListClients(filter),
  listEstimates: (...args: unknown[]) => mockListEstimates(...args),
  getOverviewSummary: () => mockGetOverviewSummary(),
  listObligations: (...args: unknown[]) => mockListObligations(...args),
  listTransactions: (...args: unknown[]) => mockListTransactions(...args)
}));

import App from './App.svelte';

const defaultInfo: AppInfo = {
  name: 'PayVault',
  version: '0.4.3',
  schemaVersion: 7,
  databasePath: 'cloudflare-d1:payvault-db',
  theme: 'dark'
};

describe('App shell (v0.2.0)', () => {
  beforeEach(() => {
    document.documentElement.removeAttribute('data-theme');
    mockGetAppInfo.mockReset();
    mockSetTheme.mockReset();
    mockGetBusinessProfile.mockReset();
    mockSaveBusinessProfile.mockReset();
    mockListCatalogServices.mockReset();
    mockListClients.mockReset();
    mockListEstimates.mockReset();
    mockGetOverviewSummary.mockReset();
    mockListObligations.mockReset();
    mockListTransactions.mockReset();

    mockGetAppInfo.mockResolvedValue({ ...defaultInfo });
    mockSetTheme.mockResolvedValue(undefined);
    mockGetBusinessProfile.mockResolvedValue({
      businessName: '',
      payeeName: '',
      upiId: '',
      qrImageDataUrl: ''
    });
    mockSaveBusinessProfile.mockResolvedValue({
      businessName: 'Shah Advisory',
      payeeName: 'Vrajesh',
      upiId: 'vrajesh@upi',
      qrImageDataUrl: ''
    });
    mockListCatalogServices.mockResolvedValue([]);
    mockListClients.mockResolvedValue({ items: [], total: 0, limit: 25, offset: 0 });
    mockListEstimates.mockResolvedValue({ items: [], total: 0, limit: 25, offset: 0 });
    mockGetOverviewSummary.mockResolvedValue({
      asOfDate: '2026-12-25',
      dueSoonDays: 7,
      overdueCount: 0,
      overduePaise: 0,
      dueSoonCount: 0,
      dueSoonPaise: 0,
      recentReceivedCount: 0,
      recentReceivedPaise: 0,
      outstandingPaise: 0,
      activeClientsCount: 0,
      pendingEstimatesCount: 0,
      overdueObligations: [],
      dueSoonObligations: [],
      recentTransactions: [],
      clientBalances: []
    });
    mockListObligations.mockResolvedValue({ items: [], total: 0, limit: 25, offset: 0 });
    mockListTransactions.mockResolvedValue({ items: [], total: 0, limit: 25, offset: 0 });
  });

  afterEach(() => {
    cleanup();
  });

  it('defaults to Overview with Linear dark theme and honest empty states', async () => {
    render(App);

    expect(document.documentElement.dataset.theme).toBe('dark');
    expect(screen.getByRole('heading', { name: 'Overview' })).toBeTruthy();
    await waitFor(() => {
      expect(screen.getByText('Nothing needs attention yet.')).toBeTruthy();
      expect(screen.getByText('No recorded payments yet.')).toBeTruthy();
    });
  });

  it('navigates across Overview, Clients, Estimates, Payments, and Settings', async () => {
    render(App);
    const nav = within(screen.getByRole('navigation', { name: 'Primary' }));

    await fireEvent.click(nav.getByRole('button', { name: 'Clients' }));
    expect(screen.getByRole('heading', { name: 'Clients' })).toBeTruthy();
    await waitFor(() => {
      expect(screen.getByText('No clients yet')).toBeTruthy();
    });

    await fireEvent.click(nav.getByRole('button', { name: 'Estimates' }));
    expect(screen.getByRole('heading', { name: 'Estimates' })).toBeTruthy();
    await waitFor(() => {
      expect(screen.getByText('No services yet')).toBeTruthy();
      expect((screen.getByRole('button', { name: 'New estimate' }) as HTMLButtonElement).disabled).toBe(true);
    });

    await fireEvent.click(nav.getByRole('button', { name: 'Payments' }));
    expect(screen.getByRole('heading', { name: 'Payments' })).toBeTruthy();
    await waitFor(() => {
      expect(screen.getByText('No payment obligations yet')).toBeTruthy();
    });

    await fireEvent.click(nav.getByRole('button', { name: 'Settings' }));
    expect(screen.getByRole('heading', { name: 'Settings' })).toBeTruthy();
    await waitFor(() => {
      expect(screen.getByText('Service catalog')).toBeTruthy();
      expect(screen.getByText('Business & Payment QR')).toBeTruthy();
    });
  });

  it('displays quiet sidebar version metadata and zero desktop-legacy copy on Settings', async () => {
    render(App);
    await waitFor(() => {
      expect(mockGetAppInfo).toHaveBeenCalledTimes(1);
    });
    const nav = within(screen.getByRole('navigation', { name: 'Primary' }));
    await fireEvent.click(nav.getByRole('button', { name: 'Settings' }));

    await waitFor(() => {
      expect(screen.getByText('PayVault · v0.4.3')).toBeTruthy();
    });
    expect(screen.queryByRole('heading', { name: 'About' })).toBeNull();
    expect(screen.queryByText(/Local-first SQLite/i)).toBeNull();
    expect(screen.queryByText(/desktop runtime/i)).toBeNull();
  });

  it('toggles theme immediately between Dark and Light and persists via backend', async () => {
    render(App);
    await waitFor(() => {
      expect(mockGetAppInfo).toHaveBeenCalledTimes(1);
    });
    const nav = within(screen.getByRole('navigation', { name: 'Primary' }));
    await fireEvent.click(nav.getByRole('button', { name: 'Settings' }));

    const lightBtn = screen.getByRole('button', { name: 'Light', pressed: false });
    await fireEvent.click(lightBtn);
    expect(document.documentElement.dataset.theme).toBe('light');
    await waitFor(() => {
      expect(mockSetTheme).toHaveBeenCalledWith('light');
    });

    const darkBtn = screen.getByRole('button', { name: 'Dark', pressed: false });
    await fireEvent.click(darkBtn);
    expect(document.documentElement.dataset.theme).toBe('dark');
    await waitFor(() => {
      expect(mockSetTheme).toHaveBeenCalledWith('dark');
    });
  });

  it('does not overwrite an early user theme toggle when initial getAppInfo resolves late', async () => {
    let resolveInfo!: (value: AppInfo) => void;
    mockGetAppInfo.mockImplementationOnce(
      () =>
        new Promise<AppInfo>((resolve) => {
          resolveInfo = resolve;
        })
    );

    render(App);
    const nav = within(screen.getByRole('navigation', { name: 'Primary' }));
    await fireEvent.click(nav.getByRole('button', { name: 'Settings' }));
    await fireEvent.click(screen.getByRole('button', { name: 'Light', pressed: false }));
    expect(document.documentElement.dataset.theme).toBe('light');

    resolveInfo({ ...defaultInfo, theme: 'dark' });
    await waitFor(() => {
      expect(screen.getByText('PayVault · v0.4.3')).toBeTruthy();
    });
    expect(document.documentElement.dataset.theme).toBe('light');
  });

  it('toggles theme from the mobile top-bar button', async () => {
    render(App);
    const mobileToggle = screen.getByRole('button', { name: 'Toggle theme' });
    await fireEvent.click(mobileToggle);
    expect(document.documentElement.dataset.theme).toBe('light');
    await waitFor(() => {
      expect(mockSetTheme).toHaveBeenCalledWith('light');
    });
  });
});
