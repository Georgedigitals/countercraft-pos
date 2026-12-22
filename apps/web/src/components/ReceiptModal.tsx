import { useState } from 'react';
import { Download, MessageCircle, Printer, Share2, Smartphone, Wallet } from 'lucide-react';
import {
  buildCashDrawerKickBytes,
  buildEscPosReceipt,
  formatMoney,
  formatQuantity,
  type SaleDto,
  type ShopSettingsDto,
} from '@pos/shared';
import { Button, Modal, Toast } from './ui';
import { api } from '../lib/api';

export interface ReceiptModalProps {
  open: boolean;
  onClose: () => void;
  sale: SaleDto | null;
  shop: ShopSettingsDto | null;
  accessToken: string | null;
}

function buildPlainTextReceipt(sale: SaleDto, shop: ShopSettingsDto | null): string {
  const lines = [
    shop?.brandName ?? 'CounterCraft POS',
    shop?.address ?? '',
    shop?.phone ? `Tel: ${shop.phone}` : '',
    shop?.receiptHeader ?? '',
    '--------------------------------',
    `Receipt: ${sale.receiptNumber}`,
    `Date:    ${new Date(sale.createdAt).toLocaleString()}`,
    `Cashier: ${sale.cashierName}`,
    '--------------------------------',
    ...sale.items.map((item) => {
      const label = item.variantLabel
        ? `${item.productNameSnapshot} (${item.variantLabel})`
        : item.productNameSnapshot;
      const qtyStr =
        item.quantityMilli !== undefined
          ? formatQuantity(item.quantityMilli, item.unitSnapshot)
          : `${item.quantity}x`;
      return `${qtyStr} ${label}  ${formatMoney(item.lineTotalMinor, sale.currency)}`;
    }),
    '--------------------------------',
    `Subtotal: ${formatMoney(sale.subtotalMinor, sale.currency)}`,
    ...(sale.lineDiscountTotalMinor > 0
      ? [`Line Discounts: -${formatMoney(sale.lineDiscountTotalMinor, sale.currency)}`]
      : []),
    ...(sale.saleDiscountMinor > 0
      ? [`Sale Discount:  -${formatMoney(sale.saleDiscountMinor, sale.currency)}`]
      : []),
    `Tax (${sale.taxMode}): ${formatMoney(sale.taxTotalMinor, sale.currency)}`,
    `TOTAL:    ${formatMoney(sale.grandTotalMinor, sale.currency)}`,
    ...sale.payments.map(
      (p) =>
        `Paid (${p.method}${p.reference ? ` #${p.reference}` : ''}): ${formatMoney(p.amountMinor, sale.currency)}`,
    ),
    ...(sale.changeDueMinor > 0
      ? [`Change:   ${formatMoney(sale.changeDueMinor, sale.currency)}`]
      : []),
    '--------------------------------',
    shop?.receiptFooter ?? 'Thank you!',
  ];
  return lines.filter(Boolean).join('\n');
}

