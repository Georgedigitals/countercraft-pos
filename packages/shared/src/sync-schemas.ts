import { z } from 'zod';
import { nonNegativeMinorUnitsSchema, uuidSchema } from './schemas.js';
import { createSalePaymentSchema } from './sales-schemas.js';
import {
  createRefundRequestSchema,
  createVoidRequestSchema,
  type CustomerDto,
} from './reports-schemas.js';
import type { CategoryDto, ProductDto } from './catalogue-schemas.js';
import type { ShopSettingsDto } from './auth-schemas.js';

export const syncSaleLineSchema = z.object({
  movementId: uuidSchema,
  productId: uuidSchema,
  variantLabel: z.string().trim().max(60).nullable().optional(),
  quantity: z.number().int().positive(),
  quantityMilli: z.number().int().positive().optional(),
  lineDiscountMinor: nonNegativeMinorUnitsSchema.default(0),
  note: z.string().trim().max(160).nullable().optional(),
});

export const syncSalePayloadSchema = z.object({
  id: uuidSchema,
  receiptNumber: z.string().trim().min(1).max(60).optional(),
  shiftId: uuidSchema.nullable().optional(),
  customerId: uuidSchema.nullable().optional(),
  items: z.array(syncSaleLineSchema).min(1).max(200),
  saleDiscountMinor: nonNegativeMinorUnitsSchema.default(0),
  payments: z.array(createSalePaymentSchema).min(1).max(10),
  notes: z.string().trim().max(240).nullable().optional(),
  clientCreatedAt: z.string().datetime(),
  claimedGrandTotalMinor: nonNegativeMinorUnitsSchema,
  claimedTaxTotalMinor: nonNegativeMinorUnitsSchema,
});

export type SyncSalePayload = z.infer<typeof syncSalePayloadSchema>;

export const syncShiftOpenPayloadSchema = z.object({
  id: uuidSchema,
  openingFloatMinor: nonNegativeMinorUnitsSchema,
  notes: z.string().trim().max(240).nullable().optional(),
  openedAt: z.string().datetime(),
});

export const syncShiftClosePayloadSchema = z.object({
  id: uuidSchema, // shiftId
  countedCashMinor: nonNegativeMinorUnitsSchema,
  notes: z.string().trim().max(240).nullable().optional(),
  closedAt: z.string().datetime(),
});

export const syncOutboxItemSchema = z.discriminatedUnion('type', [
  z.object({
    outboxId: uuidSchema,
    type: z.literal('sale'),
    schemaVersion: z.number().int().min(1).default(1),
    clientCreatedAt: z.string().datetime(),
    payload: syncSalePayloadSchema,
  }),
  z.object({
    outboxId: uuidSchema,
    type: z.literal('refund'),
    schemaVersion: z.number().int().min(1).default(1),
    clientCreatedAt: z.string().datetime(),
    payload: createRefundRequestSchema,
  }),
  z.object({
    outboxId: uuidSchema,
    type: z.literal('void'),
    schemaVersion: z.number().int().min(1).default(1),
    clientCreatedAt: z.string().datetime(),
    payload: createVoidRequestSchema,
  }),
  z.object({
    outboxId: uuidSchema,
    type: z.literal('shift_open'),
    schemaVersion: z.number().int().min(1).default(1),
    clientCreatedAt: z.string().datetime(),
    payload: syncShiftOpenPayloadSchema,
  }),
  z.object({
    outboxId: uuidSchema,
    type: z.literal('shift_close'),
    schemaVersion: z.number().int().min(1).default(1),
    clientCreatedAt: z.string().datetime(),
    payload: syncShiftClosePayloadSchema,
  }),
]);

export type SyncOutboxItem = z.infer<typeof syncOutboxItemSchema>;

export const syncPushRequestSchema = z.object({
  deviceId: uuidSchema.nullable().optional(),
  items: z.array(syncOutboxItemSchema).min(1).max(50),
});

export const recoveryExportBundleSchema = z.object({
  exportedAt: z.string().datetime(),
  shopId: uuidSchema,
  schemaVersion: z.number().int().min(1),
  items: z.array(syncOutboxItemSchema).min(1).max(500),
});

export type RecoveryExportBundle = z.infer<typeof recoveryExportBundleSchema>;

export interface SyncPushItemResult {
  outboxId: string;
  saleId: string;
  status: 'accepted' | 'deduplicated' | 'quarantined';
  receiptNumber?: string;
  serverReceivedAt: string;
  quarantineId?: string;
  reason?: string;
}

export interface SyncPushResponse {
  serverTime: string;
  results: SyncPushItemResult[];
}

export interface SyncPullResponse {
  cursor: string;
  serverTime: string;
  settings: ShopSettingsDto;
  categories: CategoryDto[];
  products: ProductDto[];
  customers?: CustomerDto[];
}

export interface QuarantinedSaleDto {
  id: string;
  shopId: string;
  outboxId: string;
  saleId: string;
  userId: string;
  userName: string;
  deviceId: string | null;
  reason: string;
  claimedTotalMinor: number;
  expectedTotalMinor: number | null;
  status: 'open' | 'resolved';
  clientCreatedAt: string;
  serverReceivedAt: string;
}
