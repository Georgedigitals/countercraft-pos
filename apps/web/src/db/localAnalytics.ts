import type {
  DashboardDto,
  DashboardTransactionItem,
  PaymentMethod,
  SalesPeriodBucket,
  ShopReportDto,
  ShopSettingsDto,
} from '@pos/shared';
import type { PosLocalDb } from './posDb';
import { getLocalProductsWithStock } from './localSales';

const MONTH_NAMES = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
];

function formatDayLabel(date: Date): string {
  return `${MONTH_NAMES[date.getUTCMonth()]} ${date.getUTCDate()}`;
}

function getMondayStartUtc(date: Date): Date {
  const d = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  const day = d.getUTCDay();
  const diff = day === 0 ? -6 : 1 - day;
  d.setUTCDate(d.getUTCDate() + diff);
  return d;
}

function buildSalesByPeriod(
  saleRows: Array<{ createdAt: string; grandTotalMinor: number }>,
  refundRows: Array<{ createdAt: string; totalMinor: number }>,
): {
  daily: SalesPeriodBucket[];
  weekly: SalesPeriodBucket[];
  monthly: SalesPeriodBucket[];
  yearly: SalesPeriodBucket[];
} {
  const dailyMap = new Map<string, SalesPeriodBucket>();
  const weeklyMap = new Map<string, SalesPeriodBucket>();
  const monthlyMap = new Map<string, SalesPeriodBucket>();
  const yearlyMap = new Map<string, SalesPeriodBucket>();

  const ensure = (map: Map<string, SalesPeriodBucket>, key: string, label: string) => {
    let entry = map.get(key);
    if (!entry) {
      entry = {
        period: key,
        label,
        salesCount: 0,
        grossSalesMinor: 0,
        refundsTotalMinor: 0,
        netSalesMinor: 0,
      };
      map.set(key, entry);
    }
    return entry;
  };

  const keysForDate = (dt: Date) => {
    const y = dt.getUTCFullYear();
    const m = String(dt.getUTCMonth() + 1).padStart(2, '0');
    const day = String(dt.getUTCDate()).padStart(2, '0');
    const dailyKey = `${y}-${m}-${day}`;
    const mon = getMondayStartUtc(dt);
    const weeklyKey = `${mon.getUTCFullYear()}-${String(mon.getUTCMonth() + 1).padStart(2, '0')}-${String(mon.getUTCDate()).padStart(2, '0')}`;
    const monthlyKey = `${y}-${m}`;
    const yearlyKey = `${y}`;
    return {
      dailyKey,
      dailyLabel: formatDayLabel(dt),
      weeklyKey,
      weeklyLabel: `Wk ${formatDayLabel(mon)}`,
      monthlyKey,
      monthlyLabel: `${MONTH_NAMES[dt.getUTCMonth()]} ${y}`,
      yearlyKey,
      yearlyLabel: yearlyKey,
    };
  };

  for (const s of saleRows) {
    const k = keysForDate(new Date(s.createdAt));
    for (const [map, key, label] of [
      [dailyMap, k.dailyKey, k.dailyLabel],
      [weeklyMap, k.weeklyKey, k.weeklyLabel],
      [monthlyMap, k.monthlyKey, k.monthlyLabel],
      [yearlyMap, k.yearlyKey, k.yearlyLabel],
    ] as const) {
      const b = ensure(map, key, label);
      b.salesCount += 1;
      b.grossSalesMinor += s.grandTotalMinor;
      b.netSalesMinor += s.grandTotalMinor;
    }
  }

  for (const r of refundRows) {
    const k = keysForDate(new Date(r.createdAt));
    for (const [map, key, label] of [
      [dailyMap, k.dailyKey, k.dailyLabel],
      [weeklyMap, k.weeklyKey, k.weeklyLabel],
      [monthlyMap, k.monthlyKey, k.monthlyLabel],
      [yearlyMap, k.yearlyKey, k.yearlyLabel],
    ] as const) {
      const b = ensure(map, key, label);
      b.refundsTotalMinor += r.totalMinor;
      b.netSalesMinor -= r.totalMinor;
    }
  }

  const sortAsc = (map: Map<string, SalesPeriodBucket>) =>
    Array.from(map.values()).sort((a, b) => a.period.localeCompare(b.period));

  return {
    daily: sortAsc(dailyMap),
    weekly: sortAsc(weeklyMap),
    monthly: sortAsc(monthlyMap),
    yearly: sortAsc(yearlyMap),
  };
}

