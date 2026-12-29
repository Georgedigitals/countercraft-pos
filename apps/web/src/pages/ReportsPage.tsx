import { useCallback, useEffect, useState } from 'react';
import { Download, MessageCircle, Printer } from 'lucide-react';
import { formatMoney, type ShopReportDto, type StaffMemberDto } from '@pos/shared';
import {
  Button,
  DataRow,
  EmptyState,
  Input,
  Select,
  SkeletonLoader,
  StatusBadge,
  Toast,
} from '../components/ui';
import { useAuth } from '../context/AuthContext';
import { api } from '../lib/api';
import { posDb } from '../db/posDb';
import { buildLocalReport, buildLocalReportCsv } from '../db/localAnalytics';
import { PaymentDonutChart, SalesBarChart } from '../components/AnalyticsCharts';

type ReportTab = 'summary' | 'products' | 'payments' | 'stock' | 'shifts';
type PeriodGroup = 'daily' | 'weekly' | 'monthly' | 'yearly';

function utcDateStr(d: Date): string {
  return d.toISOString().slice(0, 10);
}

function getPresetRange(preset: 'today' | 'week' | 'month' | 'year' | '30d'): {
  from: string;
  to: string;
} {
  const now = new Date();
  const todayUtc = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const to = utcDateStr(todayUtc);
  if (preset === 'today') return { from: to, to };
  if (preset === 'week') {
    const day = todayUtc.getUTCDay();
    const diff = day === 0 ? -6 : 1 - day;
    const mon = new Date(todayUtc);
    mon.setUTCDate(mon.getUTCDate() + diff);
    return { from: utcDateStr(mon), to };
  }
  if (preset === 'month') {
    return { from: utcDateStr(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1))), to };
  }
  if (preset === 'year') {
    return { from: utcDateStr(new Date(Date.UTC(now.getUTCFullYear(), 0, 1))), to };
  }
  return { from: utcDateStr(new Date(todayUtc.getTime() - 30 * 86400_000)), to };
}

