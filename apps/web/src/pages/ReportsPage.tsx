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
            onClick={() => window.print()}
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
