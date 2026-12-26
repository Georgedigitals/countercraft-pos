import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  ArrowUpRight,
  Building2,
  CalendarClock,
  DollarSign,
  PackageCheck,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  ShoppingBag,
  TrendingUp,
} from 'lucide-react';
import {
  formatMoney,
  type DashboardDto,
  type DashboardTransactionItem,
  type OwnerDashboardResponse,
} from '@pos/shared';
import {
  Button,
  DataRow,
  EmptyState,
  Modal,
  SkeletonLoader,
  StatusBadge,
  Toast,
} from '../components/ui';
import { useAuth } from '../context/AuthContext';
import { api } from '../lib/api';
import { posDb } from '../db/posDb';
import { buildLocalDashboard } from '../db/localAnalytics';
import { SalesBarChart } from '../components/AnalyticsCharts';

function formatDeltaLabel(todayMinor: number, yesterdayMinor: number): {
  label: string;
  tone: 'up' | 'down' | 'neutral';
} {
  if (yesterdayMinor <= 0) {
    if (todayMinor > 0) return { label: '+100% vs yesterday', tone: 'up' };
    return { label: 'Tap to drill down', tone: 'neutral' };
  }
  const pct = Math.round(((todayMinor - yesterdayMinor) / yesterdayMinor) * 100);
  if (pct > 0) return { label: `+${pct}% vs yesterday`, tone: 'up' };
  if (pct < 0) return { label: `${pct}% vs yesterday`, tone: 'down' };
  return { label: '0% vs yesterday', tone: 'neutral' };
}

