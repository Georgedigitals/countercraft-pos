import { z } from 'zod';
import { uuidSchema } from './schemas.js';

export const transferStatusSchema = z.enum(['in_transit', 'received', 'cancelled']);
export type TransferStatus = z.infer<typeof transferStatusSchema>;

export const createTransferRequestSchema = z.object({
  id: uuidSchema.optional(),
  fromShopId: uuidSchema,
  toShopId: uuidSchema,
  productId: uuidSchema,
  quantity: z.number().int().positive('Transfer quantity must be greater than 0'),
  notes: z.string().trim().max(240).default(''),
});

export const resolveNegativeStockSchema = z.object({
  resolutionNote: z.string().trim().min(2, 'Provide a brief resolution note').max(240),
});

export interface NegativeStockReviewDto {
  id: string;
  shopId: string;
  productId: string;
  productName: string;
  productSku: string;
  currentStock: number;
  status: 'open' | 'resolved';
  triggerSaleId: string | null;
  resolutionNote: string | null;
  flaggedAt: string;
  resolvedAt: string | null;
}

export interface AuditLogEntryDto {
  id: string;
  shopId: string | null;
  actorUserId: string;
  actorName: string;
  deviceId: string | null;
  entityType: string;
  entityId: string;
  action: string;
  fieldName: string | null;
  oldValue: string | null;
  newValue: string | null;
  createdAt: string;
}

export interface StockTransferDto {
  id: string;
  fromShopId: string;
  fromShopName: string;
  toShopId: string;
  toShopName: string;
  sourceProductId: string;
  destinationProductId: string | null;
  productName: string;
  productSku: string;
  quantity: number;
  status: TransferStatus;
  outMovementId: string;
  inMovementId: string | null;
  notes: string;
  createdByName: string;
  createdAt: string;
  receivedAt: string | null;
}

export type ShopRealtimeEventType =
  | 'sale_synced'
  | 'stock_updated'
  | 'product_updated'
  | 'transfer_updated'
  | 'negative_stock_flagged';

export interface ShopRealtimeEvent {
  type: ShopRealtimeEventType;
  shopId: string;
  entityId?: string;
  timestamp: string;
}
