import { z } from 'zod';
import { nonNegativeMinorUnitsSchema, taxModeSchema, uuidSchema } from './schemas.js';
import type { CurrencyCode } from './currencies.js';
import type { PaymentMethod } from './sales.js';

export const paymentMethodSchema = z.enum(['cash', 'card_external', 'mobile_money_external']);

export const createSaleItemSchema = z.object({
  productId: uuidSchema,
  variantLabel: z.string().trim().max(60).nullable().optional(),
  quantity: z.number().int().positive(),
  quantityMilli: z.number().int().positive().optional(),
  lineDiscountMinor: nonNegativeMinorUnitsSchema.default(0),
  note: z.string().trim().max(160).nullable().optional(),
});

export const createSalePaymentSchema = z
  .object({
    id: uuidSchema.optional(),
    method: paymentMethodSchema,
    amountMinor: z.number().int().positive(),
    reference: z.string().trim().max(120).nullable().optional(),
  })
  .superRefine((val, ctx) => {
    if (val.method !== 'cash' && (!val.reference || val.reference.trim().length < 2)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['reference'],
        message: 'External card or mobile money payments require a reference number',
      });
    }
  });

export const createSaleRequestSchema = z.object({
  id: uuidSchema,
  shiftId: uuidSchema.nullable().optional(),
  customerId: uuidSchema.nullable().optional(),
  items: z.array(createSaleItemSchema).min(1).max(200),
  saleDiscountMinor: nonNegativeMinorUnitsSchema.default(0),
  payments: z.array(createSalePaymentSchema).min(1).max(10),
  notes: z.string().trim().max(240).nullable().optional(),
  clientCreatedAt: z.string().datetime().optional(),
});

export const reprintReceiptRequestSchema = z.object({
  paperWidthMm: z.union([z.literal(58), z.literal(80)]).default(80),
  channel: z.enum(['print', 'text', 'pdf']).default('print'),
});

export const openShiftRequestSchema = z.object({
  id: uuidSchema.optional(),
  openingFloatMinor: nonNegativeMinorUnitsSchema,
  notes: z.string().trim().max(240).optional(),
});

export const closeShiftRequestSchema = z.object({
  countedCashMinor: nonNegativeMinorUnitsSchema,
  notes: z.string().trim().max(240).optional(),
});

export interface SaleItemDto {
  id: string;
  productId: string;
  productNameSnapshot: string;
  skuSnapshot: string;
  unitSnapshot: string;
  variantLabel: string | null;
  quantity: number;
  quantityMilli?: number;
  unitPriceMinorSnapshot: number;
  taxRateBpsSnapshot: number;
  lineDiscountMinor: number;
  lineNetMinor: number;
  lineTaxMinor: number;
  lineTotalMinor: number;
  note: string | null;
}

export interface SalePaymentDto {
  id: string;
  method: PaymentMethod;
  amountMinor: number;
  reference: string | null;
}

export interface SaleDto {
  id: string;
  shopId: string;
  shiftId: string | null;
  deviceId: string | null;
  userId: string;
  cashierName: string;
  receiptNumber: string;
  currency: CurrencyCode;
  taxMode: z.infer<typeof taxModeSchema>;
  subtotalMinor: number;
  lineDiscountTotalMinor: number;
  saleDiscountMinor: number;
  taxTotalMinor: number;
  grandTotalMinor: number;
  totalTenderedMinor: number;
  changeDueMinor: number;
  notes: string | null;
  status: 'completed';
  reprintCount: number;
  clientCreatedAt: string;
  createdAt: string;
  items: SaleItemDto[];
  payments: SalePaymentDto[];
}

export interface ShiftDto {
  id: string;
  shopId: string;
  userId: string;
  userName: string;
  deviceId: string | null;
  status: 'open' | 'closed';
  openingFloatMinor: number;
  expectedCashMinor: number;
  countedCashMinor: number | null;
  varianceMinor: number | null;
  cashSalesNetMinor: number;
  salesCount: number;
  notes: string | null;
  openedAt: string;
  closedAt: string | null;
}
