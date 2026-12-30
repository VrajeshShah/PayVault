import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/svelte';
import type { AppInfo, AuthSessionResponse } from './lib/api';

const mockGetAppInfo = vi.fn<() => Promise<AppInfo>>();
const mockGetAuthSession = vi.fn<() => Promise<AuthSessionResponse>>();
const mockLogout = vi.fn<() => Promise<void>>();
const mockSetTheme = vi.fn<(theme: 'dark' | 'light') => Promise<void>>();
const mockGetBusinessProfile = vi.fn();
const mockSaveBusinessProfile = vi.fn();
const mockListCatalogServices = vi.fn();
const mockListClients = vi.fn();
const mockListEstimates = vi.fn();
const mockGetOverviewSummary = vi.fn();
const mockListObligations = vi.fn();
const mockListTransactions = vi.fn();
let capturedUnauthorizedHandler: (() => void) | null = null;

vi.mock('./lib/api', () => ({
  getAppInfo: () => mockGetAppInfo(),
  getAuthSession: () => mockGetAuthSession(),
  logout: () => mockLogout(),
  setUnauthorizedHandler: (fn: (() => void) | null) => {
    capturedUnauthorizedHandler = fn;
  },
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
  version: '0.6.0',
  schemaVersion: 10,
  databasePath: 'cloudflare-d1:payvault-db',
  theme: 'dark'
};

const authedSession: AuthSessionResponse = {
  authenticated: true,
  configured: true,
  user: {
    email: 'owner@example.com',
    name: 'Owner',
    picture: ''
  }
};

describe('App shell (v0.6.0)', () => {
  beforeEach(() => {
    window.history.replaceState({}, '', '/');
    document.documentElement.removeAttribute('data-theme');
    capturedUnauthorizedHandler = null;
    mockGetAppInfo.mockReset();
    mockGetAuthSession.mockReset();
    mockLogout.mockReset();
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
    mockGetAuthSession.mockResolvedValue({ ...authedSession });
    mockLogout.mockResolvedValue(undefined);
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
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Overview' })).toBeTruthy();
      expect(screen.getByText('Nothing needs attention yet.')).toBeTruthy();
      expect(screen.getByText('No recorded payments yet.')).toBeTruthy();
    });
  });

  it('navigates across Overview, Clients, Estimates, Payments, and Settings', async () => {
    render(App);
    await waitFor(() => {
      expect(screen.getByRole('navigation', { name: 'Primary' })).toBeTruthy();
    });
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
      expect(screen.getByText('PayVault · v0.6.0')).toBeTruthy();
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
    await waitFor(() => {
      expect(screen.getByRole('navigation', { name: 'Primary' })).toBeTruthy();
    });
    const nav = within(screen.getByRole('navigation', { name: 'Primary' }));
    await fireEvent.click(nav.getByRole('button', { name: 'Settings' }));
    await fireEvent.click(screen.getByRole('button', { name: 'Light', pressed: false }));
    expect(document.documentElement.dataset.theme).toBe('light');

    resolveInfo({ ...defaultInfo, theme: 'dark' });
    await waitFor(() => {
      expect(screen.getByText('PayVault · v0.6.0')).toBeTruthy();
    });
    expect(document.documentElement.dataset.theme).toBe('light');
  });

  it('toggles theme from the mobile top-bar button', async () => {
    render(App);
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Toggle theme' })).toBeTruthy();
    });
    const mobileToggle = screen.getByRole('button', { name: 'Toggle theme' });
    await fireEvent.click(mobileToggle);
    expect(document.documentElement.dataset.theme).toBe('light');
    await waitFor(() => {
      expect(mockSetTheme).toHaveBeenCalledWith('light');
    });
  });

  it('renders Google sign-in gate with auth_error banner and cleans URL query parameter', async () => {
    window.history.replaceState({}, '', '/?auth_error=access_denied');
    mockGetAuthSession.mockResolvedValue({ authenticated: false, configured: true, user: null });

    render(App);
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Sign in to PayVault' })).toBeTruthy();
    });
    expect(screen.getByRole('alert').textContent).toContain('not on the allowlist');
    const loginLink = screen.getByRole('link', { name: /Continue with Google/i }) as HTMLAnchorElement;
    expect(loginLink.getAttribute('href')).toBe('/api/auth/google');
    expect(window.location.search).toBe('');
    expect(screen.queryByRole('navigation', { name: 'Primary' })).toBeNull();
  });

  it('signs out from the sidebar and transitions back to sign-in on 401', async () => {
    render(App);
    await waitFor(() => {
      expect(screen.getByText('owner@example.com')).toBeTruthy();
    });

    const sidebar = within(screen.getByRole('complementary'));
    await fireEvent.click(sidebar.getByRole('button', { name: 'Sign out' }));
    await waitFor(() => {
      expect(mockLogout).toHaveBeenCalledTimes(1);
      expect(screen.getByRole('heading', { name: 'Sign in to PayVault' })).toBeTruthy();
    });

    cleanup();
    render(App);
    await waitFor(() => {
      expect(screen.getByText('owner@example.com')).toBeTruthy();
    });
    expect(capturedUnauthorizedHandler).not.toBeNull();
    capturedUnauthorizedHandler?.();
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Sign in to PayVault' })).toBeTruthy();
      expect(screen.getByRole('alert').textContent).toContain('Session expired');
    });
  });
});
