/**
 * Pure, zero-dependency GS1 in-store EAN-13 generator and ISO/IEC 15417 Code-128B
 * barcode bit-pattern encoder for thermal labels and A4 sticker sheets.
 */

// Code-128 bar/space width patterns for values 0..106 (each digit is module width 1-4)
const CODE128_PATTERNS: readonly string[] = [
  '212222', '222122', '222221', '121223', '121322', '131222', '122213', '122312', '132212', '221213',
  '221312', '231212', '112232', '122132', '122231', '113222', '123122', '123221', '223211', '221132',
  '221231', '213212', '223112', '312131', '311222', '321122', '321221', '312212', '322112', '322211',
  '212123', '212321', '232121', '111323', '131123', '131321', '112313', '132113', '132311', '211313',
  '231113', '231311', '112133', '112331', '132131', '113123', '113321', '133121', '313121', '211331',
  '231131', '213113', '213311', '213131', '311123', '311321', '331121', '312113', '312311', '332111',
  '314111', '221411', '431111', '111224', '111422', '121124', '121421', '141122', '141221', '112214',
  '112412', '122114', '122411', '142112', '142211', '241211', '221114', '413111', '241112', '134111',
  '111242', '121142', '121241', '114212', '124112', '124211', '411212', '421112', '421211', '212141',
  '214121', '412121', '111143', '111341', '131141', '114113', '114311', '411113', '411311', '113141',
  '114131', '311141', '411131', '211412', '211214', '211232', '2331112',
];

const START_CODE_B = 104;
const STOP_CODE = 106;

/**
 * Computes the GS1 EAN-13 Mod-10 check digit for a 12-digit payload.
 */
export function computeEan13CheckDigit(twelveDigits: string): string {
  if (!/^\d{12}$/.test(twelveDigits)) {
    throw new Error('EAN-13 payload must be exactly 12 digits');
  }
  let sum = 0;
  for (let i = 0; i < 12; i++) {
    const d = Number(twelveDigits[i]);
    sum += i % 2 === 0 ? d : d * 3;
  }
  return String((10 - (sum % 10)) % 10);
}

/**
 * Validates a 13-digit EAN-13 barcode including its check digit.
 */
export function isValidEan13(code: string): boolean {
  if (!/^\d{13}$/.test(code)) return false;
  return computeEan13CheckDigit(code.slice(0, 12)) === code[12];
}

/**
 * Generates a valid 13-digit GS1 in-store EAN-13 barcode (prefix "20" reserved for internal use).
 */
export function generateInternalBarcode(rng = Math.random): string {
  let body = '20';
  for (let i = 0; i < 10; i++) {
    body += String(Math.floor(rng() * 10));
  }
  return `${body}${computeEan13CheckDigit(body)}`;
}

/**
 * Encodes an ASCII string (chars 32..126) into Code-128B module bits (1 = black bar, 0 = space).
 */
export function encodeCode128B(value: string): number[] {
  const cleaned = value.trim();
  if (!cleaned) {
    throw new Error('Barcode value cannot be empty');
  }

  const codes: number[] = [START_CODE_B];
  let checksum = START_CODE_B;

  for (let i = 0; i < cleaned.length; i++) {
    const ascii = cleaned.charCodeAt(i);
    if (ascii < 32 || ascii > 126) {
      throw new Error(`Unsupported Code-128B character at index ${i}: "${cleaned[i]}"`);
    }
    const code = ascii - 32;
    codes.push(code);
    checksum += code * (i + 1);
  }

  codes.push(checksum % 103);
  codes.push(STOP_CODE);

  const modules: number[] = [];
  for (const code of codes) {
    const pattern = CODE128_PATTERNS[code]!;
    for (let j = 0; j < pattern.length; j++) {
      const width = Number(pattern[j]);
      const isBar = j % 2 === 0 ? 1 : 0;
      for (let k = 0; k < width; k++) {
        modules.push(isBar);
      }
    }
  }

  return modules;
}
