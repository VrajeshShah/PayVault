import type {
  ApiErrorBody,
  AppInfo,
  Client,
  ClientInput,
  ClientPage,
  ClientStatus,
  ClientStatusFilter,
  ListClientsFilter,
  ListServicesFilter,
  Service,
  ServiceInput,
  ServicePage,
  ServiceStatus,
  ThemeName
} from '../../../shared/types';

export type {
  AppInfo,
  Client,
  ClientInput,
  ClientPage,
  ClientStatus,
  ClientStatusFilter,
  ListClientsFilter,
  ListServicesFilter,
  Service,
  ServiceInput,
  ServicePage,
  ServiceStatus,
  ThemeName
};

async function apiRequest<T>(path: string, init?: RequestInit): Promise<T> {
  const headers = new Headers(init?.headers);
  if (init?.body !== undefined && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  const response = await fetch(path, { ...init, headers });
  if (!response.ok) {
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
