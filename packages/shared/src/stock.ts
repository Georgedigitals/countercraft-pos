import type { StockStatus } from './catalogue-schemas.js';

export interface StockDeltaEntry {
  quantityDelta: number;
}

/**
 * Computes current stock strictly as the integer sum of ledger movements.
 */
export function computeStockFromMovements(movements: readonly StockDeltaEntry[]): number {
  let total = 0;
  for (const m of movements) {
    if (!Number.isSafeInteger(m.quantityDelta)) {
      throw new RangeError(`Movement quantityDelta must be a safe integer: ${m.quantityDelta}`);
    }
    total += m.quantityDelta;
  }
  return total;
}

export function classifyStockStatus(quantity: number, lowStockThreshold: number): StockStatus {
  if (quantity < 0) return 'negative_stock';
  if (quantity === 0) return 'out_of_stock';
  if (quantity <= lowStockThreshold) return 'low_stock';
  return 'in_stock';
}
