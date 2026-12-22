import Dexie, { type Table } from 'dexie';
import type {
  CategoryDto,
  CustomerDto,
  OfflineCacheBundleDto,
  ProductDto,
  SaleDto,
  ShiftDto,
  ShopSettingsDto,
  StockMovementType,
} from '@pos/shared';

export const CURRENT_OUTBOX_SCHEMA_VERSION = 1;

export type OutboxStatus = 'pending' | 'sending' | 'synced' | 'failed';

export interface LocalStockSnapshot {
  shopId: string;
  productId: string;
  quantity: number;
  capturedAt: string;
}

export interface LocalSaleRecord extends SaleDto {
  syncStatus: 'pending' | 'synced' | 'failed';
}

export interface LocalStockMovementRecord {
  id: string;
  shopId: string;
  productId: string;
  saleId: string | null;
  type: StockMovementType;
  quantityDelta: number;
  reason: string;
  userId: string;
  deviceId: string | null;
  synced: 0 | 1;
  createdAt: string;
}

export interface OutboxRecord {
  id: string;
  shopId: string;
  type: 'sale' | 'refund' | 'void' | 'shift_open' | 'shift_close';
  schemaVersion: number;
  payload: Record<string, unknown>;
  status: OutboxStatus;
  attempts: number;
  lastError: string | null;
  createdAt: string;
}

export interface LocalShiftRecord extends ShiftDto {
  syncStatus: 'pending' | 'synced' | 'failed';
}

export interface LocalCorrectionRecord {
  id: string;
  shopId: string;
  type: 'refund' | 'void';
  originalSaleId: string | null;
  reason: string;
  returnToStock: boolean;
  totalMinor: number;
  syncStatus: 'pending' | 'synced' | 'failed';
  createdAt: string;
}

export interface LocalMetaRecord {
  key: string;
  value: string | number;
}

export interface LocalUsersCacheRecord extends OfflineCacheBundleDto {
  id: string; // shopId
}

export class PosLocalDb extends Dexie {
  products!: Table<ProductDto, string>;
  categories!: Table<CategoryDto, string>;
  stockSnapshots!: Table<LocalStockSnapshot, [string, string]>;
  settings!: Table<ShopSettingsDto, string>;
  usersCache!: Table<LocalUsersCacheRecord, string>;
  sales!: Table<LocalSaleRecord, string>;
  stockMovements!: Table<LocalStockMovementRecord, string>;
  outbox!: Table<OutboxRecord, string>;
  corrections!: Table<LocalCorrectionRecord, string>;
  customers!: Table<CustomerDto, string>;
  shifts!: Table<LocalShiftRecord, string>;
  meta!: Table<LocalMetaRecord, string>;

  constructor(name = 'countercraft_pos_db') {
    super(name);

    // Version 1: Initial offline-first schema.
    // Future versions must only add incremental migrations and never drop queued outbox items.
    this.version(1).stores({
      products: 'id, shopId, categoryId, sku, barcode, status',
      categories: 'id, shopId, status',
      stockSnapshots: '[shopId+productId], shopId, productId',
      settings: 'id',
      usersCache: 'id',
      sales: 'id, shopId, receiptNumber, syncStatus, createdAt',
      stockMovements: 'id, shopId, productId, saleId, type, synced, createdAt',
      outbox: 'id, shopId, type, status, schemaVersion, createdAt',
      meta: 'key',
    });

    // Version 2: Adds local corrections store for offline refunds & voids without touching v1 outbox.
    this.version(2).stores({
      products: 'id, shopId, categoryId, sku, barcode, status',
      categories: 'id, shopId, status',
      stockSnapshots: '[shopId+productId], shopId, productId',
      settings: 'id',
      usersCache: 'id',
      sales: 'id, shopId, receiptNumber, syncStatus, createdAt',
      stockMovements: 'id, shopId, productId, saleId, type, synced, createdAt',
      outbox: 'id, shopId, type, status, schemaVersion, createdAt',
      corrections: 'id, shopId, type, originalSaleId, syncStatus, createdAt',
      meta: 'key',
    });

    // Version 3: Adds local customers & shifts stores for 100% offline counter parity.
    this.version(3).stores({
      products: 'id, shopId, categoryId, sku, barcode, status',
      categories: 'id, shopId, status',
      stockSnapshots: '[shopId+productId], shopId, productId',
      settings: 'id',
      usersCache: 'id',
      sales: 'id, shopId, receiptNumber, syncStatus, createdAt',
      stockMovements: 'id, shopId, productId, saleId, type, synced, createdAt',
      outbox: 'id, shopId, type, status, schemaVersion, createdAt',
      corrections: 'id, shopId, type, originalSaleId, syncStatus, createdAt',
      customers: 'id, shopId, fullName, phone, status',
      shifts: 'id, shopId, userId, status, openedAt',
      meta: 'key',
    });
  }
}

export function createPosDb(name?: string): PosLocalDb {
  return new PosLocalDb(name);
}

export const posDb = createPosDb();
