import { getCurrencyConfig, type CurrencyCode } from './currencies.js';

export type MinorUnits = number;
export type TaxMode = 'exclusive' | 'inclusive';

/**
 * Ensures a monetary value is a safe integer in the smallest currency unit.
 * Never allows floating-point money values.
 */
export function assertMinorUnits(amount: number, label = 'amount'): MinorUnits {
  if (!Number.isSafeInteger(amount)) {
    throw new RangeError(`${label} must be a safe integer in minor units, received: ${amount}`);
  }
  return amount;
}

export function addMoney(a: MinorUnits, b: MinorUnits): MinorUnits {
  return assertMinorUnits(assertMinorUnits(a, 'a') + assertMinorUnits(b, 'b'), 'sum');
}

export function subtractMoney(a: MinorUnits, b: MinorUnits): MinorUnits {
  return assertMinorUnits(assertMinorUnits(a, 'a') - assertMinorUnits(b, 'b'), 'difference');
}

export function sumMoney(amounts: readonly MinorUnits[]): MinorUnits {
  let total = 0;
  for (const amount of amounts) {
    total = addMoney(total, amount);
  }
  return total;
}

/**
 * Multiply a unit price in minor units by an integer quantity.
 */
export function multiplyMoneyByInt(unitPrice: MinorUnits, quantity: number): MinorUnits {
  assertMinorUnits(unitPrice, 'unitPrice');
  if (!Number.isSafeInteger(quantity)) {
    throw new RangeError(`quantity must be a safe integer, received: ${quantity}`);
  }
  return assertMinorUnits(unitPrice * quantity, 'product');
}

/**
 * Fixed-point multiplication for fractional quantities stored as integer milli-units
 * (1000 = 1.000 kg / 1.000 litre). Uses exact BigInt half-up rounding, never floats.
 */
export function calculateLineGrossFromMilli(
  unitPrice: MinorUnits,
  quantityMilli: number,
): MinorUnits {
  assertMinorUnits(unitPrice, 'unitPrice');
  if (!Number.isSafeInteger(quantityMilli) || quantityMilli <= 0) {
    throw new RangeError(
      `quantityMilli must be a positive safe integer, received: ${quantityMilli}`,
    );
  }
  return roundHalfUpInt(BigInt(unitPrice) * BigInt(quantityMilli), 1000n);
}

/**
 * Parses a decimal quantity string (e.g. "0.5", "1.250") into integer milli-units without floats.
 */
export function parseQuantityToMilli(input: string): number {
  const trimmed = input.trim();
  if (!/^\d+(\.\d{1,3})?$/.test(trimmed)) {
    throw new Error(`Invalid quantity (up to 3 decimals): "${input}"`);
  }
  const [wholePart = '0', fracPart = ''] = trimmed.split('.');
  const paddedFrac = fracPart.padEnd(3, '0');
  const combined = `${wholePart}${paddedFrac}`.replace(/^0+(?=\d)/, '');
  const numeric = Number(combined || '0');
  if (!Number.isSafeInteger(numeric) || numeric <= 0) {
    throw new Error(`Quantity must be greater than zero: "${input}"`);
  }
  return numeric;
}

/**
 * Formats integer milli-units for display (e.g. 2000 each -> "2", 500 kg -> "0.500 kg").
 */
export function formatQuantity(quantityMilli: number, unit: string): string {
  if (!Number.isSafeInteger(quantityMilli)) {
    throw new RangeError(`quantityMilli must be a safe integer, received: ${quantityMilli}`);
  }
  const negative = quantityMilli < 0;
  const abs = Math.abs(quantityMilli);
  const sign = negative ? '-' : '';
  if (unit === 'each' && abs % 1000 === 0) {
    return `${sign}${abs / 1000}`;
  }
  const whole = Math.floor(abs / 1000);
  const frac = String(abs % 1000).padStart(3, '0');
  return `${sign}${whole}.${frac} ${unit}`;
}

