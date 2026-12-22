import { z } from 'zod';
import { nonNegativeMinorUnitsSchema, uuidSchema } from './schemas.js';
import { recordStatusSchema } from './auth-schemas.js';

export const CATEGORY_TONES = ['clay', 'sage', 'ochre', 'slate', 'plum', 'stone'] as const;
export type CategoryToneDto = (typeof CATEGORY_TONES)[number];
export const categoryToneSchema = z.enum(CATEGORY_TONES);

export const PRODUCT_UNITS = ['each', 'kg', 'litre'] as const;
export type ProductUnit = (typeof PRODUCT_UNITS)[number];
export const productUnitSchema = z.enum(PRODUCT_UNITS);

export const STOCK_MOVEMENT_TYPES = [
  'sale',
  'refund',
  'purchase',
  'adjustment',
  'transfer',
  'stocktake',
] as const;
export type StockMovementType = (typeof STOCK_MOVEMENT_TYPES)[number];
export const stockMovementTypeSchema = z.enum(STOCK_MOVEMENT_TYPES);

export type StockStatus = 'in_stock' | 'low_stock' | 'out_of_stock' | 'negative_stock';

export const productVariantSchema = z.object({
  id: uuidSchema,
  label: z.string().trim().min(1).max(60),
  skuSuffix: z.string().trim().max(20).optional(),
  priceDeltaMinor: z.number().int().safe().default(0),
});
export type ProductVariantDto = z.infer<typeof productVariantSchema>;

export const createCategoryRequestSchema = z.object({
  name: z.string().trim().min(1).max(80),
  colorTone: categoryToneSchema.default('stone'),
});

export const updateCategoryRequestSchema = z.object({
  name: z.string().trim().min(1).max(80).optional(),
  colorTone: categoryToneSchema.optional(),
  status: recordStatusSchema.optional(),
});

export const createProductRequestSchema = z.object({
  name: z.string().trim().min(1).max(160),
  sku: z
    .string()
    .trim()
    .min(1)
    .max(60)
    .regex(/^[A-Za-z0-9._-]+$/, 'SKU may only contain letters, numbers, ., _ and -'),
  barcode: z.string().trim().max(64).nullable().optional(),
  categoryId: uuidSchema.nullable().optional(),
  priceMinor: nonNegativeMinorUnitsSchema,
  costPriceMinor: nonNegativeMinorUnitsSchema.default(0),
  taxRateBps: z.number().int().min(0).max(50_000).nullable().optional(),
  unit: productUnitSchema.default('each'),
  lowStockThreshold: z.number().int().min(0).max(100_000).nullable().optional(),
  variants: z.array(productVariantSchema).max(20).default([]),
  status: recordStatusSchema.default('active'),
});

export const updateProductRequestSchema = z.object({
  name: z.string().trim().min(1).max(160).optional(),
  sku: z
    .string()
    .trim()
    .min(1)
    .max(60)
    .regex(/^[A-Za-z0-9._-]+$/, 'SKU may only contain letters, numbers, ., _ and -')
    .optional(),
  barcode: z.string().trim().max(64).nullable().optional(),
  categoryId: uuidSchema.nullable().optional(),
  priceMinor: nonNegativeMinorUnitsSchema.optional(),
  costPriceMinor: nonNegativeMinorUnitsSchema.optional(),
  taxRateBps: z.number().int().min(0).max(50_000).nullable().optional(),
  unit: productUnitSchema.optional(),
  lowStockThreshold: z.number().int().min(0).max(100_000).nullable().optional(),
  variants: z.array(productVariantSchema).max(20).optional(),
  status: recordStatusSchema.optional(),
});

export const receiveStockItemSchema = z.object({
  movementId: uuidSchema.optional(),
  productId: uuidSchema,
  quantity: z.number().int().positive('Received quantity must be greater than 0'),
  quantityMilli: z.number().int().positive().optional(),
  batchCode: z.string().trim().max(64).optional(),
  expiresAt: z.string().datetime().nullable().optional(),
});

export const receiveStockRequestSchema = z.object({
  reason: z.string().trim().max(240).default('Stock delivery received'),
  items: z.array(receiveStockItemSchema).min(1).max(200),
});

export const adjustStockRequestSchema = z.object({
  movementId: uuidSchema.optional(),
  productId: uuidSchema,
  quantityDelta: z
    .number()
    .int()
    .safe()
    .refine((v) => v !== 0, 'Adjustment delta cannot be 0'),
  reason: z.string().trim().min(3, 'A reason of at least 3 characters is required').max(240),
});

export const stocktakeLineSchema = z.object({
  movementId: uuidSchema.optional(),
  productId: uuidSchema,
  countedQuantity: z.number().int().min(0).max(1_000_000),
});

export const stocktakeRequestSchema = z.object({
  reason: z.string().trim().max(240).default('Physical stocktake'),
  items: z.array(stocktakeLineSchema).min(1).max(500),
});

export const csvImportRequestSchema = z.object({
  csvText: z.string().min(1, 'CSV content is required').max(2_000_000),
});

export interface CategoryDto {
  id: string;
  shopId: string;
  name: string;
  colorTone: CategoryToneDto;
  status: 'active' | 'inactive';
}

export interface ProductDto {
  id: string;
  shopId: string;
  categoryId: string | null;
  categoryName: string | null;
  categoryTone: CategoryToneDto;
  name: string;
  sku: string;
  barcode: string | null;
  priceMinor: number;
  costPriceMinor: number;
  taxRateBps: number | null;
  unit: ProductUnit;
  lowStockThreshold: number | null;
  effectiveLowStockThreshold: number;
  variants: ProductVariantDto[];
  status: 'active' | 'inactive';
  currentStock: number;
  stockStatus: StockStatus;
  flaggedNegativeStock: boolean;
}

export interface StockMovementDto {
  id: string;
  shopId: string;
  productId: string;
  productName: string;
  productSku: string;
  type: StockMovementType;
  quantityDelta: number;
  reason: string;
  userId: string;
  userName: string;
  deviceId: string | null;
  createdAt: string;
}
