import { DesktopAPI } from '../../bindings/github.com/vrajeshshah/payvault/index.js';
import type { AppInfo } from '../../bindings/github.com/vrajeshshah/payvault/internal/appservice/index.js';
import type {
  Client,
  ClientInput,
  ClientPage,
  ListClientsFilter,
  ListServicesFilter,
  Service,
  ServiceInput,
  ServicePage
} from '../../bindings/github.com/vrajeshshah/payvault/internal/clients/index.js';

export type ThemeName = 'dark' | 'light';
export type ClientStatus = 'active' | 'archived';
export type ClientStatusFilter = 'all' | ClientStatus;
export type ServiceStatus = 'active' | 'restricted' | 'inactive';

export type {
  AppInfo,
  Client,
  ClientInput,
  ClientPage,
  ListClientsFilter,
  ListServicesFilter,
  Service,
  ServiceInput,
  ServicePage
};

export async function getAppInfo(): Promise<AppInfo> {
  return DesktopAPI.GetAppInfo();
}

export async function setTheme(theme: ThemeName): Promise<void> {
  return DesktopAPI.SetTheme(theme);
}

export async function listClients(filter: ListClientsFilter): Promise<ClientPage> {
  return DesktopAPI.ListClients(filter);
}

export async function getClient(id: string): Promise<Client> {
  return DesktopAPI.GetClient(id);
}

export async function createClient(input: ClientInput): Promise<Client> {
  return DesktopAPI.CreateClient(input);
}

export async function updateClient(id: string, input: ClientInput): Promise<Client> {
  return DesktopAPI.UpdateClient(id, input);
}

export async function setClientStatus(id: string, status: ClientStatus): Promise<Client> {
  return DesktopAPI.SetClientStatus(id, status);
}

export async function listServices(filter: ListServicesFilter): Promise<ServicePage> {
  return DesktopAPI.ListServices(filter);
}

export async function createService(input: ServiceInput): Promise<Service> {
  return DesktopAPI.CreateService(input);
}

export async function updateService(id: string, input: ServiceInput): Promise<Service> {
  return DesktopAPI.UpdateService(id, input);
}

export async function setServiceStatus(id: string, status: ServiceStatus, reason: string): Promise<Service> {
  return DesktopAPI.SetServiceStatus(id, status, reason);
}