/**
 * Integer half-up rounding for positive/negative rational n / d (d > 0).
 */
function roundHalfUpInt(numerator: bigint, denominator: bigint): number {
  if (denominator <= 0n) {
    throw new RangeError('Denominator must be positive');
  }
  const negative = numerator < 0n;
  const absNum = negative ? -numerator : numerator;
  const quotient = (absNum + denominator / 2n) / denominator;
  const signed = negative ? -quotient : quotient;
  const result = Number(signed);
  return assertMinorUnits(result, 'rounded result');
}

/**
 * Calculates tax in minor units using basis points (e.g. 750 = 7.5%, 2000 = 20%).
 * Uses exact BigInt integer arithmetic with half-up rounding.
 */
export function calculateTax(
  amount: MinorUnits,
  rateBps: number,
  mode: TaxMode,
): { net: MinorUnits; tax: MinorUnits; gross: MinorUnits } {
  assertMinorUnits(amount, 'amount');
  if (!Number.isSafeInteger(rateBps) || rateBps < 0 || rateBps > 100_000) {
    throw new RangeError(`rateBps must be an integer between 0 and 100000, received: ${rateBps}`);
  }

  if (rateBps === 0 || amount === 0) {
    return { net: amount, tax: 0, gross: amount };
  }

  const amt = BigInt(amount);
  const bps = BigInt(rateBps);
  const base = 10_000n;

  if (mode === 'exclusive') {
    const tax = roundHalfUpInt(amt * bps, base);
    return {
      net: amount,
      tax,
      gross: addMoney(amount, tax),
    };
  }

  // Inclusive: gross = amount, tax = round(gross * bps / (10000 + bps))
  const tax = roundHalfUpInt(amt * bps, base + bps);
  return {
    net: subtractMoney(amount, tax),
    tax,
    gross: amount,
  };
}

/**
 * Parses a decimal string (e.g. "12.50") into integer minor units without float math.
 */
export function parseMajorToMinor(input: string, currencyCode: CurrencyCode): MinorUnits {
  const { minorUnits } = getCurrencyConfig(currencyCode);
  const trimmed = input.trim();
  if (!/^-?\d+(\.\d+)?$/.test(trimmed)) {
    throw new Error(`Invalid monetary input: "${input}"`);
  }

  const negative = trimmed.startsWith('-');
  const unsigned = negative ? trimmed.slice(1) : trimmed;
  const [wholePart = '0', fracPart = ''] = unsigned.split('.');

  if (fracPart.length > minorUnits) {
    throw new Error(`Too many decimal places for ${currencyCode} (max ${minorUnits}): "${input}"`);
  }

  const paddedFrac = fracPart.padEnd(minorUnits, '0');
  const combined = `${wholePart}${paddedFrac}`.replace(/^0+(?=\d)/, '');
  const numeric = Number(combined || '0');
  const signed = negative && numeric !== 0 ? -numeric : numeric;
  return assertMinorUnits(signed, 'parsed amount');
}

/**
 * Formats integer minor units for display with tabular-ready currency formatting.
 */
export function formatMoney(amount: MinorUnits, currencyCode: CurrencyCode): string {
  assertMinorUnits(amount, 'amount');
  const config = getCurrencyConfig(currencyCode);
  const negative = amount < 0;
  const abs = Math.abs(amount);
  const divisor = 10 ** config.minorUnits;
  const major = Math.floor(abs / divisor);
  const minor = abs % divisor;

  const formattedMajor = new Intl.NumberFormat(config.locale, {
    useGrouping: true,
    maximumFractionDigits: 0,
  }).format(major);

  const sign = negative ? '-' : '';
  if (config.minorUnits === 0) {
    return `${sign}${config.symbol}${formattedMajor}`;
  }

  const paddedMinor = String(minor).padStart(config.minorUnits, '0');
  return `${sign}${config.symbol}${formattedMajor}.${paddedMinor}`;
}