export function ReceiptModal({ open, onClose, sale, shop, accessToken }: ReceiptModalProps) {
  const [widthMm, setWidthMm] = useState<58 | 80>(80);
  const [reprintCount, setReprintCount] = useState<number | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  if (!sale) return null;

  const displayedReprints = reprintCount ?? sale.reprintCount;

  async function recordAndPrint(channel: 'print' | 'pdf') {
    if (accessToken && shop && sale) {
      try {
        const res = await api.logReprint(accessToken, shop.id, sale.id, {
          paperWidthMm: widthMm,
          channel,
        });
        setReprintCount(res.reprintCount);
      } catch {
        // Still allow print even if logging fails
      }
    }
    window.print();
  }

  async function shareText() {
    if (!sale) return;
    const text = buildPlainTextReceipt(sale, shop);
    if (accessToken && shop) {
      try {
        const res = await api.logReprint(accessToken, shop.id, sale.id, {
          paperWidthMm: widthMm,
          channel: 'text',
        });
        setReprintCount(res.reprintCount);
      } catch {
        // ignore
      }
    }
    if (navigator.share) {
      try {
        await navigator.share({ title: `Receipt ${sale.receiptNumber}`, text });
        setStatusMsg('Receipt shared.');
        return;
      } catch {
        // Fallback to clipboard
      }
    }
    try {
      await navigator.clipboard.writeText(text);
      setStatusMsg('ESC/POS text receipt copied to clipboard.');
    } catch {
      setStatusMsg('Could not copy automatically. Use Print / Save PDF.');
    }
  }

  async function sendBytesToThermalOrDownload(bytes: Uint8Array, filename: string, label: string) {
    // Attempt WebUSB direct thermal output when supported and user grants a printer
    const navUsb = (
      navigator as Navigator & {
        usb?: {
          requestDevice: (opts: { filters: unknown[] }) => Promise<{
            open: () => Promise<void>;
            selectConfiguration: (n: number) => Promise<void>;
            claimInterface: (n: number) => Promise<void>;
            transferOut: (endpoint: number, data: Uint8Array) => Promise<unknown>;
            close: () => Promise<void>;
          }>;
        };
      }
    ).usb;

    if (navUsb) {
      try {
        const device = await navUsb.requestDevice({ filters: [] });
        await device.open();
        await device.selectConfiguration(1);
        await device.claimInterface(0);
        await device.transferOut(1, bytes);
        await device.close();
        setStatusMsg(`${label} sent to USB thermal printer.`);
        return;
      } catch {
        // Fallback to raw .bin file download for print spoolers/bridges
      }
    }

    const blob = new Blob([bytes as BlobPart], { type: 'application/octet-stream' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
    setStatusMsg(`${label} downloaded as raw ESC/POS file (${filename}).`);
  }

  async function handleEscPosPrint() {
    if (!sale || !shop) return;
    const bytes = buildEscPosReceipt(sale, shop, {
      paperWidthMm: widthMm,
      kickCashDrawer: sale.payments.some((p) => p.method === 'cash'),
      partialCut: true,
    });
    await sendBytesToThermalOrDownload(
      bytes,
      `receipt-${sale.receiptNumber}-${widthMm}mm.escpos.bin`,
      `ESC/POS ${widthMm}mm receipt`,
    );
  }

  async function handleKickDrawer() {
    const bytes = buildCashDrawerKickBytes();
    await sendBytesToThermalOrDownload(bytes, 'cash-drawer-kick.escpos.bin', 'Cash drawer kick');
  }

  function openWhatsAppShare() {
    if (!sale) return;
    const text = buildPlainTextReceipt(sale, shop);
    window.open(`https://wa.me/?text=${encodeURIComponent(text)}`, '_blank', 'noopener,noreferrer');
  }

  function openSmsShare() {
    if (!sale) return;
    const text = buildPlainTextReceipt(sale, shop);
    window.location.href = `sms:?body=${encodeURIComponent(text)}`;
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={`Receipt ${sale.receiptNumber}`}
      footer={
        <>
          <Button
            variant="secondary"
            leftIcon={<Share2 size={16} />}
            onClick={() => void shareText()}
          >
            Share / Copy Text
          </Button>
          <Button
            variant="brand"
            leftIcon={<Printer size={16} />}
            onClick={() => void recordAndPrint('print')}
          >
            Print / Save PDF ({widthMm}mm)
          </Button>
          <Button variant="accent" onClick={onClose}>
            New Sale
          </Button>
        </>
      }
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-4)' }}>
        <div className="app-actions-row" style={{ justifyContent: 'space-between' }}>
          <div className="app-actions-row">
            <Button variant={widthMm === 58 ? 'brand' : 'secondary'} onClick={() => setWidthMm(58)}>
              58mm Roll
            </Button>
            <Button variant={widthMm === 80 ? 'brand' : 'secondary'} onClick={() => setWidthMm(80)}>
              80mm Roll
            </Button>
            <Button
              variant="secondary"
              leftIcon={<Download size={16} />}
              onClick={() => void handleEscPosPrint()}
            >
              ESC/POS Raw
            </Button>
            <Button
              variant="secondary"
              leftIcon={<Wallet size={16} />}
              onClick={() => void handleKickDrawer()}
            >
              Kick Drawer
            </Button>
            <Button
              variant="secondary"
              leftIcon={<MessageCircle size={16} />}
              onClick={openWhatsAppShare}
            >
              WhatsApp
            </Button>
            <Button variant="secondary" leftIcon={<Smartphone size={16} />} onClick={openSmsShare}>
              SMS
            </Button>
          </div>
          {displayedReprints > 0 && (
            <span className="pos-cart-line__sub tabular-nums">
              Logged reprints: {displayedReprints}
            </span>
          )}
        </div>

        {statusMsg && (
          <Toast
            tone="info"
            title="Receipt"
            description={statusMsg}
            onDismiss={() => setStatusMsg(null)}
          />
        )}

        <div className={`receipt-paper receipt-paper--${widthMm} receipt-print-area`}>
          <div style={{ textAlign: 'center', marginBottom: 'var(--space-2)' }}>
            <strong style={{ fontSize: '1rem' }}>{shop?.brandName ?? 'CounterCraft POS'}</strong>
            {shop?.address && <div>{shop.address}</div>}
            {shop?.phone && <div>Tel: {shop.phone}</div>}
            {shop?.receiptHeader && <div style={{ marginTop: 4 }}>{shop.receiptHeader}</div>}
          </div>

          <hr className="receipt-divider" />
          <div className="receipt-row">
            <span>Receipt</span>
            <span className="tabular-nums">{sale.receiptNumber}</span>
          </div>
          <div className="receipt-row">
            <span>Date</span>
            <span className="tabular-nums">{new Date(sale.createdAt).toLocaleString()}</span>
          </div>
          <div className="receipt-row">
            <span>Cashier</span>
            <span>{sale.cashierName}</span>
          </div>
          <hr className="receipt-divider" />

          {sale.items.map((item) => (
            <div key={item.id} style={{ marginBottom: 4 }}>
              <div className="receipt-row">
                <span>
                  {item.quantityMilli !== undefined
                    ? formatQuantity(item.quantityMilli, item.unitSnapshot)
                    : `${item.quantity}x`}{' '}
                  {item.productNameSnapshot}
                  {item.variantLabel ? ` (${item.variantLabel})` : ''}
                </span>
                <span className="tabular-nums">
                  {formatMoney(item.lineTotalMinor, sale.currency)}
                </span>
              </div>
              {item.lineDiscountMinor > 0 && (
                <div className="receipt-row" style={{ fontSize: '0.75rem' }}>
                  <span> Line discount</span>
                  <span className="tabular-nums">
                    -{formatMoney(item.lineDiscountMinor, sale.currency)}
                  </span>
                </div>
              )}
              {item.note && <div style={{ fontSize: '0.75rem' }}> Note: {item.note}</div>}
            </div>
          ))}

          <hr className="receipt-divider" />
          <div className="receipt-row">
            <span>Subtotal</span>
            <span className="tabular-nums">{formatMoney(sale.subtotalMinor, sale.currency)}</span>
          </div>
          {sale.saleDiscountMinor > 0 && (
            <div className="receipt-row">
              <span>Sale Discount</span>
              <span className="tabular-nums">
                -{formatMoney(sale.saleDiscountMinor, sale.currency)}
              </span>
            </div>
          )}
          <div className="receipt-row">
            <span>Tax ({sale.taxMode})</span>
            <span className="tabular-nums">{formatMoney(sale.taxTotalMinor, sale.currency)}</span>
          </div>
          <div
            className="receipt-row"
            style={{ fontWeight: 700, fontSize: '0.95rem', marginTop: 4 }}
          >
            <span>TOTAL</span>
            <span className="tabular-nums">{formatMoney(sale.grandTotalMinor, sale.currency)}</span>
          </div>
          <hr className="receipt-divider" />

          {sale.payments.map((p) => (
            <div key={p.id} className="receipt-row">
              <span>
                {p.method === 'cash'
                  ? 'Cash'
                  : p.method === 'card_external'
                    ? `Card (${p.reference ?? ''})`
                    : `MoMo (${p.reference ?? ''})`}
              </span>
              <span className="tabular-nums">{formatMoney(p.amountMinor, sale.currency)}</span>
            </div>
          ))}
          {sale.changeDueMinor > 0 && (
            <div className="receipt-row" style={{ fontWeight: 700 }}>
              <span>Change Due</span>
              <span className="tabular-nums">
                {formatMoney(sale.changeDueMinor, sale.currency)}
              </span>
            </div>
          )}

          {shop?.receiptFooter && (
            <>
              <hr className="receipt-divider" />
              <div style={{ textAlign: 'center' }}>{shop.receiptFooter}</div>
            </>
          )}
        </div>
      </div>
    </Modal>
  );
}
