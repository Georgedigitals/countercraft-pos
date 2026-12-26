import type {
  AuditLogEntryDto,
  AuthSessionResponse,
  BillingStatusDto,
  BillingStatusResponse,
  CategoryDto,
  CsvParseResult,
  CustomerDto,
  CustomerHistoryDto,
  DashboardDto,
  ExpiringBatchDto,
  NegativeStockReviewDto,
  OfflineCacheBundleDto,
  OwnerDashboardResponse,
  ProductDto,
  PurchaseOrderDto,
  QuarantinedSaleDto,
  RecoveryExportBundle,
  RegisteredDeviceDto,
  SaleCorrectionDto,
  SaleDto,
  ShiftDto,
  ShopReportDto,
  ShopSettingsDto,
  StaffMemberDto,
  StockMovementDto,
  StockTransferDto,
  SupplierDto,
  SyncOutboxItem,
  SyncPullResponse,
  SyncPushResponse,
} from '@pos/shared';

const API_BASE =
  (import.meta.env.VITE_API_BASE_URL as string | undefined)?.replace(/\/$/, '') ??
  (import.meta.env.PROD ? '' : 'http://localhost:3001');

export class ApiError extends Error {
  status: number;
  code: 'network' | 'http';
  details?: unknown;

  constructor(
    message: string,
    status: number,
    code: 'network' | 'http' = 'http',
    details?: unknown,
  ) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

let tokenRefresher: (() => Promise<string | null>) | null = null;
let inflightRefresh: Promise<string | null> | null = null;

export function setApiTokenRefresher(fn: (() => Promise<string | null>) | null): void {
  tokenRefresher = fn;
}

async function getRefreshedToken(): Promise<string | null> {
  if (!tokenRefresher) return null;
  if (!inflightRefresh) {
    inflightRefresh = tokenRefresher().finally(() => {
      inflightRefresh = null;
    });
  }
  return inflightRefresh;
}

export async function apiFetch<T>(
  path: string,
  options: {
    method?: string;
    body?: unknown;
    token?: string | null;
    headers?: Record<string, string>;
    _retried?: boolean;
  } = {},
): Promise<T> {
  const headers: Record<string, string> = {
    ...(options.headers ?? {}),
  };
  if (options.body !== undefined) {
    headers['content-type'] = 'application/json';
  }
  if (options.token) {
    headers.authorization = `Bearer ${options.token}`;
  }

  let res: Response;
  try {
    res = await fetch(`${API_BASE}${path}`, {
      method: options.method ?? 'GET',
      credentials: 'include',
      headers,
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
    });
  } catch {
    throw new ApiError('Unable to reach server. Working offline.', 0, 'network');
  }

  // Transparently refresh expired access token once on 401 and retry the request
  if (
    res.status === 401 &&
    options.token &&
    !options._retried &&
    !path.startsWith('/api/auth/refresh') &&
    !path.startsWith('/api/auth/login') &&
    !path.startsWith('/api/auth/pin-login')
  ) {
    const freshToken = await getRefreshedToken();
    if (freshToken) {
      return apiFetch<T>(path, { ...options, token: freshToken, _retried: true });
    }
  }

  if (res.status === 204) {
    return undefined as T;
  }

  const data = (await res.json().catch(() => ({}))) as { error?: string; details?: unknown };
  if (!res.ok) {
    throw new ApiError(
      data.error ?? `Request failed (${res.status})`,
      res.status,
      'http',
      data.details,
    );
  }
  return data as T;
}

export const api = {
  bootstrapStatus: () => apiFetch<{ initialized: boolean }>('/api/auth/bootstrap-status'),
  setup: (body: Record<string, unknown>) =>
    apiFetch<AuthSessionResponse>('/api/auth/setup', { method: 'POST', body }),
  registerTrial: (body: Record<string, unknown>) =>
    apiFetch<AuthSessionResponse>('/api/auth/register', { method: 'POST', body }),
  login: (body: { email: string; password: string }) =>
    apiFetch<AuthSessionResponse>('/api/auth/login', { method: 'POST', body }),
  pinLogin: (body: { deviceId: string; deviceSecret: string; pin: string }) =>
    apiFetch<AuthSessionResponse>('/api/auth/pin-login', { method: 'POST', body }),
  refresh: (refreshToken: string) =>
    apiFetch<AuthSessionResponse>('/api/auth/refresh', { method: 'POST', body: { refreshToken } }),
  logout: (refreshToken: string) =>
    apiFetch<void>('/api/auth/logout', { method: 'POST', body: { refreshToken } }),
  me: (token: string) =>
    apiFetch<{ user: AuthSessionResponse['user']; shops: ShopSettingsDto[] }>('/api/auth/me', {
      token,
    }),
  offlineCacheBundle: (deviceId: string, deviceSecret: string) =>
    apiFetch<OfflineCacheBundleDto>('/api/auth/offline-cache-bundle', {
      headers: { 'x-device-id': deviceId, 'x-device-secret': deviceSecret },
    }),
  getBillingStatus: (token: string) =>
    apiFetch<BillingStatusResponse>('/api/billing/status', { token }),
  initializePaystack: (token: string, body: { plan: string; callbackUrl?: string }) =>
    apiFetch<{ authorizationUrl: string; accessCode: string; reference: string }>(
      '/api/billing/paystack/initialize',
      { method: 'POST', token, body },
    ),
  verifyPaystack: (token: string, reference: string) =>
    apiFetch<{ verified: boolean; billing?: BillingStatusDto }>('/api/billing/paystack/verify', {
      method: 'POST',
      token,
      body: { reference },
    }),
  createShop: (token: string, body: Record<string, unknown>) =>
    apiFetch<{ shop: ShopSettingsDto }>('/api/shops', { method: 'POST', token, body }),
  updateShopSettings: (token: string, shopId: string, body: Record<string, unknown>) =>
    apiFetch<{ settings: ShopSettingsDto }>(`/api/shops/${shopId}/settings`, {
      method: 'PATCH',
      token,
      body,
    }),
  listStaff: (token: string, shopId: string) =>
    apiFetch<{ staff: StaffMemberDto[] }>(`/api/shops/${shopId}/staff`, { token }),
  createStaff: (token: string, shopId: string, body: Record<string, unknown>) =>
    apiFetch<{ staffMember: StaffMemberDto }>(`/api/shops/${shopId}/staff`, {
      method: 'POST',
      token,
      body,
    }),
  updateStaff: (token: string, shopId: string, userId: string, body: Record<string, unknown>) =>
    apiFetch<{ staffMember: StaffMemberDto }>(`/api/shops/${shopId}/staff/${userId}`, {
      method: 'PATCH',
      token,
      body,
    }),
  listDevices: (token: string, shopId: string) =>
    apiFetch<{ devices: RegisteredDeviceDto[] }>(`/api/shops/${shopId}/devices`, { token }),
  registerDevice: (token: string, shopId: string, body: { name: string; deviceCode: string }) =>
    apiFetch<{ device: RegisteredDeviceDto; deviceSecret: string }>(
      `/api/shops/${shopId}/devices`,
      {
        method: 'POST',
        token,
        body,
      },
    ),
  updateDevice: (
    token: string,
    shopId: string,
    deviceId: string,
    body: { name?: string; status?: 'active' | 'revoked' },
  ) =>
    apiFetch<{ device: RegisteredDeviceDto; deviceSecret?: string }>(
      `/api/shops/${shopId}/devices/${deviceId}`,
      {
        method: 'PATCH',
        token,
        body,
      },
    ),
  listCategories: (token: string, shopId: string) =>
    apiFetch<{ categories: CategoryDto[] }>(`/api/shops/${shopId}/categories`, { token }),
  createCategory: (token: string, shopId: string, body: { name: string; colorTone: string }) =>
    apiFetch<{ category: CategoryDto }>(`/api/shops/${shopId}/categories`, {
      method: 'POST',
      token,
      body,
    }),
  listProducts: (
    token: string,
    shopId: string,
    params?: {
      search?: string;
      categoryId?: string;
      stockStatus?: string;
      includeInactive?: boolean;
    },
  ) => {
    const qs = new URLSearchParams();
    if (params?.search) qs.set('search', params.search);
    if (params?.categoryId) qs.set('categoryId', params.categoryId);
    if (params?.stockStatus) qs.set('stockStatus', params.stockStatus);
    if (params?.includeInactive) qs.set('includeInactive', 'true');
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return apiFetch<{ products: ProductDto[] }>(`/api/shops/${shopId}/products${suffix}`, {
      token,
    });
  },
  createProduct: (token: string, shopId: string, body: Record<string, unknown>) =>
    apiFetch<{ product: ProductDto }>(`/api/shops/${shopId}/products`, {
      method: 'POST',
      token,
      body,
    }),
  updateProduct: (
    token: string,
    shopId: string,
    productId: string,
    body: Record<string, unknown>,
  ) =>
    apiFetch<{ product: ProductDto }>(`/api/shops/${shopId}/products/${productId}`, {
      method: 'PATCH',
      token,
      body,
    }),
  seedCatalogue: (token: string, shopId: string) =>
    apiFetch<{ categoriesCreated: number; productsCreated: number; movementsCreated: number }>(
      `/api/shops/${shopId}/catalogue/seed`,
      { method: 'POST', token },
    ),
  previewCsvImport: (token: string, shopId: string, csvText: string) =>
    apiFetch<CsvParseResult>(`/api/shops/${shopId}/products/import/preview`, {
      method: 'POST',
      token,
      body: { csvText },
    }),
  confirmCsvImport: (token: string, shopId: string, csvText: string) =>
    apiFetch<{ importedCount: number; movementsCount: number }>(
      `/api/shops/${shopId}/products/import`,
      { method: 'POST', token, body: { csvText } },
    ),
  exportProductsCsvUrl: (shopId: string) => `${API_BASE}/api/shops/${shopId}/products/export.csv`,
  listStockMovements: (token: string, shopId: string, productId?: string) => {
    const qs = productId ? `?productId=${encodeURIComponent(productId)}` : '';
    return apiFetch<{ movements: StockMovementDto[] }>(
      `/api/shops/${shopId}/stock/movements${qs}`,
      { token },
    );
  },
  receiveStock: (
    token: string,
    shopId: string,
    body: {
      reason: string;
      items: Array<{
        movementId?: string;
        productId: string;
        quantity: number;
        quantityMilli?: number;
        batchCode?: string;
        expiresAt?: string | null;
      }>;
    },
  ) =>
    apiFetch<{ recordedMovementIds: string[] }>(`/api/shops/${shopId}/stock/receive`, {
      method: 'POST',
      token,
      body,
    }),
  adjustStock: (
    token: string,
    shopId: string,
    body: { movementId?: string; productId: string; quantityDelta: number; reason: string },
  ) =>
    apiFetch<{
      movementId: string;
      productId: string;
      currentStock: number;
      flaggedNegativeStock: boolean;
    }>(`/api/shops/${shopId}/stock/adjust`, { method: 'POST', token, body }),
  submitStocktake: (
    token: string,
    shopId: string,
    body: { reason: string; items: Array<{ productId: string; countedQuantity: number }> },
  ) =>
    apiFetch<{ adjustments: Array<{ productId: string; delta: number }> }>(
      `/api/shops/${shopId}/stock/stocktake`,
      { method: 'POST', token, body },
    ),
  createSale: (token: string, shopId: string, body: Record<string, unknown>) =>
    apiFetch<{ sale: SaleDto; deduplicated?: boolean }>(`/api/shops/${shopId}/sales`, {
      method: 'POST',
      token,
      body,
    }),
  listSales: (token: string, shopId: string, limit = 25) =>
    apiFetch<{ sales: SaleDto[] }>(`/api/shops/${shopId}/sales?limit=${limit}`, { token }),
  logReprint: (
    token: string,
    shopId: string,
    saleId: string,
    body: { paperWidthMm: 58 | 80; channel: 'print' | 'text' | 'pdf' },
  ) =>
    apiFetch<{ reprintCount: number }>(`/api/shops/${shopId}/sales/${saleId}/reprint`, {
      method: 'POST',
      token,
      body,
    }),
  currentShift: (token: string, shopId: string) =>
    apiFetch<{ shift: ShiftDto | null }>(`/api/shops/${shopId}/shifts/current`, { token }),
  listShifts: (token: string, shopId: string) =>
    apiFetch<{ shifts: ShiftDto[] }>(`/api/shops/${shopId}/shifts`, { token }),
  openShift: (token: string, shopId: string, body: { openingFloatMinor: number; notes?: string }) =>
    apiFetch<{ shift: ShiftDto }>(`/api/shops/${shopId}/shifts/open`, {
      method: 'POST',
      token,
      body,
    }),
  closeShift: (
    token: string,
    shopId: string,
    shiftId: string,
    body: { countedCashMinor: number; notes?: string },
  ) =>
    apiFetch<{ shift: ShiftDto }>(`/api/shops/${shopId}/shifts/${shiftId}/close`, {
      method: 'POST',
      token,
      body,
    }),
  syncPush: (
    token: string,
    shopId: string,
    body: { deviceId: string | null; items: SyncOutboxItem[] },
  ) =>
    apiFetch<SyncPushResponse>(`/api/shops/${shopId}/sync/push`, {
      method: 'POST',
      token,
      body,
    }),
  syncPull: (token: string, shopId: string, cursor?: string | null) => {
    const qs = cursor ? `?cursor=${encodeURIComponent(cursor)}` : '';
    return apiFetch<SyncPullResponse>(`/api/shops/${shopId}/sync/pull${qs}`, { token });
  },
  listQuarantined: (token: string, shopId: string) =>
    apiFetch<{ quarantined: QuarantinedSaleDto[] }>(`/api/shops/${shopId}/sync/quarantine`, {
      token,
    }),
  listNegativeStockReviews: (token: string, shopId: string) =>
    apiFetch<{ reviews: NegativeStockReviewDto[] }>(
      `/api/shops/${shopId}/reviews/negative-stock?status=open`,
      { token },
    ),
  resolveNegativeStockReview: (
    token: string,
    shopId: string,
    reviewId: string,
    resolutionNote: string,
  ) =>
    apiFetch<{ resolved: boolean }>(
      `/api/shops/${shopId}/reviews/negative-stock/${reviewId}/resolve`,
      { method: 'POST', token, body: { resolutionNote } },
    ),
  listTransfers: (token: string) =>
    apiFetch<{ transfers: StockTransferDto[] }>('/api/transfers', { token }),
  createTransfer: (
    token: string,
    body: {
      fromShopId: string;
      toShopId: string;
      productId: string;
      quantity: number;
      notes: string;
    },
  ) =>
    apiFetch<{ transferId: string; status: string }>('/api/transfers', {
      method: 'POST',
      token,
      body,
    }),
  receiveTransfer: (token: string, transferId: string) =>
    apiFetch<{ status: string }>(`/api/transfers/${transferId}/receive`, { method: 'POST', token }),
  cancelTransfer: (token: string, transferId: string) =>
    apiFetch<{ status: string }>(`/api/transfers/${transferId}/cancel`, { method: 'POST', token }),
  eventsStreamUrl: (shopId: string, token: string) =>
    `${API_BASE}/api/shops/${shopId}/events?token=${encodeURIComponent(token)}`,
  getDashboard: (token: string, shopId: string) =>
    apiFetch<{ dashboard: DashboardDto }>(`/api/shops/${shopId}/dashboard`, { token }),
  getReports: (
    token: string,
    shopId: string,
    params?: { from?: string; to?: string; cashierId?: string },
  ) => {
    const qs = new URLSearchParams();
    if (params?.from) qs.set('from', params.from);
    if (params?.to) qs.set('to', params.to);
    if (params?.cashierId) qs.set('cashierId', params.cashierId);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return apiFetch<{ report: ShopReportDto }>(`/api/shops/${shopId}/reports${suffix}`, { token });
  },
  exportReportsCsvUrl: (shopId: string, from?: string, to?: string) => {
    const qs = new URLSearchParams();
    if (from) qs.set('from', from);
    if (to) qs.set('to', to);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return `${API_BASE}/api/shops/${shopId}/reports/export.csv${suffix}`;
  },
  listCustomers: (token: string, shopId: string) =>
    apiFetch<{ customers: CustomerDto[] }>(`/api/shops/${shopId}/customers`, { token }),
  createCustomer: (token: string, shopId: string, body: { fullName: string; phone: string }) =>
    apiFetch<{ customer: CustomerDto }>(`/api/shops/${shopId}/customers`, {
      method: 'POST',
      token,
      body,
    }),
  getCustomerHistory: (token: string, shopId: string, customerId: string) =>
    apiFetch<CustomerHistoryDto>(`/api/shops/${shopId}/customers/${customerId}/history`, { token }),
  listCorrections: (token: string, shopId: string) =>
    apiFetch<{ corrections: SaleCorrectionDto[] }>(`/api/shops/${shopId}/corrections`, { token }),
  listAuditLogs: (token: string, shopId: string) =>
    apiFetch<{ auditLogs: AuditLogEntryDto[] }>(`/api/shops/${shopId}/audit-logs`, { token }),
  redactCustomer: (token: string, shopId: string, customerId: string) =>
    apiFetch<{ redacted: boolean }>(`/api/shops/${shopId}/customers/${customerId}/redact`, {
      method: 'POST',
      token,
    }),
  fullShopExportCsvUrl: (shopId: string) => `${API_BASE}/api/shops/${shopId}/export/full-csv`,
  importRecoveryBundle: (token: string, shopId: string, bundle: RecoveryExportBundle) =>
    apiFetch<{ importedItems: number; results: unknown[] }>(
      `/api/shops/${shopId}/sync/recovery-import`,
      { method: 'POST', token, body: bundle },
    ),

  // Wave C: Consolidated Owner Dashboard, Suppliers, Purchase Orders & Expiring Batches
  getOwnerDashboard: (token: string) =>
    apiFetch<OwnerDashboardResponse>('/api/owner/dashboard', { token }),
  listSuppliers: (token: string, shopId: string) =>
    apiFetch<{ suppliers: SupplierDto[] }>(`/api/shops/${shopId}/suppliers`, { token }),
  createSupplier: (
    token: string,
    shopId: string,
    body: { name: string; contactName?: string; phone?: string; email?: string; notes?: string },
  ) =>
    apiFetch<{ supplier: SupplierDto }>(`/api/shops/${shopId}/suppliers`, {
      method: 'POST',
      token,
      body,
    }),
  updateSupplier: (
    token: string,
    shopId: string,
    supplierId: string,
    body: {
      name?: string;
      contactName?: string;
      phone?: string;
      email?: string;
      notes?: string;
      status?: 'active' | 'inactive';
    },
  ) =>
    apiFetch<{ supplier: SupplierDto }>(`/api/shops/${shopId}/suppliers/${supplierId}`, {
      method: 'PATCH',
      token,
      body,
    }),
  listPurchaseOrders: (token: string, shopId: string) =>
    apiFetch<{ purchaseOrders: PurchaseOrderDto[] }>(`/api/shops/${shopId}/purchase-orders`, {
      token,
    }),
  createPurchaseOrder: (
    token: string,
    shopId: string,
    body: {
      supplierId: string;
      expectedAt?: string | null;
      notes?: string;
      items: Array<{ productId: string; orderedQtyMilli: number; unitCostMinor: number }>;
    },
  ) =>
    apiFetch<{ purchaseOrder: PurchaseOrderDto }>(`/api/shops/${shopId}/purchase-orders`, {
      method: 'POST',
      token,
      body,
    }),
  receivePurchaseOrder: (
    token: string,
    shopId: string,
    poId: string,
    body: {
      items: Array<{
        poItemId: string;
        receiveQtyMilli: number;
        batchCode?: string;
        expiresAt?: string | null;
      }>;
      note?: string;
    },
  ) =>
    apiFetch<{ purchaseOrder: PurchaseOrderDto; recordedMovementIds: string[] }>(
      `/api/shops/${shopId}/purchase-orders/${poId}/receive`,
      { method: 'POST', token, body },
    ),
  cancelPurchaseOrder: (token: string, shopId: string, poId: string) =>
    apiFetch<{ purchaseOrder: PurchaseOrderDto }>(
      `/api/shops/${shopId}/purchase-orders/${poId}/cancel`,
      { method: 'POST', token, body: {} },
    ),
  listExpiringBatches: (token: string, shopId: string, days = 30) =>
    apiFetch<{ batches: ExpiringBatchDto[] }>(`/api/shops/${shopId}/stock/expiring?days=${days}`, {
      token,
    }),
  accountingJournalCsvUrl: (shopId: string, from: string, to: string) =>
    `${API_BASE}/api/shops/${shopId}/reports/accounting-journal.csv?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`,
};
