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

export type BillingInterval =
  | 'one_time'
  | 'weekly'
  | 'monthly'
  | 'quarterly'
  | 'every_4_months'
  | 'yearly'
  | 'custom';

export type AgreementStatus = 'active' | 'paused' | 'ended';
export type ObligationStatus = 'pending' | 'partial' | 'paid' | 'void';
export type ObligationFilter = 'all' | 'overdue' | 'due_soon' | 'upcoming' | 'partial' | 'paid' | 'void';
export type PaymentMethod = 'cash' | 'bank_transfer' | 'upi' | 'card' | 'other';
export type TransactionStatus = 'recorded' | 'voided';

export interface Agreement {
  id: string;
  clientId: string;
  clientName: string;
  serviceId: string | null;
  serviceName: string;
  title: string;
  amountPaise: number;
  billingInterval: BillingInterval;
  intervalDays: number | null;
  startDate: string;
  endDate: string;
  status: AgreementStatus;
  notes: string;
  createdAt: string;
  updatedAt: string;
}

export interface AgreementInput {
  clientId: string;
  serviceId?: string | null;
  title: string;
  amountPaise: number;
  billingInterval: BillingInterval;
  intervalDays?: number | null;
  startDate: string;
  endDate?: string;
  notes?: string;
  generateCount?: number;
}

export interface AgreementPage {
  items: Agreement[];
  total: number;
  limit: number;
  offset: number;
}

export interface Obligation {
  id: string;
  clientId: string;
  clientName: string;
  serviceId: string | null;
  serviceName: string;
  agreementId: string | null;
  title: string;
  amountPaise: number;
  paidPaise: number;
  outstandingPaise: number;
  originalDueDate: string;
  dueDate: string;
  overdueDays: number;
  status: ObligationStatus;
  notes: string;
  extensionCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface ObligationInput {
  clientId: string;
  serviceId?: string | null;
  title: string;
  amountPaise: number;
  dueDate: string;
  notes?: string;
}

export interface ObligationPage {
  items: Obligation[];
  total: number;
  limit: number;
  offset: number;
}

export interface Transaction {
  id: string;
  clientId: string;
  clientName: string;
  amountPaise: number;
  method: PaymentMethod;
  paidOn: string;
  reference: string;
  notes: string;
  status: TransactionStatus;
  voidReason: string;
  voidedAt: string;
  createdAt: string;
}

export interface AllocationInput {
  obligationId: string;
  amountPaise: number;
}

export interface RecordPaymentInput {
  clientId: string;
  amountPaise: number;
  method: PaymentMethod;
  paidOn: string;
  reference?: string;
  notes?: string;
  allocations: AllocationInput[];
}

export interface TransactionPage {
  items: Transaction[];
  total: number;
  limit: number;
  offset: number;
}

export interface Extension {
  id: string;
  obligationId: string;
  previousDueDate: string;
  newDueDate: string;
  reason: string;
  createdAt: string;
}

export interface ClientBalanceSummary {
  clientId: string;
  clientName: string;
  outstandingPaise: number;
  overdueCount: number;
}

export interface OverviewSummary {
  asOfDate: string;
  dueSoonDays: number;
  overdueCount: number;
  overduePaise: number;
  dueSoonCount: number;
  dueSoonPaise: number;
  recentReceivedCount: number;
  recentReceivedPaise: number;
  outstandingPaise: number;
  activeClientsCount: number;
  overdueObligations: Obligation[];
  dueSoonObligations: Obligation[];
  recentTransactions: Transaction[];
  clientBalances: ClientBalanceSummary[];
}
