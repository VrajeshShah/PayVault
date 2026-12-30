export type ThemeName = 'dark' | 'light';

export interface AuthUser {
  email: string;
  name: string;
  picture: string;
}

export interface AuthSessionResponse {
  authenticated: boolean;
  configured: boolean;
  user: AuthUser | null;
}

export interface AppInfo {
  name: string;
  version: string;
  schemaVersion: number;
  databasePath: string;
  theme: ThemeName;
}

export interface BusinessProfile {
  businessName: string;
  payeeName: string;
  upiId: string;
  qrImageDataUrl: string;
}

export type ClientStatus = 'active' | 'archived';
export type ClientStatusFilter = 'all' | ClientStatus | 'blocked';
export type UnblockPaymentMethod = 'upi' | 'cash' | 'bank_transfer' | 'other';

export interface Client {
  id: string;
  name: string;
  phone: string;
  status: string;
  isBlocked: boolean;
  blockedAt: string;
  blockReason: string;
  pendingObligationsCount?: number;
  pendingBalancePaise?: number;
  createdAt: string;
  updatedAt: string;
}

export interface BlockClientInput {
  reason?: string;
}

export interface UnblockClientPaymentInput {
  method: UnblockPaymentMethod;
  reference?: string;
  paidOn?: string;
  notes?: string;
}

export interface UnblockClientInput {
  payment?: UnblockClientPaymentInput;
}

export interface ExtendClientInput {
  newDueDate: string;
  reason?: string;
}

export interface UnblockClientResult {
  client: Client;
  transaction: Transaction | null;
}

export interface ExtendClientResult {
  client: Client;
  extensions: Extension[];
}

export interface ClientInput {
  name: string;
  phone: string;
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

export type ServiceStatus = 'active' | 'restricted' | 'inactive';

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

// --- PayVault v0.2.0 Service Catalog, Estimates & Payment Domain ---

export type PeriodType = 'one_time' | '1_month' | '3_months' | '6_months' | '1_year' | 'custom_days';

export type CatalogServiceStatus = 'active' | 'archived';

export interface CatalogService {
  id: string;
  name: string;
  defaultAmountPaise: number;
  status: CatalogServiceStatus;
  createdAt: string;
  updatedAt: string;
}

export interface CatalogServiceInput {
  name: string;
  defaultAmountPaise?: number;
}

export type EstimateStatus = 'draft' | 'sent' | 'approved' | 'declined';

export interface EstimateItem {
  id: string;
  estimateId: string;
  catalogServiceId: string | null;
  serviceName: string;
  amountPaise: number;
  sortOrder: number;
}

export interface EstimateItemInput {
  catalogServiceId?: string | null;
  serviceName: string;
  amountPaise: number;
}

export interface Estimate {
  id: string;
  estimateNumber: string;
  clientId: string | null;
  clientName: string;
  clientPhone: string;
  title: string;
  billingTerm: PeriodType;
  customDays: number | null;
  status: EstimateStatus;
  totalPaise: number;
  dueDate: string;
  notes: string;
  approvedAt: string;
  items: EstimateItem[];
  createdAt: string;
  updatedAt: string;
}

export interface EstimateInput {
  clientName: string;
  clientPhone?: string;
  title: string;
  billingTerm: PeriodType;
  customDays?: number | null;
  dueDate?: string;
  notes?: string;
  items: EstimateItemInput[];
}

export interface EstimatePage {
  items: Estimate[];
  total: number;
  limit: number;
  offset: number;
}

export type ObligationStatus = 'pending' | 'partial' | 'paid' | 'void';
export type ObligationFilter = 'all' | 'open' | 'overdue' | 'due_soon' | 'upcoming' | 'partial' | 'paid' | 'void';
export type PaymentMethod = 'cash' | 'bank_transfer' | 'upi' | 'card' | 'other';
export type TransactionStatus = 'recorded' | 'voided';

export interface ObligationBreakdownItem {
  serviceName: string;
  amountPaise: number;
}

/** @deprecated Legacy recurring API retained read/write for N-1 deprecation; UI removed in v0.2.0. */
export type BillingInterval =
  | 'one_time'
  | 'weekly'
  | 'monthly'
  | 'quarterly'
  | 'every_4_months'
  | 'yearly'
  | 'custom';

/** @deprecated Legacy recurring API retained for N-1 deprecation; UI removed in v0.2.0. */
export type AgreementStatus = 'active' | 'paused' | 'ended';

/** @deprecated Legacy recurring API retained for N-1 deprecation; UI removed in v0.2.0. */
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

/** @deprecated Legacy recurring API retained for N-1 deprecation; UI removed in v0.2.0. */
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

/** @deprecated Legacy recurring API retained for N-1 deprecation; UI removed in v0.2.0. */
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
  clientPhone: string;
  serviceId: string | null;
  serviceName: string;
  /** @deprecated Legacy FK retained for N-1 compatibility; always null for decoupled v0.2.0 payments. */
  agreementId: string | null;
  estimateId: string | null;
  estimateNumber: string;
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
  periodTags: string[];
  breakdown: ObligationBreakdownItem[];
  createdAt: string;
  updatedAt: string;
}

export interface ObligationItemInput {
  catalogServiceId?: string | null;
  serviceName: string;
  amountPaise: number;
}

export interface ObligationInput {
  clientId: string;
  serviceId?: string | null;
  estimateId?: string | null;
  title: string;
  amountPaise?: number;
  dueDate: string;
  periodTags?: string[];
  notes?: string;
  items: ObligationItemInput[];
}

export interface ObligationPage {
  items: Obligation[];
  total: number;
  limit: number;
  offset: number;
}

export interface PaymentAllocationInput {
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
  allocations: PaymentAllocationInput[];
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
  pendingEstimatesCount: number;
  overdueObligations: Obligation[];
  dueSoonObligations: Obligation[];
  recentTransactions: Transaction[];
  clientBalances: ClientBalanceSummary[];
}
