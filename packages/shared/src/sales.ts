import {
  addMoney,
  assertMinorUnits,
  calculateLineGrossFromMilli,
  calculateTax,
  multiplyMoneyByInt,
  subtractMoney,
  sumMoney,
  type MinorUnits,
  type TaxMode,
} from './money.js';

export type PaymentMethod = 'cash' | 'card_external' | 'mobile_money_external';

export interface SaleLineCalculationInput {
  unitPriceMinor: MinorUnits;
  quantity: number;
  /** Optional fixed-point milli-units (1000 = 1.000). Overrides integer quantity for pricing. */
  quantityMilli?: number;
  lineDiscountMinor?: MinorUnits;
  taxRateBps: number | null;
}

export interface ComputedSaleLine {
  unitPriceMinor: MinorUnits;
  quantity: number;
  quantityMilli: number;
  lineSubtotalMinor: MinorUnits;
  lineDiscountMinor: MinorUnits;
  allocatedSaleDiscountMinor: MinorUnits;
  taxRateBps: number;
  lineNetMinor: MinorUnits;
  lineTaxMinor: MinorUnits;
  lineTotalMinor: MinorUnits;
}

export interface ComputedSaleTotals {
  lines: ComputedSaleLine[];
  subtotalBeforeDiscountsMinor: MinorUnits;
  lineDiscountTotalMinor: MinorUnits;
  saleDiscountMinor: MinorUnits;
  netSubtotalMinor: MinorUnits;
  taxTotalMinor: MinorUnits;
  grandTotalMinor: MinorUnits;
}

/**
 * Pure integer sale totals calculator with exact penny-reconciled whole-sale
 * discount allocation and BigInt half-up tax calculation (inclusive or exclusive).
 */
export function calculateSaleTotals(params: {
  lines: readonly SaleLineCalculationInput[];
  saleDiscountMinor?: MinorUnits;
  taxMode: TaxMode;
  defaultTaxRateBps: number;
}): ComputedSaleTotals {
  const { lines, taxMode, defaultTaxRateBps } = params;
  const saleDiscountMinor = assertMinorUnits(params.saleDiscountMinor ?? 0, 'saleDiscountMinor');
  if (saleDiscountMinor < 0) {
    throw new RangeError('saleDiscountMinor cannot be negative');
  }
  if (lines.length === 0) {
    throw new RangeError('A sale must contain at least one line item');
  }

  const preLines = lines.map((line, index) => {
    const unitPriceMinor = assertMinorUnits(line.unitPriceMinor, `line[${index}].unitPriceMinor`);
    let lineSubtotalMinor: MinorUnits;
    let quantityMilli: number;
    if (line.quantityMilli !== undefined) {
      if (!Number.isSafeInteger(line.quantityMilli) || line.quantityMilli <= 0) {
        throw new RangeError(`line[${index}].quantityMilli must be a positive integer`);
      }
      quantityMilli = line.quantityMilli;
      lineSubtotalMinor = calculateLineGrossFromMilli(unitPriceMinor, quantityMilli);
    } else {
      if (!Number.isSafeInteger(line.quantity) || line.quantity <= 0) {
        throw new RangeError(`line[${index}].quantity must be a positive integer`);
      }
      quantityMilli = line.quantity * 1000;
      lineSubtotalMinor = multiplyMoneyByInt(unitPriceMinor, line.quantity);
    }
    const lineDiscountMinor = assertMinorUnits(
      line.lineDiscountMinor ?? 0,
      `line[${index}].lineDiscountMinor`,
    );
    if (lineDiscountMinor < 0 || lineDiscountMinor > lineSubtotalMinor) {
      throw new RangeError(
        `line[${index}].lineDiscountMinor (${lineDiscountMinor}) must be between 0 and ${lineSubtotalMinor}`,
      );
    }
    const afterLineDiscountMinor = subtractMoney(lineSubtotalMinor, lineDiscountMinor);
    const taxRateBps = line.taxRateBps ?? defaultTaxRateBps;
    return {
      unitPriceMinor,
      quantity: line.quantity,
      quantityMilli,
      lineSubtotalMinor,
      lineDiscountMinor,
      afterLineDiscountMinor,
      taxRateBps,
    };
  });

  const subtotalBeforeDiscountsMinor = sumMoney(preLines.map((l) => l.lineSubtotalMinor));
  const lineDiscountTotalMinor = sumMoney(preLines.map((l) => l.lineDiscountMinor));
  const totalAfterLineDiscounts = sumMoney(preLines.map((l) => l.afterLineDiscountMinor));

  if (saleDiscountMinor > totalAfterLineDiscounts) {
    throw new RangeError(
      `saleDiscountMinor (${saleDiscountMinor}) cannot exceed post-line-discount subtotal (${totalAfterLineDiscounts})`,
    );
  }

  // Proportional integer allocation of whole-sale discount using largest-remainder method
  const allocations = new Array<number>(preLines.length).fill(0);
  if (saleDiscountMinor > 0 && totalAfterLineDiscounts > 0) {
    let allocatedSum = 0;
    const remainders: Array<{ index: number; remainder: bigint }> = [];
    const denom = BigInt(totalAfterLineDiscounts);
    const totalDiscBig = BigInt(saleDiscountMinor);

    for (let i = 0; i < preLines.length; i++) {
      const base = BigInt(preLines[i]!.afterLineDiscountMinor);
      const numer = totalDiscBig * base;
      const share = Number(numer / denom);
      allocations[i] = share;
      allocatedSum += share;
      remainders.push({ index: i, remainder: numer % denom });
    }

    let leftover = saleDiscountMinor - allocatedSum;
    remainders.sort((a, b) =>
      b.remainder > a.remainder ? 1 : b.remainder < a.remainder ? -1 : a.index - b.index,
    );
    for (let k = 0; k < remainders.length && leftover > 0; k++) {
      const idx = remainders[k]!.index;
      if (allocations[idx]! < preLines[idx]!.afterLineDiscountMinor) {
        allocations[idx] = allocations[idx]! + 1;
        leftover--;
      }
    }
  }

  const computedLines: ComputedSaleLine[] = preLines.map((line, i) => {
    const allocatedSaleDiscountMinor = allocations[i]!;
    const taxableBase = subtractMoney(line.afterLineDiscountMinor, allocatedSaleDiscountMinor);
    const taxBreakdown = calculateTax(taxableBase, line.taxRateBps, taxMode);
    return {
      unitPriceMinor: line.unitPriceMinor,
      quantity: line.quantity,
      quantityMilli: line.quantityMilli,
      lineSubtotalMinor: line.lineSubtotalMinor,
      lineDiscountMinor: line.lineDiscountMinor,
      allocatedSaleDiscountMinor,
      taxRateBps: line.taxRateBps,
      lineNetMinor: taxBreakdown.net,
      lineTaxMinor: taxBreakdown.tax,
      lineTotalMinor: taxBreakdown.gross,
    };
  });

  const netSubtotalMinor = sumMoney(computedLines.map((l) => l.lineNetMinor));
  const taxTotalMinor = sumMoney(computedLines.map((l) => l.lineTaxMinor));
  const grandTotalMinor = addMoney(netSubtotalMinor, taxTotalMinor);

  return {
    lines: computedLines,
    subtotalBeforeDiscountsMinor,
    lineDiscountTotalMinor,
    saleDiscountMinor,
    netSubtotalMinor,
    taxTotalMinor,
    grandTotalMinor,
  };
}

