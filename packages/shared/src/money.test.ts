import { describe, expect, it } from 'vitest';
import {
  addMoney,
  assertMinorUnits,
  calculateLineGrossFromMilli,
  calculateTax,
  formatMoney,
  formatQuantity,
  multiplyMoneyByInt,
  parseMajorToMinor,
  parseQuantityToMilli,
  subtractMoney,
  sumMoney,
} from './money.js';

describe('integer money utilities', () => {
  it('rejects floating point amounts', () => {
    expect(() => assertMinorUnits(10.5)).toThrow(RangeError);
    expect(() => assertMinorUnits(Number.NaN)).toThrow(RangeError);
    expect(() => assertMinorUnits(Number.POSITIVE_INFINITY)).toThrow(RangeError);
  });

  it('performs exact integer addition, subtraction, sum and multiplication', () => {
    expect(addMoney(199, 201)).toBe(400);
    expect(subtractMoney(500, 125)).toBe(375);
    expect(sumMoney([100, 250, 50])).toBe(400);
    expect(multiplyMoneyByInt(350, 3)).toBe(1050);
  });

  it('calculates exclusive tax with half-up rounding', () => {
    // 100 cents @ 7.5% (750 bps) = 7.5 -> 8 cents
    expect(calculateTax(100, 750, 'exclusive')).toEqual({
      net: 100,
      tax: 8,
      gross: 108,
    });

    // 1000 cents @ 15% (1500 bps) = 150 cents
    expect(calculateTax(1000, 1500, 'exclusive')).toEqual({
      net: 1000,
      tax: 150,
      gross: 1150,
    });
  });

  it('calculates inclusive tax so net + tax === gross', () => {
    const result = calculateTax(1150, 1500, 'inclusive');
    expect(result).toEqual({
      net: 1000,
      tax: 150,
      gross: 1150,
    });
    expect(result.net + result.tax).toBe(result.gross);

    const odd = calculateTax(999, 750, 'inclusive');
    expect(odd.net + odd.tax).toBe(odd.gross);
  });

  it('parses decimal strings into minor units without float precision bugs', () => {
    // Classic float trap: 19.99 * 100 = 1998.9999999999998 in IEEE 754
    expect(parseMajorToMinor('19.99', 'USD')).toBe(1999);
    expect(parseMajorToMinor('0.1', 'USD')).toBe(10);
    expect(parseMajorToMinor('-5.25', 'EUR')).toBe(-525);
    expect(parseMajorToMinor('1500', 'JPY')).toBe(1500);
    expect(() => parseMajorToMinor('12.345', 'USD')).toThrow();
    expect(() => parseMajorToMinor('10.5', 'JPY')).toThrow();
  });

  it('formats multi-currency minor units accurately', () => {
    expect(formatMoney(1999, 'USD')).toBe('$19.99');
    expect(formatMoney(125000, 'NGN')).toBe('₦1,250.00');
    expect(formatMoney(-450, 'GBP')).toBe('-£4.50');
    expect(formatMoney(1500, 'JPY')).toBe('¥1,500');
    expect(formatMoney(5, 'USD')).toBe('$0.05');
  });

  it('computes fixed-point milli-unit quantities with exact BigInt half-up rounding', () => {
    expect(parseQuantityToMilli('0.5')).toBe(500);
    expect(parseQuantityToMilli('1.250')).toBe(1250);
    expect(() => parseQuantityToMilli('0')).toThrow();
    expect(() => parseQuantityToMilli('1.2345')).toThrow();

    // $10.00/kg * 0.500 kg = $5.00
    expect(calculateLineGrossFromMilli(1000, 500)).toBe(500);
    // $3.33/kg * 0.500 kg = 166.5 -> half-up 167 cents
    expect(calculateLineGrossFromMilli(333, 500)).toBe(167);
    expect(formatQuantity(500, 'kg')).toBe('0.500 kg');
    expect(formatQuantity(2000, 'each')).toBe('2');
  });
});