export async function buildLocalReport(
  db: PosLocalDb,
  shop: ShopSettingsDto,
  fromIso: string,
  toIso: string,
): Promise<ShopReportDto> {
  const fromMs = new Date(fromIso).getTime();
  const toMs = new Date(toIso).getTime();

  const [{ categories, products }, allSales, allCorrections, allShifts, pendingOutbox] =
    await Promise.all([
      getLocalProductsWithStock(db, shop.id),
      db.sales.where('shopId').equals(shop.id).toArray(),
      db.corrections.where('shopId').equals(shop.id).toArray(),
      db.shifts.where('shopId').equals(shop.id).toArray(),
      db.outbox
        .where('shopId')
        .equals(shop.id)
        .filter((o) => o.status === 'pending' || o.status === 'failed')
        .count(),
    ]);

  const periodSales = allSales.filter((s) => {
    const t = new Date(s.createdAt).getTime();
    return t >= fromMs && t <= toMs;
  });
  const periodRefunds = allCorrections.filter((c) => {
    const t = new Date(c.createdAt).getTime();
    return c.type === 'refund' && t >= fromMs && t <= toMs;
  });
  const periodVoids = allCorrections.filter((c) => {
    const t = new Date(c.createdAt).getTime();
    return c.type === 'void' && t >= fromMs && t <= toMs;
  });
  const periodShifts = allShifts.filter((sh) => {
    const t = new Date(sh.openedAt).getTime();
    return t >= fromMs && t <= toMs;
  });

  const grossSalesMinor = periodSales.reduce((a, s) => a + s.grandTotalMinor, 0);
  const refundsTotalMinor = periodRefunds.reduce((a, r) => a + r.totalMinor, 0);
  const grossTaxMinor = periodSales.reduce((a, s) => a + s.taxTotalMinor, 0);
  const discountsTotalMinor = periodSales.reduce(
    (a, s) => a + s.lineDiscountTotalMinor + s.saleDiscountMinor,
    0,
  );

  const catMap = new Map(categories.map((c) => [c.id, c.name]));
  const prodMap = new Map(products.map((p) => [p.id, p]));

  const byProduct = new Map<
    string,
    {
      productId: string;
      name: string;
      sku: string;
      quantitySold: number;
      quantityRefunded: number;
      netRevenueMinor: number;
    }
  >();

  const hourlyMap = new Map<number, { hour: number; salesCount: number; grossSalesMinor: number }>();
  const payMap = new Map<PaymentMethod, { method: PaymentMethod; totalMinor: number; count: number }>();
  const taxMap = new Map<number, { taxRateBps: number; taxableNetMinor: number; taxCollectedMinor: number }>();

  for (const s of periodSales) {
    const hr = new Date(s.createdAt).getUTCHours();
    const hEntry = hourlyMap.get(hr) ?? { hour: hr, salesCount: 0, grossSalesMinor: 0 };
    hEntry.salesCount += 1;
    hEntry.grossSalesMinor += s.grandTotalMinor;
    hourlyMap.set(hr, hEntry);

    let changeApplied = false;
    for (const p of s.payments) {
      const m = p.method as PaymentMethod;
      const pEntry = payMap.get(m) ?? { method: m, totalMinor: 0, count: 0 };
      let netAmt = p.amountMinor;
      if (m === 'cash' && !changeApplied) {
        netAmt -= s.changeDueMinor;
        changeApplied = true;
      }
      pEntry.totalMinor += netAmt;
      pEntry.count += 1;
      payMap.set(m, pEntry);
    }

    for (const item of s.items) {
      const prodEntry = byProduct.get(item.productId) ?? {
        productId: item.productId,
        name: item.productNameSnapshot,
        sku: item.skuSnapshot,
        quantitySold: 0,
        quantityRefunded: 0,
        netRevenueMinor: 0,
      };
      prodEntry.quantitySold += item.quantity;
      prodEntry.netRevenueMinor += item.lineTotalMinor;
      byProduct.set(item.productId, prodEntry);

      const tEntry = taxMap.get(item.taxRateBpsSnapshot) ?? {
        taxRateBps: item.taxRateBpsSnapshot,
        taxableNetMinor: 0,
        taxCollectedMinor: 0,
      };
      tEntry.taxableNetMinor += item.lineNetMinor;
      tEntry.taxCollectedMinor += item.lineTaxMinor;
      taxMap.set(item.taxRateBpsSnapshot, tEntry);
    }
  }

  const salesByProduct = Array.from(byProduct.values()).sort(
    (a, b) => b.netRevenueMinor - a.netRevenueMinor,
  );

  const byCategory = new Map<string, { categoryName: string; netQuantity: number; netRevenueMinor: number }>();
  for (const ps of salesByProduct) {
    const prod = prodMap.get(ps.productId);
    const catName = prod?.categoryId ? (catMap.get(prod.categoryId) ?? 'Uncategorised') : 'Uncategorised';
    const cEntry = byCategory.get(catName) ?? { categoryName: catName, netQuantity: 0, netRevenueMinor: 0 };
    cEntry.netQuantity += ps.quantitySold - ps.quantityRefunded;
    cEntry.netRevenueMinor += ps.netRevenueMinor;
    byCategory.set(catName, cEntry);
  }

  let totalUnits = 0;
  let totalCostMinor = 0;
  let totalRetailMinor = 0;
  const lowStockItems: ShopReportDto['lowStockItems'] = [];
  const slowMovers: ShopReportDto['slowMovers'] = [];

  for (const p of products) {
    if (p.status !== 'active') continue;
    const qty = p.currentStock;
    const posQty = Math.max(0, qty);
    totalUnits += posQty;
    totalCostMinor += posQty * p.costPriceMinor;
    totalRetailMinor += posQty * p.priceMinor;
    const threshold = p.lowStockThreshold ?? shop.lowStockDefaultThreshold;
    if (qty <= threshold) {
      lowStockItems.push({
        productId: p.id,
        name: p.name,
        sku: p.sku,
        currentStock: qty,
        threshold,
      });
    }
    slowMovers.push({
      productId: p.id,
      name: p.name,
      sku: p.sku,
      currentStock: qty,
      unitsSoldInPeriod: byProduct.get(p.id)?.quantitySold ?? 0,
    });
  }
  slowMovers.sort((a, b) => a.unitsSoldInPeriod - b.unitsSoldInPeriod);

  return {
    shopId: shop.id,
    currency: shop.currency,
    from: fromIso,
    to: toIso,
    generatedAt: new Date().toISOString(),
    unsyncedDevicesNotice: {
      hasWarning: true,
      activeDevicesCount: 1,
      staleDevices: [],
      message: `Offline local report — computed from this device's IndexedDB cache${pendingOutbox > 0 ? ` (${pendingOutbox} queued change(s) pending sync)` : ''}. Sales from other branches/terminals will merge once reconnected.`,
    },
    salesSummary: {
      salesCount: periodSales.length,
      grossSalesMinor,
      refundsCount: periodRefunds.length,
      refundsTotalMinor,
      netSalesMinor: grossSalesMinor - refundsTotalMinor,
      netTaxMinor: grossTaxMinor,
      discountsTotalMinor,
      voidsCount: periodVoids.length,
    },
    salesByProduct,
    salesByCategory: Array.from(byCategory.values()).sort(
      (a, b) => b.netRevenueMinor - a.netRevenueMinor,
    ),
    hourlySales: Array.from(hourlyMap.values()).sort((a, b) => a.hour - b.hour),
    salesByPeriod: buildSalesByPeriod(periodSales, periodRefunds),
    paymentBreakdown: Array.from(payMap.values()),
    taxSummary: Array.from(taxMap.values()).sort((a, b) => a.taxRateBps - b.taxRateBps),
    stockValuation: { totalUnits, totalCostMinor, totalRetailMinor },
    lowStockItems: lowStockItems.sort((a, b) => a.currentStock - b.currentStock),
    slowMovers: slowMovers.slice(0, 15),
    shiftVariance: periodShifts
      .sort((a, b) => b.openedAt.localeCompare(a.openedAt))
      .map((sh) => ({
        shiftId: sh.id,
        userName: sh.userName,
        status: sh.status,
        expectedCashMinor: sh.expectedCashMinor,
        countedCashMinor: sh.countedCashMinor ?? null,
        varianceMinor: sh.varianceMinor ?? null,
        openedAt: sh.openedAt,
        closedAt: sh.closedAt ?? null,
      })),
  };
}

