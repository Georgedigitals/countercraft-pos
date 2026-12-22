import { describe, expect, it } from 'vitest';
import {
  computeEan13CheckDigit,
  encodeCode128B,
  generateInternalBarcode,
  isValidEan13,
} from './barcode.js';

describe('barcode generator & Code-128B encoder', () => {
  it('computes valid GS1 EAN-13 check digits and validates codes', () => {
    // Well-known GS1 example: 400638133393 -> check digit 1
    expect(computeEan13CheckDigit('400638133393')).toBe('1');
    expect(isValidEan13('4006381333931')).toBe(true);
    expect(isValidEan13('4006381333932')).toBe(false);
  });

  it('generates valid in-store EAN-13 barcodes with prefix 20', () => {
    for (let i = 0; i < 10; i++) {
      const code = generateInternalBarcode();
      expect(code).toMatch(/^20\d{11}$/);
      expect(isValidEan13(code)).toBe(true);
    }
  });

  it('encodes Code-128B strings with valid Start B, Checksum, and Stop module length', () => {
    const value = 'COF-001';
    const modules = encodeCode128B(value);
    // Start (11) + 7 chars * 11 + checksum (11) + Stop (13) = 112 modules
    expect(modules.length).toBe((value.length + 2) * 11 + 13);
    // Starts with Start B (211214 -> 110100110000? wait: 2 bars, 1 space, 1 bar, 2 spaces, 1 bar, 4 spaces)
    expect(modules.slice(0, 11)).toEqual([1, 1, 0, 1, 0, 0, 1, 0, 0, 0, 0]);
    // Ends with Stop (2331112 -> last 2 modules are black bar)
    expect(modules.slice(-2)).toEqual([1, 1]);
  });
});
