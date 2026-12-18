import { apiClient } from '@/api/client';
import type {
  AdminActionResponse,
  ApiLogItem,
  AuditLogItem,
  BatchCreateResponse,
  CaseDetail,
  CaseListItem,
  CaseStatus,
  CustomerSnapshot,
  Decision,
  LoginResponse,
  MetricsResponse,
  NoteItem,
  PaginatedResponse,
  ProposedRulePatch,
  ReasonTag,
  Role,
  RuleItem,
  SimulateRulesResponse,
  TagItem,
  TransactionDetail,
  TransactionListItem,
  User,
} from '@/types/api';

export const authApi = {
  async login(username: string, password: string): Promise<LoginResponse> {
    const { data } = await apiClient.post<LoginResponse>('/auth/login', { username, password });
    return data;
  },
  async signup(payload: {
    username: string;
    full_name: string;
    email: string;
    password: string;
    role: 'VIEWER' | 'ANALYST';
  }): Promise<LoginResponse> {
    const { data } = await apiClient.post<LoginResponse>('/auth/signup', payload);
    return data;
  },
  async forgotPassword(identifier: string): Promise<{
    status: string;
    message: string;
    expires_in_minutes: number;
    dev_reset_token: string | null;
  }> {
    const { data } = await apiClient.post<{
      status: string;
      message: string;
      expires_in_minutes: number;
      dev_reset_token: string | null;
    }>('/auth/forgot-password', { identifier });
    return data;
  },
  async resetPassword(token: string, new_password: string): Promise<{ status: string; message: string }> {
    const { data } = await apiClient.post<{ status: string; message: string }>('/auth/reset-password', {
      token,
      new_password,
    });
    return data;
  },
  async logout(): Promise<void> {
    await apiClient.post('/auth/logout');
  },
  async me(): Promise<User> {
    const { data } = await apiClient.get<User>('/auth/me');
    return data;
  },
  async changePassword(current_password: string, new_password: string): Promise<void> {
    await apiClient.post('/auth/change-password', { current_password, new_password });
  },
};

export interface TransactionFilters {
  status?: string;
  risk_tier?: string;
  customer_id?: number;
  date_from?: string;
  date_to?: string;
  min_amount_paise?: number;
  max_amount_paise?: number;
  search?: string;
  sort_by?: string;
  sort_dir?: 'asc' | 'desc';
  page?: number;
  page_size?: number;
}

export const transactionsApi = {
  async list(filters: TransactionFilters): Promise<PaginatedResponse<TransactionListItem>> {
    const { data } = await apiClient.get<PaginatedResponse<TransactionListItem>>('/transactions', {
      params: filters,
    });
    return data;
  },
  async detail(id: number): Promise<TransactionDetail> {
    const { data } = await apiClient.get<TransactionDetail>(`/transactions/${id}`);
    return data;
  },
  async decide(id: number, decision: Decision, note?: string): Promise<TransactionListItem> {
    const { data } = await apiClient.post<TransactionListItem>(`/transactions/${id}/decision`, {
      decision,
      note: note ?? null,
    });
    return data;
  },
  async addNote(id: number, body: string): Promise<NoteItem> {
    const { data } = await apiClient.post<NoteItem>(`/transactions/${id}/notes`, { body });
    return data;
  },
  async addTag(id: number, tag: ReasonTag): Promise<TagItem> {
    const { data } = await apiClient.post<TagItem>(`/transactions/${id}/tags`, { tag });
    return data;
  },
  async removeTag(id: number, tag: ReasonTag): Promise<void> {
    await apiClient.delete(`/transactions/${id}/tags/${tag}`);
  },
  async create(payload: {
    txn_ref?: string;
    customer_id?: number;
    customer_code?: string;
    amount_paise: number;
    currency?: string;
    merchant_name: string;
    merchant_category: string;
    channel: string;
    device_id: string;
    ip_address: string;
    city: string;
    country: string;
    txn_time?: string;
  }): Promise<TransactionListItem> {
    const { data } = await apiClient.post<TransactionListItem>('/transactions', payload);
    return data;
  },
  async uploadCsv(file: File): Promise<BatchCreateResponse> {
    const formData = new FormData();
    formData.append('file', file);
    const { data } = await apiClient.post<BatchCreateResponse>('/transactions/batch', formData, {
      headers: { 'Content-Type': 'multipart/form-data' },
    });
    return data;
  },
  async createBatch(
    transactions: Array<{
      customer_code?: string;
      customer_id?: number;
      amount_paise: number;
      merchant_name: string;
      merchant_category: string;
      channel: string;
      device_id: string;
      ip_address: string;
      city: string;
      country: string;
      txn_time?: string;
    }>,
  ): Promise<BatchCreateResponse> {
    const { data } = await apiClient.post<BatchCreateResponse>('/transactions/batch', transactions);
    return data;
  },
  async listCustomers(): Promise<CustomerSnapshot[]> {
    const { data } = await apiClient.get<CustomerSnapshot[]>('/customers');
    return data;
  },
};

