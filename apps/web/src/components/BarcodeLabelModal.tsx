import { useMemo, useRef, useState } from 'react';
import { Printer } from 'lucide-react';
import {
  encodeCode128B,
  formatMoney,
  type CurrencyCode,
  type ProductDto,
} from '@pos/shared';
import { Button, Input, Modal, Select } from './ui';

export interface BarcodeLabelModalProps {
  open: boolean;
  onClose: () => void;
  product: ProductDto | null;
  currency: CurrencyCode;
  shopName: string;
}

function Code128Svg({ value }: { value: string }) {
  const rects = useMemo(() => {
    try {
      const modules = encodeCode128B(value);
      const runs: Array<{ x: number; w: number }> = [];
      let i = 0;
      while (i < modules.length) {
        if (modules[i] === 1) {
          const start = i;
          while (i < modules.length && modules[i] === 1) i++;
          runs.push({ x: start, w: i - start });
        } else {
          i++;
        }
      }
      return { totalWidth: modules.length, runs };
    } catch {
      return null;
    }
  }, [value]);

  if (!rects) {
    return (
      <div style={{ fontSize: '0.75rem', color: 'var(--color-danger)' }}>
        Unsupported barcode characters
      </div>
    );
  }

  const quietZone = 10;
  const viewWidth = rects.totalWidth + quietZone * 2;

  return (
    <svg
      viewBox={`0 0 ${viewWidth} 44`}
      width="100%"
      height="44"
      role="img"
      aria-label={`Barcode ${value}`}
      style={{ display: 'block', shapeRendering: 'crispEdges' }}
    >
      <rect x="0" y="0" width={viewWidth} height="44" fill="#FFFFFF" />
      {rects.runs.map((r) => (
        <rect key={r.x} x={r.x + quietZone} y="2" width={r.w} height="40" fill="#000000" />
      ))}
    </svg>
  );
}

