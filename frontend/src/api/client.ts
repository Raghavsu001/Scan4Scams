import axios, { AxiosError } from 'axios';

export const TOKEN_STORAGE_KEY = 'sentinelpay_access_token';
export const TOKEN_EXPIRY_KEY = 'sentinelpay_token_expires_at';

export class ApiError extends Error {
  public readonly status: number;
  public readonly code: string;
  public readonly requestId: string | null;

  constructor(message: string, status: number, code: string, requestId: string | null) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.requestId = requestId;
  }
}

type UnauthorizedHandler = () => void;
let unauthorizedHandler: UnauthorizedHandler | null = null;

export function registerUnauthorizedHandler(handler: UnauthorizedHandler | null): void {
  unauthorizedHandler = handler;
}

export const API_BASE_URL =
  import.meta.env.VITE_API_BASE_URL?.toString().trim() || 'http://localhost:8000';

export const apiClient = axios.create({
  baseURL: API_BASE_URL,
  timeout: 20_000,
  headers: {
    'Content-Type': 'application/json',
  },
});

apiClient.interceptors.request.use((config) => {
  const token = sessionStorage.getItem(TOKEN_STORAGE_KEY);
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

interface BackendErrorEnvelope {
  error?: {
    code?: string;
    message?: string;
    request_id?: string;
  };
  detail?: string;
}

apiClient.interceptors.response.use(
  (response) => response,
  (error: AxiosError<BackendErrorEnvelope>) => {
    const status = error.response?.status ?? 0;
    const headerReqId =
      (error.response?.headers?.['x-request-id'] as string | undefined) ?? null;
    const envelope = error.response?.data;
    const reqId = envelope?.error?.request_id ?? headerReqId;
    const code = envelope?.error?.code ?? (status ? `HTTP_${status}` : 'NETWORK_ERROR');
    const message =
      envelope?.error?.message ??
      envelope?.detail ??
      (status === 0
        ? 'Unable to reach SentinelPay API server. Check that the backend is running.'
        : 'Request failed.');

    const isLoginEndpoint = (error.config?.url ?? '').includes('/auth/login');
    if (status === 401 && !isLoginEndpoint) {
      sessionStorage.removeItem(TOKEN_STORAGE_KEY);
      sessionStorage.removeItem(TOKEN_EXPIRY_KEY);
      unauthorizedHandler?.();
    }

    return Promise.reject(new ApiError(message, status, code, reqId));
  },
);
