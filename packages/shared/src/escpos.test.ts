import { describe, expect, it } from 'vitest';
import { buildCashDrawerKickBytes, buildEscPosReceipt } from './escpos.js';
import type { ShopSettingsDto } from './auth-schemas.js';
import type { SaleDto } from './sales-schemas.js';

const mockShop: ShopSettingsDto = {
  id: '00000000-0000-0000-0000-000000000001',
  organisationId: '00000000-0000-0000-0000-000000000002',
  name: 'CounterCraft Roasters',
  businessType: 'Cafe',
  brandName: 'CounterCraft',
  brandPrimaryColor: '#1E4D3B',
  address: '14 Market St',
  phone: '+1 555 0100',
  currency: 'USD',
  taxMode: 'exclusive',
  defaultTaxRateBps: 750,
  allowPerProductTaxRates: true,
  receiptHeader: 'Fresh roasted daily',
  receiptFooter: 'Thank you!',
  logoUrl: null,
  lowStockDefaultThreshold: 5,
  allowOverselling: false,
  offlineSessionMaxHours: 24,
  dataRetentionDays: 365,
  status: 'active',
};

const mockSale: SaleDto = {
  id: '00000000-0000-0000-0000-000000000010',
  shopId: mockShop.id,
  shiftId: null,
  deviceId: null,
  userId: '00000000-0000-0000-0000-000000000020',
  cashierName: 'Sam',
  receiptNumber: 'D1-1218-0001',
  currency: 'USD',
  taxMode: 'exclusive',
  subtotalMinor: 1000,
  lineDiscountTotalMinor: 0,
  saleDiscountMinor: 0,
  taxTotalMinor: 75,
  grandTotalMinor: 1075,
  totalTenderedMinor: 2000,
  changeDueMinor: 925,
  notes: null,
  status: 'completed',
  reprintCount: 0,
  clientCreatedAt: '2026-12-18T10:00:00.000Z',
  createdAt: '2026-12-18T10:00:00.000Z',
  items: [
    {
      id: '00000000-0000-0000-0000-000000000030',
      productId: '00000000-0000-0000-0000-000000000040',
      productNameSnapshot: 'House Espresso Beans',
      skuSnapshot: 'COF-001',
      unitSnapshot: 'each',
      variantLabel: null,
      quantity: 1,
      unitPriceMinorSnapshot: 1000,
      taxRateBpsSnapshot: 750,
      lineDiscountMinor: 0,
      lineNetMinor: 1000,
      lineTaxMinor: 75,
      lineTotalMinor: 1075,
      note: null,
    },
  ],
  payments: [{ id: 'p1', method: 'cash', amountMinor: 2000, reference: null }],
};

describe('ESC/POS receipt & cash drawer encoder', () => {
  it('emits ESC @ init, receipt content, ESC p cash drawer kick, and GS V partial cut', () => {
    const kick = buildCashDrawerKickBytes();
    expect(Array.from(kick)).toEqual([0x1b, 0x70, 0x00, 0x19, 0xfa]);

    const buf = buildEscPosReceipt(mockSale, mockShop, {
      paperWidthMm: 58,
      kickCashDrawer: true,
      partialCut: true,
    });
    // Starts with ESC @
    expect(buf[0]).toBe(0x1b);
    expect(buf[1]).toBe(0x40);

    // Ends with ESC p ... + GS V 66 0
    const tail = Array.from(buf.slice(-9));
    expect(tail).toEqual([0x1b, 0x70, 0x00, 0x19, 0xfa, 0x1d, 0x56, 0x42, 0x00]);

    const ascii = new TextDecoder().decode(buf);
    expect(ascii).toContain('CounterCraft');
    expect(ascii).toContain('D1-1218-0001');
    expect(ascii).toContain('$10.75');
    expect(ascii).toContain('$9.25');
  });
});
