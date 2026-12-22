import { z } from 'zod';
import { SUPPORTED_CURRENCIES, type CurrencyCode } from './currencies.js';

const currencyCodes = SUPPORTED_CURRENCIES.map((c) => c.code) as [CurrencyCode, ...CurrencyCode[]];

export const uuidSchema = z.string().uuid();
export const currencyCodeSchema = z.enum(currencyCodes);
export const minorUnitsSchema = z.number().int().safe();
export const nonNegativeMinorUnitsSchema = minorUnitsSchema.nonnegative();
export const taxModeSchema = z.enum(['exclusive', 'inclusive']);

export const connectionStatusSchema = z.enum(['online', 'offline', 'syncing', 'sync_error']);
export type ConnectionStatus = z.infer<typeof connectionStatusSchema>;

export const healthResponseSchema = z.object({
  status: z.literal('ok'),
  service: z.string(),
  timestamp: z.string().datetime(),
});
export type HealthResponse = z.infer<typeof healthResponseSchema>;