export async function buildLocalDashboard(
  db: PosLocalDb,
  shop: ShopSettingsDto,
): Promise<DashboardDto> {
  const now = new Date();
  const startToday = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const startYesterday = new Date(startToday.getTime() - 86_400_000);
  const startWeek = getMondayStartUtc(now);
  const startMonth = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const startYear = new Date(Date.UTC(now.getUTCFullYear(), 0, 1));
  const start7Days = new Date(startToday.getTime() - 6 * 86_400_000);

  const [{ products }, allSales, allCorrections, todayReport, pendingOutbox] = await Promise.all([
    getLocalProductsWithStock(db, shop.id),
    db.sales.where('shopId').equals(shop.id).toArray(),
    db.corrections.where('shopId').equals(shop.id).toArray(),
    buildLocalReport(db, shop, startToday.toISOString(), now.toISOString()),
    db.outbox
      .where('shopId')
      .equals(shop.id)
      .filter((o) => o.status === 'pending' || o.status === 'failed')
      .count(),
  ]);

  const inRange = (iso: string, start: Date, end?: Date) => {
    const t = new Date(iso).getTime();
    return t >= start.getTime() && (!end || t < end.getTime());
  };

  const todaySales = allSales.filter((s) => inRange(s.createdAt, startToday));
  const yesterdaySales = allSales.filter((s) => inRange(s.createdAt, startYesterday, startToday));
  const todayRefunds = allCorrections.filter(
    (c) => c.type === 'refund' && inRange(c.createdAt, startToday),
  );
  const yesterdayRefunds = allCorrections.filter(
    (c) => c.type === 'refund' && inRange(c.createdAt, startYesterday, startToday),
  );

  const calcSince = (since: Date) => {
    const sList = allSales.filter((s) => inRange(s.createdAt, since));
    const rList = allCorrections.filter((c) => c.type === 'refund' && inRange(c.createdAt, since));
    return {
      count: sList.length,
      netMinor:
        sList.reduce((a, s) => a + s.grandTotalMinor, 0) -
        rList.reduce((a, r) => a + r.totalMinor, 0),
    };
  };

  const recentDailyMap = new Map<string, SalesPeriodBucket>();
  for (let i = 0; i < 7; i += 1) {
    const dt = new Date(start7Days.getTime() + i * 86_400_000);
    const key = dt.toISOString().slice(0, 10);
    recentDailyMap.set(key, {
      period: key,
      label: formatDayLabel(dt),
      salesCount: 0,
      grossSalesMinor: 0,
      refundsTotalMinor: 0,
      netSalesMinor: 0,
    });
  }
  for (const s of allSales) {
    const b = recentDailyMap.get(s.createdAt.slice(0, 10));
    if (b) {
      b.salesCount += 1;
      b.grossSalesMinor += s.grandTotalMinor;
      b.netSalesMinor += s.grandTotalMinor;
    }
  }
  for (const r of allCorrections) {
    if (r.type !== 'refund') continue;
    const b = recentDailyMap.get(r.createdAt.slice(0, 10));
    if (b) {
      b.refundsTotalMinor += r.totalMinor;
      b.netSalesMinor -= r.totalMinor;
    }
  }

  const mapTx = (
    sList: typeof todaySales,
    rList: typeof todayRefunds,
  ): DashboardTransactionItem[] =>
    [
      ...sList.map((s) => ({
        id: s.id,
        kind: 'sale' as const,
        reference: s.receiptNumber,
        cashierName: s.cashierName,
        amountMinor: s.grandTotalMinor,
        createdAt: s.createdAt,
      })),
      ...rList.map((r) => ({
        id: r.id,
        kind: 'refund' as const,
        reference: `REFUND (${r.reason.length > 28 ? `${r.reason.slice(0, 27)}…` : r.reason})`,
        cashierName: 'Local Refund',
        amountMinor: -r.totalMinor,
        createdAt: r.createdAt,
      })),
    ].sort((a, b) => b.createdAt.localeCompare(a.createdAt));

  const todayNetSalesMinor =
    todaySales.reduce((a, s) => a + s.grandTotalMinor, 0) -
    todayRefunds.reduce((a, r) => a + r.totalMinor, 0);
  const yesterdayNetSalesMinor =
    yesterdaySales.reduce((a, s) => a + s.grandTotalMinor, 0) -
    yesterdayRefunds.reduce((a, r) => a + r.totalMinor, 0);

  const weekStats = calcSince(startWeek);
  const monthStats = calcSince(startMonth);
  const yearStats = calcSince(startYear);

  return {
    shopId: shop.id,
    currency: shop.currency,
    todayNetSalesMinor,
    todaySalesCount: todaySales.length,
    yesterdayNetSalesMinor,
    yesterdaySalesCount: yesterdaySales.length,
    periodTotals: {
      weekNetSalesMinor: weekStats.netMinor,
      weekSalesCount: weekStats.count,
      monthNetSalesMinor: monthStats.netMinor,
      monthSalesCount: monthStats.count,
      yearNetSalesMinor: yearStats.netMinor,
      yearSalesCount: yearStats.count,
    },
    recentDailySales: Array.from(recentDailyMap.values()),
    topProducts: todayReport.salesByProduct.slice(0, 5).map((p) => ({
      productId: p.productId,
      name: p.name,
      sku: p.sku,
      quantitySold: p.quantitySold - p.quantityRefunded,
      revenueMinor: p.netRevenueMinor,
    })),
    lowStockAlerts: todayReport.lowStockItems.slice(0, 8).map((l) => ({
      productId: l.productId,
      name: l.name,
      sku: l.sku,
      currentStock: l.currentStock,
    })),
    openNegativeStockCount: products.filter((p) => p.status === 'active' && p.currentStock < 0)
      .length,
    unsyncedDevicesWarning: `Offline snapshot from this device${pendingOutbox > 0 ? ` · ${pendingOutbox} change(s) queued to auto-sync` : ''}. Totals from other devices merge once reconnected.`,
    todayTransactions: mapTx(todaySales, todayRefunds),
    yesterdayTransactions: mapTx(yesterdaySales, yesterdayRefunds),
  };
}

export function buildLocalReportCsv(report: ShopReportDto): string {
  const lines = [
    'section,label,count,amount_minor',
    `summary,gross_sales,${report.salesSummary.salesCount},${report.salesSummary.grossSalesMinor}`,
    `summary,refunds,${report.salesSummary.refundsCount},${report.salesSummary.refundsTotalMinor}`,
    `summary,net_sales,${report.salesSummary.salesCount},${report.salesSummary.netSalesMinor}`,
    `summary,net_tax,0,${report.salesSummary.netTaxMinor}`,
    ...report.salesByProduct.map(
      (p) =>
        `product,"${p.name.replace(/"/g, '""')}",${p.quantitySold - p.quantityRefunded},${p.netRevenueMinor}`,
    ),
  ];
  return lines.join('\n');
}
