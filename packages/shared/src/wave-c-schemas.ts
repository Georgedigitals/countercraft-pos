import { z } from 'zod';
import type { CurrencyCode } from './currencies.js';

export interface OwnerDashboardShopSummaryDto {
  shopId: string;
  shopName: string;
  currency: CurrencyCode;
  todayNetSalesMinor: number;
  yesterdayNetSalesMinor: number;
  todaySalesCount: number;
  todayRefundsMinor: number;
  lowStockCount: number;
  openNegativeStockCount: number;
}

export interface OwnerDashboardCurrencyGroupDto {
  currency: CurrencyCode;
  todayNetSalesMinor: number;
  yesterdayNetSalesMinor: number;
  todaySalesCount: number;
  todayRefundsMinor: number;
}

export interface OwnerDashboardResponse {
  organisationId: string;
  shopCount: number;
  totalLowStockCount: number;
  totalOpenNegativeStockCount: number;
  totalsByCurrency: OwnerDashboardCurrencyGroupDto[];
  shops: OwnerDashboardShopSummaryDto[];
}

export interface SupplierDto {
  id: string;
  shopId: string;
  name: string;
  contactName: string;
  phone: string;
  email: string;
  notes: string;
  status: 'active' | 'inactive';
  createdAt: string;
  updatedAt: string;
}

export const createSupplierSchema = z.object({
  name: z.string().trim().min(2).max(120),
  contactName: z.string().trim().max(120).optional().default(''),
  phone: z.string().trim().max(40).optional().default(''),
  email: z.string().trim().max(120).optional().default(''),
  notes: z.string().trim().max(400).optional().default(''),
});

export const updateSupplierSchema = z.object({
  name: z.string().trim().min(2).max(120).optional(),
  contactName: z.string().trim().max(120).optional(),
  phone: z.string().trim().max(40).optional(),
  email: z.string().trim().max(120).optional(),
  notes: z.string().trim().max(400).optional(),
  status: z.enum(['active', 'inactive']).optional(),
});

export type PurchaseOrderStatus =
  'draft' | 'ordered' | 'partially_received' | 'received' | 'cancelled';

export interface PurchaseOrderItemDto {
  id: string;
  productId: string;
  productName: string;
  sku: string;
  unit: string;
  orderedQtyMilli: number;
  receivedQtyMilli: number;
  unitCostMinor: number;
}

export interface PurchaseOrderDto {
  id: string;
  shopId: string;
  supplierId: string;
  supplierName: string;
  poNumber: string;
  status: PurchaseOrderStatus;
  expectedAt: string | null;
  notes: string;
  totalCostMinor: number;
  items: PurchaseOrderItemDto[];
  createdAt: string;
  updatedAt: string;
}

export const createPurchaseOrderSchema = z.object({
  supplierId: z.string().uuid(),
  expectedAt: z.string().datetime().nullable().optional(),
  notes: z.string().trim().max(400).optional().default(''),
  items: z
    .array(
      z.object({
        productId: z.string().uuid(),
        orderedQtyMilli: z.number().int().positive(),
        unitCostMinor: z.number().int().min(0),
      }),
    )
    .min(1),
});

export const receivePurchaseOrderSchema = z.object({
  items: z
    .array(
      z.object({
        poItemId: z.string().uuid(),
        receiveQtyMilli: z.number().int().positive(),
        batchCode: z.string().trim().max(64).optional(),
        expiresAt: z.string().datetime().nullable().optional(),
      }),
    )
    .min(1),
  note: z.string().trim().max(300).optional(),
});

export interface ExpiringBatchDto {
  movementId: string;
  productId: string;
  productName: string;
  sku: string;
  unit: string;
  batchCode: string;
  expiresAt: string;
  quantityReceivedMilli: number;
  daysUntilExpiry: number;
  isExpired: boolean;
}
