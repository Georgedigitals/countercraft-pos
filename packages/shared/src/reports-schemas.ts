import { z } from 'zod';
import { nonNegativeMinorUnitsSchema, uuidSchema } from './schemas.js';
import { pinSchema, recordStatusSchema } from './auth-schemas.js';
import type { CurrencyCode } from './currencies.js';
import type { PaymentMethod } from './sales.js';

export const refundItemRequestSchema = z.object({
  saleItemId: uuidSchema,
  productId: uuidSchema,
  quantity: z.number().int().positive(),
  movementId: uuidSchema.optional(),
});

export const createRefundRequestSchema = z.object({
  id: uuidSchema,
  originalSaleId: uuidSchema,
  reason: z.string().trim().min(3, 'Refund reason is required (min 3 characters)').max(240),
  returnToStock: z.boolean().default(false),
  managerOverridePin: pinSchema.optional(),
  items: z.array(refundItemRequestSchema).min(1).max(200),
  clientCreatedAt: z.string().datetime().optional(),
});

export type CreateRefundRequest = z.infer<typeof createRefundRequestSchema>;

export const createVoidRequestSchema = z.object({
  id: uuidSchema,
  reason: z.string().trim().min(3, 'Void reason is required').max(240),
  totalMinor: nonNegativeMinorUnitsSchema,
  itemsSummary: z.string().trim().max(400).default(''),
  clientCreatedAt: z.string().datetime().optional(),
});

export type CreateVoidRequest = z.infer<typeof createVoidRequestSchema>;

export const createCustomerRequestSchema = z.object({
  fullName: z.string().trim().min(2).max(120),
  phone: z.string().trim().max(40).default(''),
});

export const updateCustomerRequestSchema = z.object({
  fullName: z.string().trim().min(2).max(120).optional(),
  phone: z.string().trim().max(40).optional(),
  status: recordStatusSchema.optional(),
});

export interface SaleCorrectionItemDto {
  id: string;
  saleItemId: string | null;
  productId: string;
  productNameSnapshot: string;
  quantity: number;
  amountMinor: number;
  taxMinor: number;
  movementId: string | null;
}

export interface SaleCorrectionDto {
  id: string;
  shopId: string;
  type: 'refund' | 'void';
  originalSaleId: string | null;
  originalReceiptNumber: string | null;
  reason: string;
  returnToStock: boolean;
  refundTotalMinor: number;
  taxTotalMinor: number;
  requestedByName: string;
  approvedByName: string;
  clientCreatedAt: string;
  createdAt: string;
  items: SaleCorrectionItemDto[];
}

export interface CustomerDto {
  id: string;
  shopId: string;
  fullName: string;
  phone: string;
  loyaltyPoints: number;
  status: 'active' | 'inactive';
  createdAt: string;
}

export interface CustomerHistoryDto {
  customer: CustomerDto;
  sales: Array<{
    id: string;
    receiptNumber: string;
    grandTotalMinor: number;
    currency: CurrencyCode;
    createdAt: string;
  }>;
}

export interface SalesPeriodBucket {
  period: string;
  label: string;
  salesCount: number;
  grossSalesMinor: number;
  refundsTotalMinor: number;
  netSalesMinor: number;
}

export interface ShopReportDto {
  shopId: string;
  currency: CurrencyCode;
  from: string;
  to: string;
  generatedAt: string;
  unsyncedDevicesNotice: {
    hasWarning: boolean;
    activeDevicesCount: number;
    staleDevices: Array<{
      id: string;
      deviceCode: string;
      name: string;
      lastSeenAt: string | null;
    }>;
    message: string | null;
  };
  salesSummary: {
    salesCount: number;
    grossSalesMinor: number;
    refundsCount: number;
    refundsTotalMinor: number;
    netSalesMinor: number;
    netTaxMinor: number;
    discountsTotalMinor: number;
    voidsCount: number;
  };
  salesByProduct: Array<{
    productId: string;
    name: string;
    sku: string;
    quantitySold: number;
    quantityRefunded: number;
    netRevenueMinor: number;
  }>;
  salesByCategory: Array<{
    categoryName: string;
    netQuantity: number;
    netRevenueMinor: number;
  }>;
  hourlySales: Array<{
    hour: number;
    salesCount: number;
    grossSalesMinor: number;
  }>;
  salesByPeriod?: {
    daily: SalesPeriodBucket[];
    weekly: SalesPeriodBucket[];
    monthly: SalesPeriodBucket[];
    yearly: SalesPeriodBucket[];
  };
  paymentBreakdown: Array<{
    method: PaymentMethod;
    totalMinor: number;
    count: number;
  }>;
  taxSummary: Array<{
    taxRateBps: number;
    taxableNetMinor: number;
    taxCollectedMinor: number;
  }>;
  stockValuation: {
    totalUnits: number;
    totalCostMinor: number;
    totalRetailMinor: number;
  };
  lowStockItems: Array<{
    productId: string;
    name: string;
    sku: string;
    currentStock: number;
    threshold: number;
  }>;
  slowMovers: Array<{
    productId: string;
    name: string;
    sku: string;
    currentStock: number;
    unitsSoldInPeriod: number;
  }>;
  shiftVariance: Array<{
    shiftId: string;
    userName: string;
    status: 'open' | 'closed';
    expectedCashMinor: number;
    countedCashMinor: number | null;
    varianceMinor: number | null;
    openedAt: string;
    closedAt: string | null;
  }>;
}

export interface DashboardTransactionItem {
  id: string;
  kind: 'sale' | 'refund';
  reference: string;
  cashierName: string;
  amountMinor: number;
  createdAt: string;
}

export interface DashboardDto {
  shopId: string;
  currency: CurrencyCode;
  todayNetSalesMinor: number;
  todaySalesCount: number;
  yesterdayNetSalesMinor: number;
  yesterdaySalesCount: number;
  periodTotals?: {
    weekNetSalesMinor: number;
    weekSalesCount: number;
    monthNetSalesMinor: number;
    monthSalesCount: number;
    yearNetSalesMinor: number;
    yearSalesCount: number;
  };
  recentDailySales?: SalesPeriodBucket[];
  topProducts: Array<{
    productId: string;
    name: string;
    sku: string;
    quantitySold: number;
    revenueMinor: number;
  }>;
  lowStockAlerts: Array<{
    productId: string;
    name: string;
    sku: string;
    currentStock: number;
  }>;
  openNegativeStockCount: number;
  unsyncedDevicesWarning: string | null;
  todayTransactions: DashboardTransactionItem[];
  yesterdayTransactions: DashboardTransactionItem[];
}