export function BarcodeLabelModal({
  open,
  onClose,
  product,
  currency,
  shopName,
}: BarcodeLabelModalProps) {
  const [copies, setCopies] = useState('4');
  const [layout, setLayout] = useState<'a4' | 'thermal'>('a4');
  const labelsGridRef = useRef<HTMLDivElement | null>(null);

  if (!product) return null;

  const barcodeValue = (product.barcode?.trim() || product.sku).trim();
  const count = Math.min(Math.max(Number(copies) || 1, 1), 60);
  const priceLabel = formatMoney(product.priceMinor, currency);

  function handlePrintLabels() {
    const gridEl = labelsGridRef.current;
    if (!gridEl) return;

    // Print inside an isolated hidden iframe so background app DOM never creates
    // blank pages, scrollbars never print, and the page background is pure white.
    const iframe = document.createElement('iframe');
    iframe.style.position = 'fixed';
    iframe.style.right = '0';
    iframe.style.bottom = '0';
    iframe.style.width = '0';
    iframe.style.height = '0';
    iframe.style.border = '0';
    document.body.appendChild(iframe);

    const doc = iframe.contentDocument ?? iframe.contentWindow?.document;
    if (!doc) {
      document.body.removeChild(iframe);
      return;
    }

    const pageCss =
      layout === 'thermal'
        ? `
          @page { size: 50mm 25mm; margin: 1mm; }
          .labels-grid { display: block; }
          .label-card {
            width: 48mm;
            height: 23mm;
            border: none;
            padding: 1mm 1.5mm;
            page-break-after: always;
            break-after: page;
            box-sizing: border-box;
          }
          .label-card:last-child { page-break-after: auto; break-after: auto; }
        `
        : `
          @page { size: A4 portrait; margin: 8mm; }
          .labels-grid {
            display: grid;
            grid-template-columns: repeat(3, minmax(0, 1fr));
            gap: 3mm;
          }
          .label-card {
            border: 0.4pt dashed #CBD5E1;
            border-radius: 3px;
            padding: 2.5mm 3mm;
            page-break-inside: avoid;
            break-inside: avoid;
            box-sizing: border-box;
          }
        `;

    doc.open();
    doc.write(`<!doctype html>
<html>
  <head>
    <meta charset="utf-8" />
    <title>Labels - ${product!.name.replace(/</g, '&lt;')}</title>
    <style>
      html, body {
        margin: 0;
        padding: 0;
        background: #FFFFFF !important;
        color: #111111;
        font-family: system-ui, -apple-system, Segoe UI, Roboto, sans-serif;
        -webkit-print-color-adjust: exact;
        print-color-adjust: exact;
      }
      ${pageCss}
      .label-card {
        background: #FFFFFF;
        text-align: center;
      }
      .label-shop {
        font-size: 7pt;
        font-weight: 600;
        text-transform: uppercase;
        letter-spacing: 0.04em;
        color: #475569;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
      .label-name {
        font-size: 8.5pt;
        font-weight: 700;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
        margin-bottom: 1.5mm;
      }
      .label-foot {
        display: flex;
        justify-content: space-between;
        align-items: center;
        font-size: 7.5pt;
        margin-top: 1mm;
        font-variant-numeric: tabular-nums;
      }
    </style>
  </head>
  <body>
    <div class="labels-grid">${gridEl.innerHTML}</div>
  </body>
</html>`);
    doc.close();

    const win = iframe.contentWindow;
    if (!win) {
      document.body.removeChild(iframe);
      return;
    }

    win.focus();
    // Allow layout/SVG paint before invoking print dialog
    setTimeout(() => {
      win.print();
      setTimeout(() => {
        if (iframe.parentNode) {
          iframe.parentNode.removeChild(iframe);
        }
      }, 1000);
    }, 100);
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={`Print Barcode Labels · ${product.name}`}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Close
          </Button>
          <Button variant="accent" leftIcon={<Printer size={16} />} onClick={handlePrintLabels}>
            Print {count} Label{count === 1 ? '' : 's'}
          </Button>
        </>
      }
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-4)' }}>
        <div className="app-form-grid">
          <Select
            label="Label Layout"
            value={layout}
            onChange={(e) => setLayout(e.target.value as 'a4' | 'thermal')}
            options={[
              { value: 'a4', label: 'A4 Sticker Sheet (3-Column Grid)' },
              { value: 'thermal', label: 'Thermal Label Roll (50 × 25 mm)' },
            ]}
          />
          <Input
            label="Number of Copies (1–60)"
            inputMode="numeric"
            tabular
            value={copies}
            onChange={(e) => setCopies(e.target.value.replace(/\D/g, '').slice(0, 2))}
          />
        </div>

        <div className="app-actions-row">
          {['1', '4', '12', '24'].map((preset) => (
            <Button
              key={preset}
              variant={copies === preset ? 'brand' : 'secondary'}
              onClick={() => setCopies(preset)}
            >
              {preset}x
            </Button>
          ))}
        </div>

        <div
          style={{
            padding: 'var(--space-3)',
            backgroundColor: '#FFFFFF',
            border: '1.5px solid var(--color-border)',
            borderRadius: 'var(--radius-md)',
            maxHeight: '22rem',
            overflowY: 'auto',
          }}
        >
          <div
            ref={labelsGridRef}
            style={{
              display: 'grid',
              gridTemplateColumns:
                layout === 'thermal' ? 'minmax(0, 12rem)' : 'repeat(3, minmax(0, 1fr))',
              gap: 'var(--space-2)',
            }}
          >
            {Array.from({ length: count }).map((_, idx) => (
              <div
                key={idx}
                className="label-card"
                style={{
                  border: '1px dashed #CBD5E1',
                  borderRadius: '6px',
                  padding: '6px 8px',
                  backgroundColor: '#FFFFFF',
                  color: '#111111',
                  textAlign: 'center',
                }}
              >
                <div
                  className="label-shop"
                  style={{
                    fontSize: '0.65rem',
                    fontWeight: 600,
                    textTransform: 'uppercase',
                    letterSpacing: '0.04em',
                    color: '#475569',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap',
                  }}
                >
                  {shopName}
                </div>
                <div
                  className="label-name"
                  style={{
                    fontSize: '0.78rem',
                    fontWeight: 700,
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap',
                    marginBottom: 2,
                  }}
                >
                  {product.name}
                </div>
                <Code128Svg value={barcodeValue} />
                <div
                  className="label-foot"
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    fontSize: '0.72rem',
                    marginTop: 2,
                    fontVariantNumeric: 'tabular-nums',
                  }}
                >
                  <span>{barcodeValue}</span>
                  <strong>{priceLabel}</strong>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </Modal>
  );
}
