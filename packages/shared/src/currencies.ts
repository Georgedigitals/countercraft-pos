export interface CurrencyConfig {
  code: CurrencyCode;
  symbol: string;
  name: string;
  minorUnits: number;
  locale: string;
}

export const SUPPORTED_CURRENCIES = [
  { code: 'USD', symbol: '$', name: 'US Dollar', minorUnits: 2, locale: 'en-US' },
  { code: 'EUR', symbol: '€', name: 'Euro', minorUnits: 2, locale: 'de-DE' },
  { code: 'GBP', symbol: '£', name: 'British Pound', minorUnits: 2, locale: 'en-GB' },
  { code: 'NGN', symbol: '₦', name: 'Nigerian Naira', minorUnits: 2, locale: 'en-NG' },
  { code: 'KES', symbol: 'KSh', name: 'Kenyan Shilling', minorUnits: 2, locale: 'en-KE' },
  { code: 'GHS', symbol: 'GH₵', name: 'Ghanaian Cedi', minorUnits: 2, locale: 'en-GH' },
  { code: 'ZAR', symbol: 'R', name: 'South African Rand', minorUnits: 2, locale: 'en-ZA' },
  { code: 'CAD', symbol: 'CA$', name: 'Canadian Dollar', minorUnits: 2, locale: 'en-CA' },
  { code: 'AUD', symbol: 'A$', name: 'Australian Dollar', minorUnits: 2, locale: 'en-AU' },
  { code: 'JPY', symbol: '¥', name: 'Japanese Yen', minorUnits: 0, locale: 'ja-JP' },
] as const;

export type CurrencyCode = (typeof SUPPORTED_CURRENCIES)[number]['code'];

const CURRENCY_MAP = new Map<CurrencyCode, CurrencyConfig>(
  SUPPORTED_CURRENCIES.map((c) => [c.code, c]),
);

export function getCurrencyConfig(code: CurrencyCode): CurrencyConfig {
  const config = CURRENCY_MAP.get(code);
  if (!config) {
    throw new Error(`Unsupported currency code: ${String(code)}`);
  }
  return config;
}