export function DashboardPage({
  onNavigate,
}: {
  onNavigate?: (tab: 'sell' | 'inventory' | 'reports') => void;
} = {}) {
  const { activeShop, accessToken, connectionStatus, user, setActiveShopId } = useAuth();
  const isOwner = user?.role === 'owner';
  const [viewMode, setViewMode] = useState<'shop' | 'all'>('shop');
  const [dashboard, setDashboard] = useState<DashboardDto | null>(null);
  const [ownerDashboard, setOwnerDashboard] = useState<OwnerDashboardResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [drillTitle, setDrillTitle] = useState<string | null>(null);
  const [drillItems, setDrillItems] = useState<DashboardTransactionItem[]>([]);

  const load = useCallback(async () => {
    if (!activeShop) return;
    setLoading(true);
    setError(null);
    if (connectionStatus === 'offline' || !accessToken) {
      try {
        const localDash = await buildLocalDashboard(posDb, activeShop);
        setDashboard(localDash);
        if (isOwner && viewMode === 'all') setViewMode('shop');
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed to compute offline dashboard');
      } finally {
        setLoading(false);
      }
      return;
    }
    try {
      if (isOwner && viewMode === 'all') {
        const res = await api.getOwnerDashboard(accessToken);
        setOwnerDashboard(res);
      } else {
        const res = await api.getDashboard(accessToken, activeShop.id);
        setDashboard(res.dashboard);
      }
    } catch {
      try {
        const localDash = await buildLocalDashboard(posDb, activeShop);
        setDashboard(localDash);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed to load dashboard');
      }
    } finally {
      setLoading(false);
    }
  }, [activeShop, accessToken, connectionStatus, isOwner, viewMode]);

  useEffect(() => {
    void load();
  }, [load]);

  const outOfStockCount = dashboard
    ? dashboard.lowStockAlerts.filter((i) => i.currentStock <= 0).length
    : 0;
  const lowOnlyCount = dashboard ? dashboard.lowStockAlerts.length - outOfStockCount : 0;
  const todayTrend = dashboard
    ? formatDeltaLabel(dashboard.todayNetSalesMinor, dashboard.yesterdayNetSalesMinor)
    : { label: 'Tap to drill down', tone: 'neutral' as const };

  return (
    <>
      <div className="app-page-head">
        <div>
          <h1 className="app-page-title">
            {isOwner && viewMode === 'all' ? 'Owner HQ — All Shops' : `${activeShop?.name ?? 'Shop'} Dashboard`}
          </h1>
          <p className="app-page-sub">
            {isOwner && viewMode === 'all'
              ? 'Consolidated live revenue, stock alerts, and branch performance across your retail network.'
              : 'Live counter revenue, top sellers, and inventory health — tap any sales card to inspect transactions.'}
          </p>
        </div>
        <div className="app-actions-row">
          {isOwner && (
            <>
              <Button
                variant={viewMode === 'shop' ? 'brand' : 'secondary'}
                onClick={() => setViewMode('shop')}
              >
                Current Shop
              </Button>
              <Button
                variant={viewMode === 'all' ? 'brand' : 'secondary'}
                leftIcon={<Building2 size={16} />}
                onClick={() => setViewMode('all')}
              >
                All Shops
              </Button>
            </>
          )}
          {onNavigate && (
            <Button
              variant="accent"
              leftIcon={<ShoppingBag size={16} />}
              onClick={() => onNavigate('sell')}
            >
              Open Counter
            </Button>
          )}
          <Button
            variant="secondary"
            leftIcon={<RefreshCw size={16} />}
            onClick={() => void load()}
          >
            Refresh
          </Button>
        </div>
      </div>

      {error && (
        <Toast
          tone="error"
          title="Dashboard error"
          description={error}
          onDismiss={() => setError(null)}
        />
      )}

      {dashboard?.unsyncedDevicesWarning && (
        <Toast
          tone="warning"
          title="Some devices may have unsynced sales"
          description={dashboard.unsyncedDevicesWarning}
        />
      )}

      {loading ? (
        <SkeletonLoader variant="row" count={3} label="Loading dashboard" />
      ) : isOwner && viewMode === 'all' && ownerDashboard ? (
        <>
          <div className="dash-kpi-grid">
            {ownerDashboard.totalsByCurrency.map((group) => {
              const trend = formatDeltaLabel(group.todayNetSalesMinor, group.yesterdayNetSalesMinor);
              return (
                <div key={group.currency} className="dash-kpi dash-kpi--primary">
                  <div className="dash-kpi__top">
                    <span className="dash-kpi__label">Today Net Sales ({group.currency})</span>
                    <span className="dash-kpi__icon" aria-hidden="true">
                      <DollarSign size={18} />
                    </span>
                  </div>
                  <div className="dash-kpi__value tabular-nums">
                    {formatMoney(group.todayNetSalesMinor, group.currency)}
                  </div>
                  <div className="dash-kpi__foot">
                    <span className="dash-kpi__meta tabular-nums">
                      {group.todaySalesCount} sale(s) · Yesterday{' '}
                      {formatMoney(group.yesterdayNetSalesMinor, group.currency)}
                    </span>
                    <span className={`dash-trend dash-trend--${trend.tone}`}>{trend.label}</span>
                  </div>
                </div>
              );
            })}

            <div className="dash-kpi">
              <div className="dash-kpi__top">
                <span className="dash-kpi__label">Active Branches</span>
                <span className="dash-kpi__icon" aria-hidden="true">
                  <Building2 size={18} />
                </span>
              </div>
              <div className="dash-kpi__value tabular-nums">{ownerDashboard.shopCount}</div>
              <div className="dash-kpi__foot">
                <span className="dash-kpi__meta">Synced multi-branch network</span>
              </div>
            </div>

            <div className="dash-kpi">
              <div className="dash-kpi__top">
                <span className="dash-kpi__label">Total Low-Stock Items</span>
                <span
                  className={`dash-kpi__icon ${ownerDashboard.totalLowStockCount > 0 ? 'dash-kpi__icon--warning' : 'dash-kpi__icon--success'}`}
                  aria-hidden="true"
                >
                  <AlertTriangle size={18} />
                </span>
              </div>
              <div className="dash-kpi__value tabular-nums">
                {ownerDashboard.totalLowStockCount}
              </div>
              <div className="dash-kpi__foot">
                <span className="dash-kpi__meta">
                  Across {ownerDashboard.shopCount} active shop(s)
                </span>
              </div>
            </div>

            <div className="dash-kpi">
              <div className="dash-kpi__top">
                <span className="dash-kpi__label">Negative-Stock Reviews</span>
                <span
                  className={`dash-kpi__icon ${ownerDashboard.totalOpenNegativeStockCount > 0 ? 'dash-kpi__icon--danger' : 'dash-kpi__icon--success'}`}
                  aria-hidden="true"
                >
                  {ownerDashboard.totalOpenNegativeStockCount > 0 ? (
                    <ShieldAlert size={18} />
                  ) : (
                    <ShieldCheck size={18} />
                  )}
                </span>
              </div>
              <div className="dash-kpi__value tabular-nums">
                {ownerDashboard.totalOpenNegativeStockCount}
              </div>
              <div className="dash-kpi__foot">
                <span className="dash-kpi__meta">
                  {ownerDashboard.totalOpenNegativeStockCount === 0
                    ? 'All stock ledgers reconciled'
                    : 'Requires manager review'}
                </span>
              </div>
            </div>
          </div>

          {ownerDashboard.shops.length > 0 && ownerDashboard.totalsByCurrency.length === 1 && (
            <SalesBarChart
              title="Today's Net Sales by Branch"
              currency={ownerDashboard.totalsByCurrency[0]!.currency}
              items={ownerDashboard.shops.map((sh) => ({
                label: sh.shopName,
                sublabel: `${sh.todaySalesCount} sale(s)`,
                valueMinor: Math.max(0, sh.todayNetSalesMinor),
                tone: 'brand',
              }))}
            />
          )}

          <section style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-3)' }}>
            <div className="dash-section-head">
              <h2 className="font-display" style={{ fontSize: 'var(--text-xl)' }}>
                Branch Breakdown
              </h2>
              <StatusBadge tone="neutral" label={`${ownerDashboard.shops.length} BRANCHES`} />
            </div>
            <div className="pos-data-list">
              {ownerDashboard.shops.map((sh) => (
                <DataRow
                  key={sh.shopId}
                  title={sh.shopName}
                  subtitle={`${sh.todaySalesCount} sale(s) today · Yesterday ${formatMoney(sh.yesterdayNetSalesMinor, sh.currency)}`}
                  cells={[
                    {
                      label: 'Today Net',
                      value: formatMoney(sh.todayNetSalesMinor, sh.currency),
                      tabular: true,
                    },
                    {
                      label: 'Low Stock',
                      value: `${sh.lowStockCount}`,
                      tabular: true,
                    },
                    {
                      label: 'Neg Stock',
                      value:
                        sh.openNegativeStockCount > 0 ? (
                          <StatusBadge tone="danger" label={`${sh.openNegativeStockCount} OPEN`} />
                        ) : (
                          <StatusBadge tone="success" label="CLEAR" />
                        ),
                    },
                  ]}
                  trailing={
                    <Button
                      variant="secondary"
                      onClick={() => {
                        setActiveShopId(sh.shopId);
                        setViewMode('shop');
                      }}
                    >
                      Inspect Shop
                    </Button>
                  }
                />
              ))}
            </div>
          </section>
        </>
      ) : !dashboard ? (
        <SkeletonLoader variant="row" count={3} label="Loading dashboard" />
      ) : (
        <>
          <div className="dash-kpi-grid">
            <button
              type="button"
              className="dash-kpi dash-kpi--primary dash-kpi--interactive"
              onClick={() => {
                setDrillTitle('Today Transactions');
                setDrillItems(dashboard.todayTransactions);
              }}
            >
              <div className="dash-kpi__top">
                <span className="dash-kpi__label">Today Net Sales</span>
                <span className="dash-kpi__icon" aria-hidden="true">
                  <TrendingUp size={18} />
                </span>
              </div>
              <div className="dash-kpi__value tabular-nums">
                {formatMoney(dashboard.todayNetSalesMinor, dashboard.currency)}
              </div>
              <div className="dash-kpi__foot">
                <span className="dash-kpi__meta tabular-nums">
                  {dashboard.todaySalesCount} sale(s) · {dashboard.todayTransactions.length} entries
                </span>
                <span className={`dash-trend dash-trend--${todayTrend.tone}`}>
                  {todayTrend.label} <ArrowUpRight size={12} />
                </span>
              </div>
            </button>

            <button
              type="button"
              className="dash-kpi dash-kpi--interactive"
              onClick={() => {
                setDrillTitle('Yesterday Transactions');
                setDrillItems(dashboard.yesterdayTransactions);
              }}
            >
              <div className="dash-kpi__top">
                <span className="dash-kpi__label">Yesterday Net Sales</span>
                <span className="dash-kpi__icon" aria-hidden="true">
                  <CalendarClock size={18} />
                </span>
              </div>
              <div className="dash-kpi__value tabular-nums">
                {formatMoney(dashboard.yesterdayNetSalesMinor, dashboard.currency)}
              </div>
              <div className="dash-kpi__foot">
                <span className="dash-kpi__meta tabular-nums">
                  {dashboard.yesterdaySalesCount} completed sale(s)
                </span>
                <span className="dash-kpi__meta" style={{ fontWeight: 700, color: 'var(--color-brand-primary)' }}>
                  Inspect →
                </span>
              </div>
            </button>

            <button
              type="button"
              className="dash-kpi dash-kpi--interactive"
              onClick={() => onNavigate?.('inventory')}
            >
              <div className="dash-kpi__top">
                <span className="dash-kpi__label">Low-Stock Alerts</span>
                <span
                  className={`dash-kpi__icon ${dashboard.lowStockAlerts.length > 0 ? 'dash-kpi__icon--warning' : 'dash-kpi__icon--success'}`}
                  aria-hidden="true"
                >
                  {dashboard.lowStockAlerts.length > 0 ? (
                    <AlertTriangle size={18} />
                  ) : (
                    <PackageCheck size={18} />
                  )}
                </span>
              </div>
              <div className="dash-kpi__value tabular-nums">
                {dashboard.lowStockAlerts.length}
              </div>
              <div className="dash-kpi__foot">
                <span className="dash-kpi__meta">
                  {outOfStockCount > 0
                    ? `${outOfStockCount} out of stock · ${lowOnlyCount} low`
                    : dashboard.lowStockAlerts.length > 0
                      ? `${lowOnlyCount} item(s) below threshold`
                      : 'All catalogue items healthy'}
                </span>
              </div>
            </button>

            <div className="dash-kpi">
              <div className="dash-kpi__top">
                <span className="dash-kpi__label">Negative-Stock Reviews</span>
                <span
                  className={`dash-kpi__icon ${dashboard.openNegativeStockCount > 0 ? 'dash-kpi__icon--danger' : 'dash-kpi__icon--success'}`}
                  aria-hidden="true"
                >
                  {dashboard.openNegativeStockCount > 0 ? (
                    <ShieldAlert size={18} />
                  ) : (
                    <ShieldCheck size={18} />
                  )}
                </span>
              </div>
              <div className="dash-kpi__value tabular-nums">
                {dashboard.openNegativeStockCount}
              </div>
              <div className="dash-kpi__foot">
                <span className="dash-kpi__meta">
                  {dashboard.openNegativeStockCount === 0
                    ? 'Ledger reconciled · zero discrepancies'
                    : 'Action needed in Audit & Safety'}
                </span>
              </div>
            </div>
          </div>

          {dashboard.periodTotals && (
            <div className="dash-period-strip">
              <div className="dash-period-item">
                <span className="dash-period-item__label">This Week (Mon–Today)</span>
                <span className="dash-period-item__value tabular-nums">
                  {formatMoney(dashboard.periodTotals.weekNetSalesMinor, dashboard.currency)}
                </span>
                <span className="dash-period-item__meta tabular-nums">
                  {dashboard.periodTotals.weekSalesCount} sale(s)
                </span>
              </div>
              <div className="dash-period-item">
                <span className="dash-period-item__label">This Month</span>
                <span className="dash-period-item__value tabular-nums">
                  {formatMoney(dashboard.periodTotals.monthNetSalesMinor, dashboard.currency)}
                </span>
                <span className="dash-period-item__meta tabular-nums">
                  {dashboard.periodTotals.monthSalesCount} sale(s)
                </span>
              </div>
              <div className="dash-period-item">
                <span className="dash-period-item__label">This Year</span>
                <span className="dash-period-item__value tabular-nums">
                  {formatMoney(dashboard.periodTotals.yearNetSalesMinor, dashboard.currency)}
                </span>
                <span className="dash-period-item__meta tabular-nums">
                  {dashboard.periodTotals.yearSalesCount} sale(s)
                </span>
              </div>
              {onNavigate && (
                <div className="dash-period-cta">
                  <Button
                    variant="secondary"
                    rightIcon={<ArrowRight size={15} />}
                    onClick={() => onNavigate('reports')}
                  >
                    Full Reports
                  </Button>
                </div>
              )}
            </div>
          )}

          <div className="dash-analytics-grid">
            {dashboard.recentDailySales && dashboard.recentDailySales.length > 0 ? (
              <SalesBarChart
                title="Last 7 Days Net Sales Trend"
                currency={dashboard.currency}
                items={dashboard.recentDailySales.map((d) => ({
                  label: d.label,
                  sublabel: `${d.salesCount} sale(s)`,
                  valueMinor: Math.max(0, d.netSalesMinor),
                  tone: d.period === new Date().toISOString().slice(0, 10) ? 'accent' : 'brand',
                }))}
              />
            ) : (
              <SalesBarChart
                title="Today vs. Yesterday Net Sales"
                currency={dashboard.currency}
                items={[
                  {
                    label: 'Today',
                    sublabel: `${dashboard.todaySalesCount} sale(s)`,
                    valueMinor: Math.max(0, dashboard.todayNetSalesMinor),
                    tone: 'accent',
                  },
                  {
                    label: 'Yesterday',
                    sublabel: `${dashboard.yesterdaySalesCount} sale(s)`,
                    valueMinor: Math.max(0, dashboard.yesterdayNetSalesMinor),
                    tone: 'muted',
                  },
                ]}
              />
            )}

            {dashboard.topProducts.length > 0 ? (
              <SalesBarChart
                title="Top Products Revenue Today"
                currency={dashboard.currency}
                items={dashboard.topProducts.map((p) => ({
                  label: p.name,
                  sublabel: `${p.quantitySold} sold`,
                  valueMinor: Math.max(0, p.revenueMinor),
                  tone: 'brand',
                }))}
              />
            ) : (
              <div className="app-card" style={{ justifyContent: 'space-between' }}>
                <div className="dash-section-head">
                  <h3 className="font-display" style={{ fontSize: 'var(--text-base)', margin: 0 }}>
                    Stock Attention Summary
                  </h3>
                  <StatusBadge
                    tone={outOfStockCount > 0 ? 'danger' : lowOnlyCount > 0 ? 'warning' : 'success'}
                    label={
                      outOfStockCount > 0
                        ? `${outOfStockCount} OUT OF STOCK`
                        : lowOnlyCount > 0
                          ? 'RESTOCK SOON'
                          : 'ALL HEALTHY'
                    }
                  />
                </div>
                <div className="dash-health-grid">
                  <div className="dash-health-tile">
                    <span className="pos-data-row__cell-label">Out of Stock</span>
                    <span
                      className="font-display tabular-nums"
                      style={{
                        fontSize: 'var(--text-2xl)',
                        fontWeight: 800,
                        color: outOfStockCount > 0 ? 'var(--color-status-danger-ink)' : 'var(--color-ink)',
                      }}
                    >
                      {outOfStockCount}
                    </span>
                  </div>
                  <div className="dash-health-tile">
                    <span className="pos-data-row__cell-label">Low Stock</span>
                    <span
                      className="font-display tabular-nums"
                      style={{
                        fontSize: 'var(--text-2xl)',
                        fontWeight: 800,
                        color: lowOnlyCount > 0 ? '#b45309' : 'var(--color-ink)',
                      }}
                    >
                      {lowOnlyCount}
                    </span>
                  </div>
                </div>
                <p className="app-page-sub" style={{ margin: 0 }}>
                  Top-selling products chart appears here automatically after your first sale today.
                </p>
              </div>
            )}
          </div>

          {dashboard.topProducts.length > 0 && (
            <section style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-3)' }}>
              <div className="dash-section-head">
                <h2 className="font-display" style={{ fontSize: 'var(--text-xl)' }}>
                  Top Products Today
                </h2>
                <StatusBadge tone="neutral" label={`${dashboard.topProducts.length} ITEMS`} />
              </div>
              <div className="pos-data-list">
                {dashboard.topProducts.map((p) => (
                  <DataRow
                    key={p.productId}
                    title={p.name}
                    subtitle={`SKU ${p.sku}`}
                    cells={[
                      { label: 'Net Qty', value: `${p.quantitySold}`, tabular: true },
                      {
                        label: 'Net Revenue',
                        value: formatMoney(p.revenueMinor, dashboard.currency),
                        tabular: true,
                      },
                    ]}
                  />
                ))}
              </div>
            </section>
          )}

          {dashboard.lowStockAlerts.length > 0 && (
            <section style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-3)' }}>
              <div className="dash-section-head">
                <h2 className="font-display" style={{ fontSize: 'var(--text-xl)' }}>
                  Low-Stock Alerts
                </h2>
                <StatusBadge
                  tone={outOfStockCount > 0 ? 'danger' : 'warning'}
                  label={`${dashboard.lowStockAlerts.length} NEED ATTENTION`}
                />
              </div>
              <div className="dash-alerts-grid">
                {dashboard.lowStockAlerts.map((item) => (
                  <div key={item.productId} className="dash-alert-card">
                    <div className="dash-alert-card__left">
                      <div className="dash-alert-card__name">{item.name}</div>
                      <div className="dash-alert-card__sku">SKU {item.sku}</div>
                    </div>
                    <div className="dash-alert-card__right">
                      <div style={{ textAlign: 'right' }}>
                        <div className="pos-data-row__cell-label">Stock</div>
                        <div className="dash-stock-num tabular-nums">{item.currentStock}</div>
                      </div>
                      <StatusBadge
                        tone={item.currentStock <= 0 ? 'danger' : 'warning'}
                        label={
                          item.currentStock < 0
                            ? 'NEGATIVE'
                            : item.currentStock === 0
                              ? 'OUT OF STOCK'
                              : 'LOW STOCK'
                        }
                      />
                    </div>
                  </div>
                ))}
              </div>
            </section>
          )}
        </>
      )}

      <Modal
        open={Boolean(drillTitle)}
        onClose={() => setDrillTitle(null)}
        title={drillTitle ?? 'Transactions'}
      >
        {drillItems.length === 0 ? (
          <EmptyState
            mode="empty"
            title="No transactions in this period"
            description="No sales or refunds were recorded."
          />
        ) : (
          <div className="pos-data-list">
            {drillItems.map((tx) => (
              <DataRow
                key={tx.id}
                title={tx.reference}
                subtitle={`${tx.kind === 'refund' ? 'Approved by ' : 'Cashier: '}${tx.cashierName} · ${new Date(tx.createdAt).toLocaleString()}`}
                cells={[
                  {
                    label: 'Type',
                    value: (
                      <StatusBadge
                        tone={tx.kind === 'refund' ? 'danger' : 'success'}
                        label={tx.kind.toUpperCase()}
                      />
                    ),
                  },
                  {
                    label: 'Amount',
                    value: formatMoney(tx.amountMinor, dashboard?.currency ?? 'USD'),
                    tabular: true,
                  },
                ]}
              />
            ))}
          </div>
        )}
      </Modal>
    </>
  );
}