export interface CaseFilters {
  status?: string;
  severity?: string;
  assigned_to?: number;
  search?: string;
  page?: number;
  page_size?: number;
}

export const casesApi = {
  async list(filters: CaseFilters): Promise<PaginatedResponse<CaseListItem>> {
    const { data } = await apiClient.get<PaginatedResponse<CaseListItem>>('/cases', {
      params: filters,
    });
    return data;
  },
  async detail(id: number): Promise<CaseDetail> {
    const { data } = await apiClient.get<CaseDetail>(`/cases/${id}`);
    return data;
  },
  async update(
    id: number,
    payload: { assigned_to?: number | null; unassign?: boolean; status?: CaseStatus; note?: string },
  ): Promise<CaseListItem> {
    const { data } = await apiClient.patch<CaseListItem>(`/cases/${id}`, payload);
    return data;
  },
  async addNote(id: number, body: string): Promise<NoteItem> {
    const { data } = await apiClient.post<NoteItem>(`/cases/${id}/notes`, { body });
    return data;
  },
};

export const rulesApi = {
  async list(): Promise<RuleItem[]> {
    const { data } = await apiClient.get<RuleItem[]>('/rules');
    return data;
  },
  async update(
    id: number,
    payload: {
      threshold_value: number | null;
      point_weight: number;
      params: Record<string, unknown>;
      enabled: boolean;
      change_note: string;
    },
  ): Promise<RuleItem> {
    const { data } = await apiClient.put<RuleItem>(`/rules/${id}`, payload);
    return data;
  },
  async simulate(rules: ProposedRulePatch[]): Promise<SimulateRulesResponse> {
    const { data } = await apiClient.post<SimulateRulesResponse>('/rules/simulate', { rules });
    return data;
  },
};

export interface AuditFilters {
  event_type?: string;
  actor_id?: number;
  entity_type?: string;
  date_from?: string;
  date_to?: string;
  request_id?: string;
  page?: number;
  page_size?: number;
}

export const auditApi = {
  async list(filters: AuditFilters): Promise<PaginatedResponse<AuditLogItem>> {
    const { data } = await apiClient.get<PaginatedResponse<AuditLogItem>>('/audit-logs', {
      params: filters,
    });
    return data;
  },
};

export const metricsApi = {
  async get(): Promise<MetricsResponse> {
    const { data } = await apiClient.get<MetricsResponse>('/metrics');
    return data;
  },
};

export const usersApi = {
  async list(): Promise<User[]> {
    const { data } = await apiClient.get<User[]>('/users');
    return data;
  },
  async create(payload: {
    username: string;
    full_name: string;
    email: string;
    role: Role;
    password: string;
  }): Promise<User> {
    const { data } = await apiClient.post<User>('/users', payload);
    return data;
  },
  async update(
    id: number,
    payload: { full_name?: string; role?: Role; is_active?: boolean; reset_password?: string },
  ): Promise<User> {
    const { data } = await apiClient.patch<User>(`/users/${id}`, payload);
    return data;
  },
};

export interface ApiLogFilters {
  path?: string;
  status_code?: number;
  min_status?: number;
  user_id?: number;
  date_from?: string;
  date_to?: string;
  request_id?: string;
  page?: number;
  page_size?: number;
}

export const adminApi = {
  async listApiLogs(filters: ApiLogFilters): Promise<PaginatedResponse<ApiLogItem>> {
    const { data } = await apiClient.get<PaginatedResponse<ApiLogItem>>('/admin/api-logs', {
      params: filters,
    });
    return data;
  },
  async getApiLog(requestId: string): Promise<ApiLogItem> {
    const { data } = await apiClient.get<ApiLogItem>(`/admin/api-logs/${requestId}`);
    return data;
  },
  async seed(): Promise<AdminActionResponse> {
    const { data } = await apiClient.post<AdminActionResponse>('/admin/seed');
    return data;
  },
  async reset(): Promise<AdminActionResponse> {
    const { data } = await apiClient.post<AdminActionResponse>('/admin/reset', {
      confirm: 'RESET',
    });
    return data;
  },
};

export const exportApi = {
  async downloadTransactionsCsv(filters: TransactionFilters): Promise<void> {
    const response = await apiClient.get('/export/transactions.csv', {
      params: filters,
      responseType: 'blob',
    });
    triggerBlobDownload(response.data as Blob, 'sentinelpay-transactions.csv');
  },
  async downloadAuditLogsCsv(filters: AuditFilters): Promise<void> {
    const response = await apiClient.get('/export/audit-logs.csv', {
      params: filters,
      responseType: 'blob',
    });
    triggerBlobDownload(response.data as Blob, 'sentinelpay-audit-logs.csv');
  },
};

function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}