export function ReportsPage() {
  const { activeShop, accessToken, connectionStatus } = useAuth();
  const [subTab, setSubTab] = useState<ReportTab>('summary');
  const [periodGroup, setPeriodGroup] = useState<PeriodGroup>('daily');
  const [activePreset, setActivePreset] = useState<'today' | 'week' | 'month' | 'year' | '30d' | 'custom'>('30d');
  const [report, setReport] = useState<ShopReportDto | null>(null);
  const [staff, setStaff] = useState<StaffMemberDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [fromDate, setFromDate] = useState(() => getPresetRange('30d').from);
  const [toDate, setToDate] = useState(() => getPresetRange('30d').to);
  const [cashierId, setCashierId] = useState('');

  function applyPreset(preset: 'today' | 'week' | 'month' | 'year' | '30d') {
    const range = getPresetRange(preset);
    setFromDate(range.from);
    setToDate(range.to);
    setActivePreset(preset);
    if (preset === 'today') setPeriodGroup('daily');
    else if (preset === 'week') setPeriodGroup('daily');
    else if (preset === 'month') setPeriodGroup('weekly');
    else if (preset === 'year') setPeriodGroup('monthly');
  }

  const load = useCallback(async () => {
    if (!activeShop) return;
    setLoading(true);
    setError(null);
    const fromIso = new Date(`${fromDate}T00:00:00.000Z`).toISOString();
    const toIso = new Date(`${toDate}T23:59:59.999Z`).toISOString();
    if (connectionStatus === 'offline' || !accessToken) {
      try {
        const localRep = await buildLocalReport(posDb, activeShop, fromIso, toIso);
        setReport(localRep);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed to compute offline report');
      } finally {
        setLoading(false);
      }
      return;
    }
    try {
      const [repRes, staffRes] = await Promise.all([
        api.getReports(accessToken, activeShop.id, {
          from: fromIso,
          to: toIso,
          cashierId: cashierId || undefined,
        }),
        api.listStaff(accessToken, activeShop.id).catch(() => ({ staff: [] })),
      ]);
      setReport(repRes.report);
      setStaff(staffRes.staff);
    } catch {
      try {
        const localRep = await buildLocalReport(posDb, activeShop, fromIso, toIso);
        setReport(localRep);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed to load reports');
      }
    } finally {
      setLoading(false);
    }
  }, [activeShop, accessToken, connectionStatus, fromDate, toDate, cashierId]);

  useEffect(() => {
    void load();
  }, [load]);

  async function handleExportCsv() {
    if (!activeShop) return;
    const downloadCsv = (csvText: string) => {
      const blob = new Blob([csvText], { type: 'text/csv;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `report-${fromDate}-to-${toDate}.csv`;
      a.click();
      URL.revokeObjectURL(url);
    };
    if (connectionStatus === 'offline' || !accessToken) {
      if (report) downloadCsv(buildLocalReportCsv(report));
      return;
    }
    const fromIso = new Date(`${fromDate}T00:00:00.000Z`).toISOString();
    const toIso = new Date(`${toDate}T23:59:59.999Z`).toISOString();
    const res = await fetch(api.exportReportsCsvUrl(activeShop.id, fromIso, toIso), {
      headers: { authorization: `Bearer ${accessToken}` },
    });
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `report-${fromDate}-to-${toDate}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  function escapeHtml(text: string): string {
    return text
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function handlePrintReport() {
    if (!report) return;
    const shopTitle = escapeHtml(activeShop?.brandName ?? activeShop?.name ?? 'CounterCraft POS');
    const periodLabel = `${escapeHtml(fromDate)} to ${escapeHtml(toDate)}`;
    const money = (minor: number) => escapeHtml(formatMoney(minor, report.currency));

    const paymentRows = report.paymentBreakdown
      .map((p) => {
        const name =
          p.method === 'cash'
            ? 'Cash'
            : p.method === 'card_external'
              ? 'Card'
              : 'Mobile Money';
        return `<tr><td>${name}</td><td class="num">${p.count}</td><td class="num">${money(p.totalMinor)}</td></tr>`;
      })
      .join('');

    const periodBuckets = report.salesByPeriod?.[periodGroup] ?? [];
    const periodRows = periodBuckets
      .map(
        (b) =>
          `<tr><td>${escapeHtml(b.label)}</td><td class="num">${b.salesCount}</td><td class="num">${money(b.grossSalesMinor)}</td><td class="num">-${money(b.refundsTotalMinor)}</td><td class="num"><strong>${money(b.netSalesMinor)}</strong></td></tr>`,
      )
      .join('');

    const productRows = report.salesByProduct
      .slice(0, 25)
      .map(
        (p) =>
          `<tr><td>${escapeHtml(p.name)}</td><td>${escapeHtml(p.sku)}</td><td class="num">${p.quantitySold - p.quantityRefunded}</td><td class="num">${money(p.netRevenueMinor)}</td></tr>`,
      )
      .join('');

    const lowStockRows = report.lowStockItems
      .slice(0, 20)
      .map(
        (item) =>
          `<tr><td>${escapeHtml(item.name)}</td><td>${escapeHtml(item.sku)}</td><td class="num">${item.currentStock}</td><td class="num">${item.threshold}</td></tr>`,
      )
      .join('');

    const shiftRows = report.shiftVariance
      .slice(0, 15)
      .map(
        (sh) =>
          `<tr><td>${escapeHtml(sh.userName)}</td><td>${escapeHtml(sh.status.toUpperCase())}</td><td class="num">${money(sh.expectedCashMinor)}</td><td class="num">${sh.countedCashMinor !== null ? money(sh.countedCashMinor) : '—'}</td><td class="num">${sh.varianceMinor !== null ? money(sh.varianceMinor) : '—'}</td></tr>`,
      )
      .join('');

    const html = `<!doctype html>
<html>
  <head>
    <meta charset="utf-8" />
    <title>${shopTitle} — Sales Report (${escapeHtml(fromDate)} to ${escapeHtml(toDate)})</title>
    <style>
      @page { size: A4 portrait; margin: 14mm; }
      * { box-sizing: border-box; }
      body {
        margin: 0;
        font-family: Inter, system-ui, -apple-system, 'Segoe UI', Roboto, Arial, sans-serif;
        color: #111827;
        background: #ffffff;
        font-size: 11px;
        line-height: 1.45;
      }
      .head {
        display: flex;
        justify-content: space-between;
        align-items: flex-end;
        border-bottom: 2px solid #1e4d3b;
        padding-bottom: 10px;
        margin-bottom: 14px;
      }
      h1 { margin: 0; font-size: 20px; color: #1e4d3b; }
      .sub { color: #4b5563; font-size: 11px; margin-top: 2px; }
      .meta { text-align: right; color: #4b5563; font-size: 10px; }
      .kpis {
        display: grid;
        grid-template-columns: repeat(4, 1fr);
        gap: 10px;
        margin-bottom: 16px;
      }
      .kpi {
        border: 1px solid #d1d5db;
        border-radius: 6px;
        padding: 10px;
        background: #f9fafb;
      }
      .kpi-label {
        font-size: 9px;
        font-weight: 700;
        text-transform: uppercase;
        letter-spacing: 0.04em;
        color: #6b7280;
      }
      .kpi-val {
        font-size: 16px;
        font-weight: 800;
        margin-top: 4px;
        font-variant-numeric: tabular-nums;
      }
      h2 {
        margin: 16px 0 6px;
        font-size: 12px;
        text-transform: uppercase;
        letter-spacing: 0.05em;
        color: #1e4d3b;
        border-bottom: 1px solid #e5e7eb;
        padding-bottom: 3px;
      }
      table {
        width: 100%;
        border-collapse: collapse;
        margin-bottom: 8px;
      }
      th, td {
        border-bottom: 1px solid #e5e7eb;
        padding: 6px 6px;
        text-align: left;
      }
      th {
        background: #f3f4f6;
        font-size: 9.5px;
        text-transform: uppercase;
        letter-spacing: 0.03em;
        color: #374151;
      }
      .num { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
      .empty { color: #6b7280; font-style: italic; margin: 6px 0; }
      .foot {
        margin-top: 18px;
        padding-top: 8px;
        border-top: 1px solid #e5e7eb;
        font-size: 9px;
        color: #6b7280;
        display: flex;
        justify-content: space-between;
      }
    </style>
  </head>
  <body>
    <div class="head">
      <div>
        <h1>${shopTitle}</h1>
        <div class="sub">Sales &amp; Business Insight Report · ${periodLabel}</div>
      </div>
      <div class="meta">
        <div>Generated: ${escapeHtml(new Date(report.generatedAt).toLocaleString())}</div>
        <div>Currency: ${escapeHtml(report.currency)}</div>
      </div>
    </div>

    <div class="kpis">
      <div class="kpi">
        <div class="kpi-label">Gross Sales (${report.salesSummary.salesCount})</div>
        <div class="kpi-val">${money(report.salesSummary.grossSalesMinor)}</div>
      </div>
      <div class="kpi">
        <div class="kpi-label">Refunds (${report.salesSummary.refundsCount})</div>
        <div class="kpi-val">-${money(report.salesSummary.refundsTotalMinor)}</div>
      </div>
      <div class="kpi">
        <div class="kpi-label">Net Sales</div>
        <div class="kpi-val">${money(report.salesSummary.netSalesMinor)}</div>
      </div>
      <div class="kpi">
        <div class="kpi-label">Net Tax · Voids: ${report.salesSummary.voidsCount}</div>
        <div class="kpi-val">${money(report.salesSummary.netTaxMinor)}</div>
      </div>
    </div>

    ${
      periodRows
        ? `<h2>Sales Breakdown (${escapeHtml(periodGroup.charAt(0).toUpperCase() + periodGroup.slice(1))})</h2>
           <table>
             <thead><tr><th>Period</th><th class="num">Sales</th><th class="num">Gross</th><th class="num">Refunds</th><th class="num">Net Sales</th></tr></thead>
             <tbody>${periodRows}</tbody>
           </table>`
        : ''
    }

    <h2>Payment Methods</h2>
    ${
      paymentRows
        ? `<table>
             <thead><tr><th>Method</th><th class="num">Count</th><th class="num">Total</th></tr></thead>
             <tbody>${paymentRows}</tbody>
           </table>`
        : `<p class="empty">No payments recorded in this period.</p>`
    }

    <h2>Top Products</h2>
    ${
      productRows
        ? `<table>
             <thead><tr><th>Product</th><th>SKU</th><th class="num">Net Qty</th><th class="num">Net Revenue</th></tr></thead>
             <tbody>${productRows}</tbody>
           </table>`
        : `<p class="empty">No products sold in this period.</p>`
    }

    ${
      lowStockRows
        ? `<h2>Low-Stock Items (${report.lowStockItems.length})</h2>
           <table>
             <thead><tr><th>Product</th><th>SKU</th><th class="num">Current</th><th class="num">Threshold</th></tr></thead>
             <tbody>${lowStockRows}</tbody>
           </table>`
        : ''
    }

    ${
      shiftRows
        ? `<h2>Shifts &amp; Cash Variance</h2>
           <table>
             <thead><tr><th>Staff</th><th>Status</th><th class="num">Expected</th><th class="num">Counted</th><th class="num">Variance</th></tr></thead>
             <tbody>${shiftRows}</tbody>
           </table>`
        : ''
    }

    <div class="foot">
      <span>${shopTitle} · CounterCraft POS</span>
      <span>Reconciled: Net Sales = Gross Sales − Refunds</span>
    </div>
  </body>
</html>`;

    const frame = document.createElement('iframe');
    frame.style.position = 'fixed';
    frame.style.right = '0';
    frame.style.bottom = '0';
    frame.style.width = '0';
    frame.style.height = '0';
    frame.style.border = '0';
    document.body.appendChild(frame);

    const doc = frame.contentWindow?.document;
    if (!doc || !frame.contentWindow) {
      frame.remove();
      window.print();
      return;
    }

    doc.open();
    doc.write(html);
    doc.close();

    frame.contentWindow.focus();
    window.setTimeout(() => {
      frame.contentWindow?.print();
      window.setTimeout(() => frame.remove(), 1000);
    }, 150);
  }

  return (
    <>
      <div className="app-page-head">
        <div>
          <h1 className="app-page-title">Reports &amp; Business Insight</h1>
          <p className="app-page-sub">
            Reconciled from server sales minus refunds, stock ledger, and closed shifts.
          </p>
        </div>
        <div className="app-actions-row">
          {report && (
            <Button
              variant="brand"
              leftIcon={<MessageCircle size={16} />}
              onClick={() => {
                const top = report.salesByProduct[0];
                const lines = [
                  `*${activeShop?.brandName ?? 'CounterCraft'} — End-of-Day Summary*`,
                  `Period: ${fromDate} to ${toDate}`,
                  `Net Sales: ${formatMoney(report.salesSummary.netSalesMinor, report.currency)} (${report.salesSummary.salesCount} sales)`,
                  `Refunds: ${formatMoney(report.salesSummary.refundsTotalMinor, report.currency)} (${report.salesSummary.refundsCount})`,
                  `Net Tax: ${formatMoney(report.salesSummary.netTaxMinor, report.currency)}`,
                  ...(top
                    ? [
                        `Top Item: ${top.name} (${formatMoney(top.netRevenueMinor, report.currency)})`,
                      ]
                    : []),
                  `Low-Stock Alerts: ${report.lowStockItems.length}`,
                ];
                window.open(
                  `https://wa.me/?text=${encodeURIComponent(lines.join('\n'))}`,
                  '_blank',
                  'noopener,noreferrer',
                );
              }}
            >
              WhatsApp Summary
            </Button>
          )}
          <Button
            variant="secondary"
            leftIcon={<Download size={16} />}
            onClick={() => void handleExportCsv()}
          >
            Export CSV
          </Button>
          <Button
            variant="secondary"
            leftIcon={<Download size={16} />}
            onClick={async () => {
              if (!activeShop || !accessToken) return;
              const fromIso = new Date(`${fromDate}T00:00:00Z`).toISOString();
              const toIso = new Date(`${toDate}T23:59:59Z`).toISOString();
              const res = await fetch(api.accountingJournalCsvUrl(activeShop.id, fromIso, toIso), {
                headers: { Authorization: `Bearer ${accessToken}` },
              });
              const csv = await res.text();
              const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
              const url = URL.createObjectURL(blob);
              const a = document.createElement('a');
              a.href = url;
              a.download = `accounting-journal-${fromDate}-to-${toDate}.csv`;
              a.click();
              URL.revokeObjectURL(url);
            }}
          >
            Accounting Journal CSV
          </Button>
          <Button
            variant="secondary"
            leftIcon={<Printer size={16} />}
            disabled={!report || loading}
            onClick={handlePrintReport}
          >
            Print / PDF
          </Button>
        </div>
      </div>

      {report?.unsyncedDevicesNotice.hasWarning && report.unsyncedDevicesNotice.message && (
        <Toast
          tone="warning"
          title="Incomplete offline sync notice"
          description={report.unsyncedDevicesNotice.message}
        />
      )}

      {error && (
        <Toast
          tone="error"
          title="Report error"
          description={error}
          onDismiss={() => setError(null)}
        />
      )}

      <div className="app-card">
        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'center',
            gap: 'var(--space-2)',
            paddingBottom: 'var(--space-3)',
            borderBottom: '1px solid var(--color-border)',
          }}
        >
          <span
            className="pos-data-row__cell-label"
            style={{ marginRight: 'var(--space-2)' }}
          >
            Quick Period:
          </span>
          {(
            [
              { id: 'today', label: 'Today (Daily)' },
              { id: 'week', label: 'This Week' },
              { id: 'month', label: 'This Month' },
              { id: 'year', label: 'This Year' },
              { id: '30d', label: 'Last 30 Days' },
            ] as const
          ).map((p) => (
            <Button
              key={p.id}
              variant={activePreset === p.id ? 'brand' : 'secondary'}
              onClick={() => applyPreset(p.id)}
            >
              {p.label}
            </Button>
          ))}
        </div>
        <div className="app-form-grid">
          <Input
            label="From Date"
            type="date"
            value={fromDate}
            onChange={(e) => {
              setFromDate(e.target.value);
              setActivePreset('custom');
            }}
          />
          <Input
            label="To Date"
            type="date"
            value={toDate}
            onChange={(e) => {
              setToDate(e.target.value);
              setActivePreset('custom');
            }}
          />
          <Select
            label="Cashier Filter"
            value={cashierId}
            onChange={(e) => setCashierId(e.target.value)}
            options={[
              { value: '', label: 'All Staff' },
              ...staff.map((s) => ({ value: s.id, label: `${s.fullName} (${s.role})` })),
            ]}
          />
        </div>
      </div>

      <div className="app-actions-row">
        <Button
          variant={subTab === 'summary' ? 'brand' : 'secondary'}
          onClick={() => setSubTab('summary')}
        >
          Summary &amp; Hourly
        </Button>
        <Button
          variant={subTab === 'products' ? 'brand' : 'secondary'}
          onClick={() => setSubTab('products')}
        >
          Products &amp; Categories
        </Button>
        <Button
          variant={subTab === 'payments' ? 'brand' : 'secondary'}
          onClick={() => setSubTab('payments')}
        >
          Payments &amp; Tax
        </Button>
        <Button
          variant={subTab === 'stock' ? 'brand' : 'secondary'}
          onClick={() => setSubTab('stock')}
        >
          Stock &amp; Slow Movers
        </Button>
        <Button
          variant={subTab === 'shifts' ? 'brand' : 'secondary'}
          onClick={() => setSubTab('shifts')}
        >
          Shifts &amp; Variance
        </Button>
      </div>

      {loading || !report ? (
        <SkeletonLoader variant="row" count={4} label="Computing reports" />
      ) : subTab === 'summary' ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-4)' }}>
          <div className="app-form-grid">
            <div className="app-card">
              <span className="pos-data-row__cell-label">
                Gross Sales ({report.salesSummary.salesCount})
              </span>
              <span
                className="font-display tabular-nums"
                style={{ fontSize: 'var(--text-2xl)', fontWeight: 800 }}
              >
                {formatMoney(report.salesSummary.grossSalesMinor, report.currency)}
              </span>
            </div>
            <div className="app-card">
              <span className="pos-data-row__cell-label">
                Refunds ({report.salesSummary.refundsCount})
              </span>
              <span
                className="font-display tabular-nums"
                style={{ fontSize: 'var(--text-2xl)', fontWeight: 800 }}
              >
                -{formatMoney(report.salesSummary.refundsTotalMinor, report.currency)}
              </span>
            </div>
            <div className="app-card">
              <span className="pos-data-row__cell-label">Net Sales (Sales − Refunds)</span>
              <span
                className="font-display tabular-nums"
                style={{ fontSize: 'var(--text-2xl)', fontWeight: 800 }}
              >
                {formatMoney(report.salesSummary.netSalesMinor, report.currency)}
              </span>
            </div>
            <div className="app-card">
              <span className="pos-data-row__cell-label">
                Net Tax · Voids: {report.salesSummary.voidsCount}
              </span>
              <span
                className="font-display tabular-nums"
                style={{ fontSize: 'var(--text-2xl)', fontWeight: 800 }}
              >
                {formatMoney(report.salesSummary.netTaxMinor, report.currency)}
              </span>
            </div>
          </div>

          <div className="app-form-grid">
            {report.hourlySales.length > 0 && (
              <SalesBarChart
                title="Hourly Sales Breakdown"
                currency={report.currency}
                items={report.hourlySales.map((h) => ({
                  label: `${String(h.hour).padStart(2, '0')}:00`,
                  sublabel: `${h.salesCount} sale(s)`,
                  valueMinor: h.grossSalesMinor,
                  tone: 'brand',
                }))}
              />
            )}
            <PaymentDonutChart
              title="Payment Methods Mix"
              currency={report.currency}
              slices={report.paymentBreakdown.map((pm) => ({
                label:
                  pm.method === 'cash'
                    ? 'Cash'
                    : pm.method === 'card_external'
                      ? 'Card'
                      : 'Mobile Money',
                valueMinor: pm.totalMinor,
                color:
                  pm.method === 'cash'
                    ? 'var(--color-brand-primary)'
                    : pm.method === 'card_external'
                      ? 'var(--color-accent)'
                      : 'var(--color-warning)',
              }))}
            />
          </div>

          <section style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-3)' }}>
            <div className="dash-section-head">
              <h2 className="font-display" style={{ fontSize: 'var(--text-xl)', margin: 0 }}>
                Sales Breakdown by Period
              </h2>
              <div className="app-actions-row">
                {(
                  [
                    { id: 'daily', label: 'Daily' },
                    { id: 'weekly', label: 'Weekly' },
                    { id: 'monthly', label: 'Monthly' },
                    { id: 'yearly', label: 'Yearly' },
                  ] as const
                ).map((g) => (
                  <Button
                    key={g.id}
                    variant={periodGroup === g.id ? 'brand' : 'secondary'}
                    onClick={() => setPeriodGroup(g.id)}
                  >
                    {g.label}
                  </Button>
                ))}
              </div>
            </div>

            {(() => {
              const buckets = report.salesByPeriod?.[periodGroup] ?? [];
              if (buckets.length === 0) {
                return (
                  <EmptyState
                    mode="empty"
                    title="No sales in this period"
                    description="Try selecting This Year or Last 30 Days to see period breakdowns."
                  />
                );
              }
              return (
                <>
                  <SalesBarChart
                    title={`Net Sales (${periodGroup.charAt(0).toUpperCase() + periodGroup.slice(1)})`}
                    currency={report.currency}
                    items={buckets.map((b) => ({
                      label: b.label,
                      sublabel: `${b.salesCount} sale(s)`,
                      valueMinor: Math.max(0, b.netSalesMinor),
                      tone: 'accent',
                    }))}
                  />
                  <div className="pos-data-list">
                    {buckets.map((b) => (
                      <DataRow
                        key={b.period}
                        title={b.label}
                        subtitle={b.period}
                        cells={[
                          { label: 'Sales', value: `${b.salesCount}`, tabular: true },
                          {
                            label: 'Gross',
                            value: formatMoney(b.grossSalesMinor, report.currency),
                            tabular: true,
                          },
                          {
                            label: 'Refunds',
                            value: formatMoney(-b.refundsTotalMinor, report.currency),
                            tabular: true,
                          },
                          {
                            label: 'Net Sales',
                            value: formatMoney(b.netSalesMinor, report.currency),
                            tabular: true,
                          },
                        ]}
                      />
                    ))}
                  </div>
                </>
              );
            })()}
          </section>

          <h2 className="font-display" style={{ fontSize: 'var(--text-xl)' }}>
            Hourly Sales (UTC)
          </h2>
          <div className="pos-data-list">
            {report.hourlySales.map((h) => (
              <DataRow
                key={h.hour}
                title={`${String(h.hour).padStart(2, '0')}:00 – ${String(h.hour).padStart(2, '0')}:59`}
                cells={[
                  { label: 'Sales', value: `${h.salesCount}`, tabular: true },
                  {
                    label: 'Gross',
                    value: formatMoney(h.grossSalesMinor, report.currency),
                    tabular: true,
                  },
                ]}
              />
            ))}
          </div>
        </div>
      ) : subTab === 'products' ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-4)' }}>
          <h2 className="font-display" style={{ fontSize: 'var(--text-xl)' }}>
            By Category
          </h2>
          <div className="pos-data-list">
            {report.salesByCategory.map((c) => (
              <DataRow
                key={c.categoryName}
                title={c.categoryName}
                cells={[
                  { label: 'Net Units', value: `${c.netQuantity}`, tabular: true },
                  {
                    label: 'Net Revenue',
                    value: formatMoney(c.netRevenueMinor, report.currency),
                    tabular: true,
                  },
                ]}
              />
            ))}
          </div>
          <h2 className="font-display" style={{ fontSize: 'var(--text-xl)' }}>
            By Product
          </h2>
          <div className="pos-data-list">
            {report.salesByProduct.map((p) => (
              <DataRow
                key={p.productId}
                title={p.name}
                subtitle={`SKU ${p.sku}`}
                cells={[
                  {
                    label: 'Sold / Refunded',
                    value: `${p.quantitySold} / ${p.quantityRefunded}`,
                    tabular: true,
                  },
                  {
                    label: 'Net Revenue',
                    value: formatMoney(p.netRevenueMinor, report.currency),
                    tabular: true,
                  },
                ]}
              />
            ))}
          </div>
        </div>
      ) : subTab === 'payments' ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-4)' }}>
          <h2 className="font-display" style={{ fontSize: 'var(--text-xl)' }}>
            Payment Methods
          </h2>
          <div className="pos-data-list">
            {report.paymentBreakdown.map((p) => (
              <DataRow
                key={p.method}
                title={p.method.replace(/_/g, ' ').toUpperCase()}
                cells={[
                  { label: 'Count', value: `${p.count}`, tabular: true },
                  {
                    label: 'Net Collected',
                    value: formatMoney(p.totalMinor, report.currency),
                    tabular: true,
                  },
                ]}
              />
            ))}
          </div>
          <h2 className="font-display" style={{ fontSize: 'var(--text-xl)' }}>
            Tax Summary
          </h2>
          <div className="pos-data-list">
            {report.taxSummary.map((t) => (
              <DataRow
                key={t.taxRateBps}
                title={`${(t.taxRateBps / 100).toFixed(2)}% Tax Rate`}
                cells={[
                  {
                    label: 'Taxable Net',
                    value: formatMoney(t.taxableNetMinor, report.currency),
                    tabular: true,
                  },
                  {
                    label: 'Tax Collected',
                    value: formatMoney(t.taxCollectedMinor, report.currency),
                    tabular: true,
                  },
                ]}
              />
            ))}
          </div>
        </div>
      ) : subTab === 'stock' ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-4)' }}>
          <div className="app-form-grid">
            <div className="app-card">
              <span className="pos-data-row__cell-label">Total Stock Units</span>
              <span
                className="font-display tabular-nums"
                style={{ fontSize: 'var(--text-2xl)', fontWeight: 800 }}
              >
                {report.stockValuation.totalUnits}
              </span>
            </div>
            <div className="app-card">
              <span className="pos-data-row__cell-label">Valuation (Cost)</span>
              <span
                className="font-display tabular-nums"
                style={{ fontSize: 'var(--text-2xl)', fontWeight: 800 }}
              >
                {formatMoney(report.stockValuation.totalCostMinor, report.currency)}
              </span>
            </div>
            <div className="app-card">
              <span className="pos-data-row__cell-label">Valuation (Retail)</span>
              <span
                className="font-display tabular-nums"
                style={{ fontSize: 'var(--text-2xl)', fontWeight: 800 }}
              >
                {formatMoney(report.stockValuation.totalRetailMinor, report.currency)}
              </span>
            </div>
          </div>

          <h2 className="font-display" style={{ fontSize: 'var(--text-xl)' }}>
            Slow Movers
          </h2>
          <div className="pos-data-list">
            {report.slowMovers.map((s) => (
              <DataRow
                key={s.productId}
                title={s.name}
                subtitle={`SKU ${s.sku}`}
                cells={[
                  { label: 'Units Sold', value: `${s.unitsSoldInPeriod}`, tabular: true },
                  { label: 'On Hand', value: `${s.currentStock}`, tabular: true },
                ]}
              />
            ))}
          </div>
        </div>
      ) : (
        <div className="pos-data-list">
          {report.shiftVariance.map((sh) => (
            <DataRow
              key={sh.shiftId}
              title={sh.userName}
              subtitle={`Opened ${new Date(sh.openedAt).toLocaleString()}`}
              cells={[
                {
                  label: 'Expected',
                  value: formatMoney(sh.expectedCashMinor, report.currency),
                  tabular: true,
                },
                {
                  label: 'Counted',
                  value:
                    sh.countedCashMinor !== null
                      ? formatMoney(sh.countedCashMinor, report.currency)
                      : '—',
                  tabular: true,
                },
                {
                  label: 'Variance',
                  value:
                    sh.varianceMinor !== null ? (
                      <StatusBadge
                        tone={
                          sh.varianceMinor === 0
                            ? 'success'
                            : sh.varianceMinor < 0
                              ? 'danger'
                              : 'warning'
                        }
                        label={formatMoney(sh.varianceMinor, report.currency)}
                      />
                    ) : (
                      <StatusBadge tone="neutral" label="OPEN" />
                    ),
                },
              ]}
            />
          ))}
        </div>
      )}
    </>
  );
}
