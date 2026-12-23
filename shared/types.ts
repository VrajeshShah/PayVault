export type ThemeName = 'dark' | 'light';
export type ClientStatus = 'active' | 'archived';
export type ClientStatusFilter = 'all' | ClientStatus;
export type ServiceStatus = 'active' | 'restricted' | 'inactive';

export interface AppInfo {
  name: string;
  version: string;
  schemaVersion: number;
  databasePath: string;
  theme: string;
}

export interface Client {
  id: string;
  name: string;
  contactName: string;
  email: string;
  phone: string;
  notes: string;
  status: string;
  createdAt: string;
  updatedAt: string;
}

export interface ClientInput {
  name: string;
  contactName: string;
  email: string;
  phone: string;
  notes: string;
}

export interface ListClientsFilter {
  search: string;
  status: string;
  limit: number;
  offset: number;
}

export interface ClientPage {
  items: Client[];
  total: number;
  limit: number;
  offset: number;
}

export interface Service {
  id: string;
  clientId: string;
  name: string;
  description: string;
  status: string;
  restrictionReason: string;
  restrictedAt: string;
  createdAt: string;
  updatedAt: string;
}

export interface ServiceInput {
  clientId: string;
  name: string;
  description: string;
}

export interface ListServicesFilter {
  clientId: string;
  limit: number;
  offset: number;
}

export interface ServicePage {
  items: Service[];
  total: number;
  limit: number;
  offset: number;
}

export interface ApiErrorBody {
  error: {
    code: string;
    message: string;
  };
}
