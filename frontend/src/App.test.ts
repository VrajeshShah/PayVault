import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import type { AppInfo } from './lib/api';

const mockGetAppInfo = vi.fn<() => Promise<AppInfo>>();
const mockSetTheme = vi.fn<(theme: 'dark' | 'light') => Promise<void>>();
const mockListClients = vi.fn();
const mockGetOverviewSummary = vi.fn();
const mockListObligations = vi.fn();
const mockListTransactions = vi.fn();

vi.mock('./lib/api', () => ({
  getAppInfo: () => mockGetAppInfo(),
  setTheme: (theme: 'dark' | 'light') => mockSetTheme(theme),
  listClients: (filter: unknown) => mockListClients(filter),
  getOverviewSummary: () => mockGetOverviewSummary(),
  listObligations: (...args: unknown[]) => mockListObligations(...args),
  listTransactions: (...args: unknown[]) => mockListTransactions(...args)
}));

import App from './App.svelte';

const defaultInfo: AppInfo = {
  name: 'PayVault',
  version: '0.1.0',
  schemaVersion: 2,
  databasePath: '/tmp/payvault-test/payvault.db',
  theme: 'dark'
};

describe('App shell', () => {
  beforeEach(() => {
    document.documentElement.removeAttribute('data-theme');
    mockGetAppInfo.mockReset();
    mockSetTheme.mockReset();
    mockListClients.mockReset();
    mockGetOverviewSummary.mockReset();
    mockListObligations.mockReset();
    mockListTransactions.mockReset();
    mockGetAppInfo.mockResolvedValue({ ...defaultInfo });
    mockSetTheme.mockResolvedValue(undefined);
    mockListClients.mockResolvedValue({ items: [], total: 0, limit: 25, offset: 0 });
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

  it('defaults to Overview with dark theme and honest empty states', async () => {
    render(App);

    expect(document.documentElement.dataset.theme).toBe('dark');
    expect(screen.getByRole('heading', { name: 'Overview' })).toBeTruthy();
    await waitFor(() => {
      expect(screen.getByText('Nothing needs attention yet')).toBeTruthy();
      expect(screen.getByText('No overdue obligations')).toBeTruthy();
      expect(screen.getByText('No payments logged')).toBeTruthy();
    });

    await waitFor(() => {
      expect(mockGetAppInfo).toHaveBeenCalledTimes(1);
    });
    expect(document.documentElement.dataset.theme).toBe('dark');
  });

  it('navigates between Overview, Clients, Payments, and Settings with honest empty states', async () => {
    render(App);

    await fireEvent.click(screen.getByRole('button', { name: 'Clients' }));
    expect(screen.getByRole('heading', { name: 'Clients' })).toBeTruthy();
    await waitFor(() => {
      expect(screen.getByText('No clients yet')).toBeTruthy();
    });

    await fireEvent.click(screen.getByRole('button', { name: 'Payments' }));
    expect(screen.getByRole('heading', { name: 'Payments' })).toBeTruthy();
    await waitFor(() => {
      expect(screen.getByText('No payment obligations yet')).toBeTruthy();
    });

    await fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
    expect(screen.getByRole('heading', { name: 'Settings' })).toBeTruthy();
  });

  it('displays backend metadata on Settings and falls back to Unavailable when loading fails', async () => {
    render(App);

    await waitFor(() => {
      expect(mockGetAppInfo).toHaveBeenCalledTimes(1);
    });
    await fireEvent.click(screen.getByRole('button', { name: 'Settings' }));

    expect(screen.getByText('0.1.0')).toBeTruthy();
    expect(screen.getByText('2')).toBeTruthy();
    expect(screen.getByText('/tmp/payvault-test/payvault.db')).toBeTruthy();

    cleanup();
    mockGetAppInfo.mockRejectedValueOnce(new Error('desktop bridge offline'));

    render(App);
    await waitFor(() => {
      expect(mockGetAppInfo).toHaveBeenCalledTimes(2);
    });
    await fireEvent.click(screen.getByRole('button', { name: 'Settings' }));

    expect(screen.getByText('Backend metadata is unavailable. Using default dark theme.')).toBeTruthy();
    expect(screen.getByText('Unavailable outside desktop runtime')).toBeTruthy();
    const unavailableValues = screen.getAllByText('Unavailable');
    expect(unavailableValues.length).toBeGreaterThanOrEqual(2);
    expect(screen.queryByText('0.1.0')).toBeNull();
    expect(screen.queryByText('2')).toBeNull();
  });

  it('toggles theme immediately between Dark and Light and persists via backend', async () => {
    render(App);
    await waitFor(() => {
      expect(mockGetAppInfo).toHaveBeenCalledTimes(1);
    });

    await fireEvent.click(screen.getByRole('button', { name: 'Settings' }));

    const lightRadio = screen.getByRole('radio', { name: 'Light' });
    const darkRadio = screen.getByRole('radio', { name: 'Dark' });

    expect(darkRadio.getAttribute('aria-checked')).toBe('true');

    await fireEvent.click(lightRadio);
    expect(document.documentElement.dataset.theme).toBe('light');
    await waitFor(() => {
      expect(mockSetTheme).toHaveBeenCalledWith('light');
      expect(lightRadio.getAttribute('aria-checked')).toBe('true');
    });

    await fireEvent.click(darkRadio);
    expect(document.documentElement.dataset.theme).toBe('dark');
    await waitFor(() => {
      expect(mockSetTheme).toHaveBeenCalledWith('dark');
      expect(darkRadio.getAttribute('aria-checked')).toBe('true');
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
    await fireEvent.click(screen.getByRole('button', { name: 'Settings' }));

    const lightRadio = screen.getByRole('radio', { name: 'Light' });
    await fireEvent.click(lightRadio);

    expect(document.documentElement.dataset.theme).toBe('light');
    await waitFor(() => {
      expect(mockSetTheme).toHaveBeenCalledWith('light');
    });

    // Late-resolving initial payload carries stale theme "dark".
    resolveInfo({ ...defaultInfo, theme: 'dark' });

    await waitFor(() => {
      expect(screen.getByText('/tmp/payvault-test/payvault.db')).toBeTruthy();
    });
    expect(document.documentElement.dataset.theme).toBe('light');
    expect(lightRadio.getAttribute('aria-checked')).toBe('true');
  });
});
