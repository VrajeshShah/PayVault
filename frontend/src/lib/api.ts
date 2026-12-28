import type {
  ApiErrorBody,
  AppInfo,
  AuthSessionResponse,
  BlockClientInput,
  BusinessProfile,
  CatalogService,
  CatalogServiceInput,
  CatalogServiceStatus,
  Client,
  ClientInput,
  ClientPage,
  ClientStatus,
  Estimate,
  EstimateInput,
  EstimatePage,
  EstimateStatus,
  ExtendClientInput,
  ExtendClientResult,
  Extension,
  ListClientsFilter,
  ListServicesFilter,
  Obligation,
  ObligationFilter,
  ObligationInput,
  ObligationPage,
  OverviewSummary,
  RecordPaymentInput,
  Service,
  ServiceInput,
  ServicePage,
  ServiceStatus,
  ThemeName,
  Transaction,
  TransactionPage,
  UnblockClientInput,
  UnblockClientResult
} from '../../../shared/types';

export type * from '../../../shared/types';

let unauthorizedHandler: (() => void) | null = null;

export function setUnauthorizedHandler(fn: (() => void) | null): void {
  unauthorizedHandler = fn;
}

async function apiRequest<T>(path: string, init?: RequestInit): Promise<T> {
  const headers = new Headers(init?.headers);
  if (init?.body !== undefined && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  const response = await fetch(path, { ...init, headers });
  if (!response.ok) {
    if (response.status === 401 && !path.startsWith('/api/auth/') && unauthorizedHandler) {
      unauthorizedHandler();
    }
    let message = `Request failed (${response.status})`;
    try {
      const payload = (await response.json()) as Partial<ApiErrorBody>;
      if (payload?.error?.message) {
        message = payload.error.message;
      }
    } catch {
      // Keep status-based fallback message.
    }
    throw new Error(message);
  }
  if (response.status === 204) {
    return undefined as T;
  }
  return (await response.json()) as T;
}

export async function getAuthSession(): Promise<AuthSessionResponse> {
  return apiRequest<AuthSessionResponse>('/api/auth/me');
}

export async function logout(): Promise<void> {
  await apiRequest<{ ok: boolean }>('/api/auth/logout', {
    method: 'POST',
    body: JSON.stringify({})
  });
}

export async function getAppInfo(): Promise<AppInfo> {
  return apiRequest<AppInfo>('/api/app-info');
}

export async function getTheme(): Promise<ThemeName> {
  const res = await apiRequest<{ theme: ThemeName }>('/api/settings/theme');
  return res.theme;
}

export async function setTheme(theme: ThemeName): Promise<void> {
  await apiRequest<{ theme: ThemeName }>('/api/settings/theme', {
    method: 'PUT',
    body: JSON.stringify({ theme })
  });
}

export async function getBusinessProfile(): Promise<BusinessProfile> {
  return apiRequest<BusinessProfile>('/api/settings/business');
}

export async function saveBusinessProfile(profile: BusinessProfile): Promise<BusinessProfile> {
  return apiRequest<BusinessProfile>('/api/settings/business', {
    method: 'PUT',
    body: JSON.stringify(profile)
  });
}

export async function listCatalogServices(status: 'all' | 'active' | 'archived' = 'all'): Promise<CatalogService[]> {
  const res = await apiRequest<{ items: CatalogService[] }>(`/api/catalog?status=${encodeURIComponent(status)}`);
  return res.items;
}

export async function createCatalogService(input: CatalogServiceInput): Promise<CatalogService> {
  return apiRequest<CatalogService>('/api/catalog', {
    method: 'POST',
    body: JSON.stringify(input)
  });
}

export async function updateCatalogService(id: string, input: CatalogServiceInput): Promise<CatalogService> {
  return apiRequest<CatalogService>(`/api/catalog/${encodeURIComponent(id)}`, {
    method: 'PUT',
    body: JSON.stringify(input)
  });
}

export async function setCatalogServiceStatus(id: string, status: CatalogServiceStatus): Promise<CatalogService> {
  return apiRequest<CatalogService>(`/api/catalog/${encodeURIComponent(id)}/status`, {
    method: 'PATCH',
    body: JSON.stringify({ status })
  });
}

export async function listClients(filter: ListClientsFilter): Promise<ClientPage> {
  const params = new URLSearchParams();
  if (filter.search) {
    params.set('search', filter.search);
  }
  if (filter.status) {
    params.set('status', filter.status);
  }
  if (filter.limit > 0) {
    params.set('limit', String(filter.limit));
  }
  if (filter.offset > 0) {
    params.set('offset', String(filter.offset));
  }
  const qs = params.toString();
  return apiRequest<ClientPage>(qs ? `/api/clients?${qs}` : '/api/clients');
}

export async function getClient(id: string): Promise<Client> {
  return apiRequest<Client>(`/api/clients/${encodeURIComponent(id)}`);
}

export async function createClient(input: ClientInput): Promise<Client> {
  return apiRequest<Client>('/api/clients', {
    method: 'POST',
    body: JSON.stringify(input)
  });
}

export async function updateClient(id: string, input: ClientInput): Promise<Client> {
  return apiRequest<Client>(`/api/clients/${encodeURIComponent(id)}`, {
    method: 'PUT',
    body: JSON.stringify(input)
  });
}

export async function setClientStatus(id: string, status: ClientStatus): Promise<Client> {
  return apiRequest<Client>(`/api/clients/${encodeURIComponent(id)}/status`, {
    method: 'PATCH',
    body: JSON.stringify({ status })
  });
}

export async function blockClient(id: string, input: BlockClientInput = {}): Promise<Client> {
  return apiRequest<Client>(`/api/clients/${encodeURIComponent(id)}/block`, {
    method: 'POST',
    body: JSON.stringify(input)
  });
}

export async function unblockClient(id: string, input: UnblockClientInput = {}): Promise<UnblockClientResult> {
  return apiRequest<UnblockClientResult>(`/api/clients/${encodeURIComponent(id)}/unblock`, {
    method: 'POST',
    body: JSON.stringify(input)
  });
}

export async function extendClient(id: string, input: ExtendClientInput): Promise<ExtendClientResult> {
  return apiRequest<ExtendClientResult>(`/api/clients/${encodeURIComponent(id)}/extend`, {
    method: 'POST',
    body: JSON.stringify(input)
  });
}

export async function listServices(filter: ListServicesFilter): Promise<ServicePage> {
  const params = new URLSearchParams();
  params.set('clientId', filter.clientId);
  if (filter.limit > 0) {
    params.set('limit', String(filter.limit));
  }
  if (filter.offset > 0) {
    params.set('offset', String(filter.offset));
  }
  return apiRequest<ServicePage>(`/api/services?${params.toString()}`);
}

export async function createService(input: ServiceInput): Promise<Service> {
  return apiRequest<Service>('/api/services', {
    method: 'POST',
    body: JSON.stringify(input)
  });
}

export async function updateService(id: string, input: ServiceInput): Promise<Service> {
  return apiRequest<Service>(`/api/services/${encodeURIComponent(id)}`, {
    method: 'PUT',
    body: JSON.stringify(input)
  });
}

export async function setServiceStatus(id: string, status: ServiceStatus, reason: string): Promise<Service> {
  return apiRequest<Service>(`/api/services/${encodeURIComponent(id)}/status`, {
    method: 'PATCH',
    body: JSON.stringify({ status, reason })
  });
}

export async function listEstimates(
  clientId = '',
  status: 'all' | EstimateStatus = 'all',
  limit = 25,
  offset = 0
): Promise<EstimatePage> {
  const params = new URLSearchParams();
  if (clientId) params.set('clientId', clientId);
  if (status) params.set('status', status);
  if (limit > 0) params.set('limit', String(limit));
  if (offset > 0) params.set('offset', String(offset));
  return apiRequest<EstimatePage>(`/api/estimates?${params.toString()}`);
}

export async function createEstimate(input: EstimateInput): Promise<Estimate> {
  return apiRequest<Estimate>('/api/estimates', {
    method: 'POST',
    body: JSON.stringify(input)
  });
}

export async function updateEstimate(id: string, input: EstimateInput): Promise<Estimate> {
  return apiRequest<Estimate>(`/api/estimates/${encodeURIComponent(id)}`, {
    method: 'PUT',
    body: JSON.stringify(input)
  });
}

export async function setEstimateStatus(
  id: string,
  status: 'draft' | 'sent' | 'approved' | 'declined'
): Promise<Estimate> {
  return apiRequest<Estimate>(`/api/estimates/${encodeURIComponent(id)}/status`, {
    method: 'PATCH',
    body: JSON.stringify({ status })
  });
}

export async function getOverviewSummary(): Promise<OverviewSummary> {
  return apiRequest<OverviewSummary>('/api/overview');
}

export async function listObligations(
  filter: ObligationFilter = 'all',
  clientId = '',
  limit = 25,
  offset = 0
): Promise<ObligationPage> {
  const params = new URLSearchParams();
  if (filter) params.set('filter', filter);
  if (clientId) params.set('clientId', clientId);
  if (limit > 0) params.set('limit', String(limit));
  if (offset > 0) params.set('offset', String(offset));
  return apiRequest<ObligationPage>(`/api/payments/obligations?${params.toString()}`);
}

export async function createObligation(input: ObligationInput): Promise<Obligation> {
  return apiRequest<Obligation>('/api/payments/obligations', {
    method: 'POST',
    body: JSON.stringify(input)
  });
}

export async function extendObligation(
  id: string,
  newDueDate: string,
  reason: string
): Promise<{ obligation: Obligation; extension: Extension }> {
  return apiRequest<{ obligation: Obligation; extension: Extension }>(
    `/api/payments/obligations/${encodeURIComponent(id)}/extend`,
    {
      method: 'POST',
      body: JSON.stringify({ newDueDate, reason })
    }
  );
}

export async function listTransactions(clientId = '', limit = 25, offset = 0): Promise<TransactionPage> {
  const params = new URLSearchParams();
  if (clientId) params.set('clientId', clientId);
  if (limit > 0) params.set('limit', String(limit));
  if (offset > 0) params.set('offset', String(offset));
  const qs = params.toString();
  return apiRequest<TransactionPage>(qs ? `/api/payments/transactions?${qs}` : '/api/payments/transactions');
}

export async function recordPayment(input: RecordPaymentInput): Promise<Transaction> {
  return apiRequest<Transaction>('/api/payments/transactions', {
    method: 'POST',
    body: JSON.stringify(input)
  });
}

export async function voidTransaction(id: string, reason: string): Promise<Transaction> {
  return apiRequest<Transaction>(`/api/payments/transactions/${encodeURIComponent(id)}/void`, {
    method: 'POST',
    body: JSON.stringify({ reason })
  });
}