export interface PaymentLegInput {
  method: PaymentMethod;
  amountMinor: MinorUnits;
}

export interface PaymentSummary {
  totalTenderedMinor: MinorUnits;
  cashTenderedMinor: MinorUnits;
  nonCashTenderedMinor: MinorUnits;
  remainingMinor: MinorUnits;
  changeDueMinor: MinorUnits;
  isFullyPaid: boolean;
}

export function calculatePaymentSummary(
  grandTotalMinor: MinorUnits,
  payments: readonly PaymentLegInput[],
): PaymentSummary {
  assertMinorUnits(grandTotalMinor, 'grandTotalMinor');
  if (grandTotalMinor < 0) {
    throw new RangeError('grandTotalMinor cannot be negative');
  }

  let cashTenderedMinor = 0;
  let nonCashTenderedMinor = 0;

  for (const p of payments) {
    const amt = assertMinorUnits(p.amountMinor, 'payment.amountMinor');
    if (amt <= 0) {
      throw new RangeError('Payment amount must be greater than 0');
    }
    if (p.method === 'cash') {
      cashTenderedMinor = addMoney(cashTenderedMinor, amt);
    } else {
      nonCashTenderedMinor = addMoney(nonCashTenderedMinor, amt);
    }
  }

  if (nonCashTenderedMinor > grandTotalMinor) {
    throw new RangeError('External non-cash payments cannot exceed the sale total');
  }

  const totalTenderedMinor = addMoney(cashTenderedMinor, nonCashTenderedMinor);
  const remainingMinor = Math.max(0, subtractMoney(grandTotalMinor, totalTenderedMinor));
  const changeDueMinor = Math.max(0, subtractMoney(totalTenderedMinor, grandTotalMinor));

  return {
    totalTenderedMinor,
    cashTenderedMinor,
    nonCashTenderedMinor,
    remainingMinor,
    changeDueMinor,
    isFullyPaid: remainingMinor === 0,
  };
}

export function formatReceiptNumber(
  deviceCode: string,
  date: Date,
  sequenceNumber: number,
): string {
  const cleanCode =
    deviceCode
      .toUpperCase()
      .replace(/[^A-Z0-9]/g, '')
      .slice(0, 6) || 'POS';
  const mm = String(date.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(date.getUTCDate()).padStart(2, '0');
  const seq = String(sequenceNumber).padStart(4, '0');
  return `${cleanCode}-${mm}${dd}-${seq}`;
}
