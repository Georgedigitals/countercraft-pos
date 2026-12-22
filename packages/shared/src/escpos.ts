import { formatMoney, formatQuantity } from './money.js';
import type { ShopSettingsDto } from './auth-schemas.js';
import type { SaleDto } from './sales-schemas.js';

export interface EscPosOptions {
  paperWidthMm?: 58 | 80;
  kickCashDrawer?: boolean;
  partialCut?: boolean;
}

const ESC = 0x1b;
const GS = 0x1d;
const LF = 0x0a;

/**
 * Standard RJ11 cash drawer kick command: ESC p m t1 t2 (pin 2, 50ms on, 500ms off).
 */
export function buildCashDrawerKickBytes(): Uint8Array {
  return new Uint8Array([ESC, 0x70, 0x00, 0x19, 0xfa]);
}

function encodeAsciiLine(text: string): number[] {
  const bytes: number[] = [];
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    // Map common currency symbols to ASCII-safe equivalents for legacy ESC/POS code pages
    if (text[i] === '£') {
      bytes.push(0x47, 0x42, 0x50, 0x20); // "GBP "
    } else if (text[i] === '€') {
      bytes.push(0x45, 0x55, 0x52, 0x20); // "EUR "
    } else if (text[i] === '₦') {
      bytes.push(0x4e, 0x47, 0x4e, 0x20); // "NGN "
    } else if (text[i] === '¥') {
      bytes.push(0x4a, 0x50, 0x59, 0x20); // "JPY "
    } else {
      bytes.push(code >= 0x20 && code <= 0x7e ? code : 0x3f);
    }
  }
  bytes.push(LF);
  return bytes;
}

function formatLeftRight(left: string, right: string, cols: number): string {
  const cleanLeft = left.trim();
  const cleanRight = right.trim();
  const maxLeft = Math.max(1, cols - cleanRight.length - 1);
  const truncatedLeft =
    cleanLeft.length > maxLeft ? `${cleanLeft.slice(0, Math.max(1, maxLeft - 1))}.` : cleanLeft;
  const gap = Math.max(1, cols - truncatedLeft.length - cleanRight.length);
  return `${truncatedLeft}${' '.repeat(gap)}${cleanRight}`;
}

/**
 * Builds a raw ESC/POS byte buffer for 58mm (32-col) or 80mm (48-col) thermal receipt printers.
 */
export function buildEscPosReceipt(
  sale: SaleDto,
  shop: ShopSettingsDto,
  options: EscPosOptions = {},
): Uint8Array {
  const paperWidthMm = options.paperWidthMm ?? 80;
  const cols = paperWidthMm === 58 ? 32 : 48;
  const divider = '-'.repeat(cols);

  const out: number[] = [];
  const push = (...vals: number[]) => out.push(...vals);
  const pushLine = (text: string) => out.push(...encodeAsciiLine(text));

  // ESC @ — Initialize printer
  push(ESC, 0x40);

  // ESC a 1 — Center align header
  push(ESC, 0x61, 0x01);
  // ESC E 1 — Bold ON
  push(ESC, 0x45, 0x01);
  pushLine(shop.brandName.slice(0, cols));
  // ESC E 0 — Bold OFF
  push(ESC, 0x45, 0x00);

  if (shop.address) pushLine(shop.address.slice(0, cols));
  if (shop.phone) pushLine(shop.phone.slice(0, cols));
  if (shop.receiptHeader) pushLine(shop.receiptHeader.slice(0, cols));

  // ESC a 0 — Left align body
  push(ESC, 0x61, 0x00);
  pushLine(divider);
  pushLine(formatLeftRight('Receipt', sale.receiptNumber, cols));
  pushLine(formatLeftRight('Date', new Date(sale.createdAt).toLocaleString(), cols));
  pushLine(formatLeftRight('Cashier', sale.cashierName, cols));
  pushLine(divider);

  for (const item of sale.items) {
    const qtyLabel =
      item.quantityMilli !== undefined
        ? formatQuantity(item.quantityMilli, item.unitSnapshot)
        : `${item.quantity}x`;
    const name = item.variantLabel
      ? `${item.productNameSnapshot} (${item.variantLabel})`
      : item.productNameSnapshot;
    const priceStr = formatMoney(item.lineTotalMinor, sale.currency);
    pushLine(formatLeftRight(`${qtyLabel} ${name}`, priceStr, cols));
  }

  pushLine(divider);
  pushLine(formatLeftRight('Subtotal', formatMoney(sale.subtotalMinor, sale.currency), cols));
  if (sale.lineDiscountTotalMinor > 0) {
    pushLine(
      formatLeftRight(
        'Line Discounts',
        `-${formatMoney(sale.lineDiscountTotalMinor, sale.currency)}`,
        cols,
      ),
    );
  }
  if (sale.saleDiscountMinor > 0) {
    pushLine(
      formatLeftRight(
        'Sale Discount',
        `-${formatMoney(sale.saleDiscountMinor, sale.currency)}`,
        cols,
      ),
    );
  }
  pushLine(
    formatLeftRight(`Tax (${sale.taxMode})`, formatMoney(sale.taxTotalMinor, sale.currency), cols),
  );

  // Bold grand total
  push(ESC, 0x45, 0x01);
  pushLine(formatLeftRight('TOTAL', formatMoney(sale.grandTotalMinor, sale.currency), cols));
  push(ESC, 0x45, 0x00);

  pushLine(formatLeftRight('Paid', formatMoney(sale.totalTenderedMinor, sale.currency), cols));
  if (sale.changeDueMinor > 0) {
    pushLine(formatLeftRight('Change', formatMoney(sale.changeDueMinor, sale.currency), cols));
  }

  pushLine(divider);
  push(ESC, 0x61, 0x01);
  if (shop.receiptFooter) pushLine(shop.receiptFooter.slice(0, cols));
  push(LF, LF, LF);

  // Optional Cash Drawer Kick (ESC p)
  if (options.kickCashDrawer) {
    push(...buildCashDrawerKickBytes());
  }

  // GS V 66 0 — Partial paper cut
  if (options.partialCut !== false) {
    push(GS, 0x56, 0x42, 0x00);
  }

  return new Uint8Array(out);
}
