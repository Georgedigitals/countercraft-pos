import { describe, expect, it } from 'vitest';
import { calculatePaymentSummary, calculateSaleTotals, formatReceiptNumber } from './sales.js';

describe('integer sale totals, tax rounding & split payments', () => {
  it('computes exclusive tax and reconciles odd-penny whole-sale discount splits exactly', () => {
    // 3 identical items @ $3.33 (333 cents) = 999 cents, minus $1.00 (100 cents) whole-sale discount
    // Allocation must split 100 across 3 items as 34 + 33 + 33 = 100 (zero drift)
    const totals = calculateSaleTotals({
      lines: [
        { unitPriceMinor: 333, quantity: 1, taxRateBps: 750 },
        { unitPriceMinor: 333, quantity: 1, taxRateBps: 750 },
        { unitPriceMinor: 333, quantity: 1, taxRateBps: 750 },
      ],
      saleDiscountMinor: 100,
      taxMode: 'exclusive',
      defaultTaxRateBps: 750,
    });

    const allocated = totals.lines.map((l) => l.allocatedSaleDiscountMinor);
    expect(allocated.reduce((a, b) => a + b, 0)).toBe(100);
    expect(allocated).toEqual([34, 33, 33]);
    expect(totals.netSubtotalMinor).toBe(899);
    expect(totals.netSubtotalMinor + totals.taxTotalMinor).toBe(totals.grandTotalMinor);
  });

  it('computes inclusive tax across mixed per-product tax rates without losing a cent', () => {
    const totals = calculateSaleTotals({
      lines: [
        { unitPriceMinor: 1150, quantity: 1, taxRateBps: 1500 }, // 1000 net + 150 tax
        { unitPriceMinor: 500, quantity: 2, lineDiscountMinor: 100, taxRateBps: 0 }, // 900 net + 0 tax
      ],
      taxMode: 'inclusive',
      defaultTaxRateBps: 1000,
    });

    expect(totals.grandTotalMinor).toBe(2050);
    expect(totals.taxTotalMinor).toBe(150);
    expect(totals.netSubtotalMinor).toBe(1900);
    expect(totals.netSubtotalMinor + totals.taxTotalMinor).toBe(totals.grandTotalMinor);
  });

  it('calculates split payments and exact cash change due', () => {
    const summary = calculatePaymentSummary(2550, [
      { method: 'card_external', amountMinor: 1500 },
      { method: 'cash', amountMinor: 2000 },
    ]);

    expect(summary).toEqual({
      totalTenderedMinor: 3500,
      cashTenderedMinor: 2000,
      nonCashTenderedMinor: 1500,
      remainingMinor: 0,
      changeDueMinor: 950,
      isFullyPaid: true,
    });
  });

  it('rejects external non-cash overpayment', () => {
    expect(() =>
      calculatePaymentSummary(1000, [{ method: 'card_external', amountMinor: 1200 }]),
    ).toThrow(RangeError);
  });

  it('formats daily per-device receipt numbers cleanly', () => {
    const date = new Date('2026-12-17T14:30:00Z');
    expect(formatReceiptNumber('D2', date, 42)).toBe('D2-1217-0042');
  });
});
