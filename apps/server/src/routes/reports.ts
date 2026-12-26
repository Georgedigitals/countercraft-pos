import { and, desc, eq, gte, inArray, lte, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import type {
  CurrencyCode,
  DashboardDto,
  DashboardTransactionItem,
  OwnerDashboardCurrencyGroupDto,
  OwnerDashboardResponse,
  OwnerDashboardShopSummaryDto,
  PaymentMethod,
  SalesPeriodBucket,
  ShopReportDto,
} from '@pos/shared';
import type { AppDb } from '../db/client.js';
import {
  categories,
  devices,
  negativeStockReviews,
  products,
  saleCorrectionItems,
  saleCorrections,
  saleItems,
  salePayments,
  sales,
  shifts,
  shops,
  stockMovements,
  users,
} from '../db/schema.js';
import type { createAuthGuards } from '../auth/middleware.js';

const STALE_DEVICE_MS = 15 * 60 * 1000;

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
  const day = d.getUTCDay(); // 0=Sun..6=Sat
  const diff = day === 0 ? -6 : 1 - day;
  d.setUTCDate(d.getUTCDate() + diff);
  return d;
}

function buildSalesByPeriod(
  saleRows: Array<{ createdAt: Date; grandTotalMinor: number }>,
  refundRows: Array<{ createdAt: Date; refundTotalMinor: number }>,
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
    const k = keysForDate(s.createdAt);
    const d = ensure(dailyMap, k.dailyKey, k.dailyLabel);
    d.salesCount += 1;
    d.grossSalesMinor += s.grandTotalMinor;
    d.netSalesMinor += s.grandTotalMinor;

    const w = ensure(weeklyMap, k.weeklyKey, k.weeklyLabel);
    w.salesCount += 1;
    w.grossSalesMinor += s.grandTotalMinor;
    w.netSalesMinor += s.grandTotalMinor;

    const mo = ensure(monthlyMap, k.monthlyKey, k.monthlyLabel);
    mo.salesCount += 1;
    mo.grossSalesMinor += s.grandTotalMinor;
    mo.netSalesMinor += s.grandTotalMinor;

    const yr = ensure(yearlyMap, k.yearlyKey, k.yearlyLabel);
    yr.salesCount += 1;
    yr.grossSalesMinor += s.grandTotalMinor;
    yr.netSalesMinor += s.grandTotalMinor;
  }

  for (const r of refundRows) {
    const k = keysForDate(r.createdAt);
    const d = ensure(dailyMap, k.dailyKey, k.dailyLabel);
    d.refundsTotalMinor += r.refundTotalMinor;
    d.netSalesMinor -= r.refundTotalMinor;

    const w = ensure(weeklyMap, k.weeklyKey, k.weeklyLabel);
    w.refundsTotalMinor += r.refundTotalMinor;
    w.netSalesMinor -= r.refundTotalMinor;

    const mo = ensure(monthlyMap, k.monthlyKey, k.monthlyLabel);
    mo.refundsTotalMinor += r.refundTotalMinor;
    mo.netSalesMinor -= r.refundTotalMinor;

    const yr = ensure(yearlyMap, k.yearlyKey, k.yearlyLabel);
    yr.refundsTotalMinor += r.refundTotalMinor;
    yr.netSalesMinor -= r.refundTotalMinor;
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

export function registerReportRoutes(
  app: FastifyInstance,
  db: AppDb,
  guards: ReturnType<typeof createAuthGuards>,
) {
  async function computeUnsyncedNotice(shopId: string) {
    const activeDevs = await db
      .select()
      .from(devices)
      .where(and(eq(devices.shopId, shopId), eq(devices.status, 'active')));

    const cutoff = Date.now() - STALE_DEVICE_MS;
    const staleDevices = activeDevs
      .filter((d) => !d.lastSeenAt || d.lastSeenAt.getTime() < cutoff)
      .map((d) => ({
        id: d.id,
        deviceCode: d.deviceCode,
        name: d.name,
        lastSeenAt: d.lastSeenAt ? d.lastSeenAt.toISOString() : null,
      }));

    return {
      hasWarning: staleDevices.length > 0,
      activeDevicesCount: activeDevs.length,
      staleDevices,
      message:
        staleDevices.length > 0
          ? `${staleDevices.length} of ${activeDevs.length} registered device(s) have not synced recently and may hold unsynced offline sales.`
          : null,
    };
  }

  async function buildShopReport(params: {
    shopId: string;
    from: Date;
    to: Date;
    cashierId?: string;
  }): Promise<ShopReportDto | null> {
    const { shopId, from, to, cashierId } = params;
    const [shop] = await db.select().from(shops).where(eq(shops.id, shopId)).limit(1);
    if (!shop) return null;

    const saleConditions = [
      eq(sales.shopId, shopId),
      gte(sales.createdAt, from),
      lte(sales.createdAt, to),
    ];
    if (cashierId) saleConditions.push(eq(sales.userId, cashierId));

    const corrConditions = [
      eq(saleCorrections.shopId, shopId),
      gte(saleCorrections.createdAt, from),
      lte(saleCorrections.createdAt, to),
    ];
    if (cashierId) corrConditions.push(eq(saleCorrections.requestedByUserId, cashierId));

    const [
      periodSales,
      periodCorrections,
      shopProducts,
      shopCategories,
      stockRows,
      shiftRows,
      orgUsers,
      unsyncedDevicesNotice,
    ] = await Promise.all([
      db
        .select()
        .from(sales)
        .where(and(...saleConditions)),
      db
        .select()
        .from(saleCorrections)
        .where(and(...corrConditions)),
      db.select().from(products).where(eq(products.shopId, shopId)),
      db.select().from(categories).where(eq(categories.shopId, shopId)),
      db
        .select({
          productId: stockMovements.productId,
          total: sql<number>`COALESCE(SUM(${stockMovements.quantityDelta}), 0)::int`,
        })
        .from(stockMovements)
        .where(eq(stockMovements.shopId, shopId))
        .groupBy(stockMovements.productId),
      db
        .select()
        .from(shifts)
        .where(and(eq(shifts.shopId, shopId), gte(shifts.openedAt, from), lte(shifts.openedAt, to)))
        .orderBy(desc(shifts.openedAt)),
      db.select().from(users).where(eq(users.organisationId, shop.organisationId)),
      computeUnsyncedNotice(shopId),
    ]);

    const saleIds = periodSales.map((s) => s.id);
    const refundCorrs = periodCorrections.filter((c) => c.type === 'refund');
    const voidCorrs = periodCorrections.filter((c) => c.type === 'void');
    const refundIds = refundCorrs.map((c) => c.id);

    const [periodSaleItems, periodPayments, periodRefundItems] = await Promise.all([
      saleIds.length > 0
        ? db.select().from(saleItems).where(inArray(saleItems.saleId, saleIds))
        : Promise.resolve([]),
      saleIds.length > 0
        ? db.select().from(salePayments).where(inArray(salePayments.saleId, saleIds))
        : Promise.resolve([]),
      refundIds.length > 0
        ? db
            .select()
            .from(saleCorrectionItems)
            .where(inArray(saleCorrectionItems.correctionId, refundIds))
        : Promise.resolve([]),
    ]);

    // 1. Sales Summary (reconciles strictly to sum(sales) - sum(refunds))
    const grossSalesMinor = periodSales.reduce((a, s) => a + s.grandTotalMinor, 0);
    const refundsTotalMinor = refundCorrs.reduce((a, r) => a + r.refundTotalMinor, 0);
    const grossTaxMinor = periodSales.reduce((a, s) => a + s.taxTotalMinor, 0);
    const refundTaxMinor = refundCorrs.reduce((a, r) => a + r.taxTotalMinor, 0);
    const discountsTotalMinor = periodSales.reduce(
      (a, s) => a + s.lineDiscountTotalMinor + s.saleDiscountMinor,
      0,
    );

    // 2. Sales by Product & Category
    const prodMap = new Map(shopProducts.map((p) => [p.id, p]));
    const catMap = new Map(shopCategories.map((c) => [c.id, c.name]));
    const stockMap = new Map(stockRows.map((r) => [r.productId, Number(r.total)]));
    const userMap = new Map(orgUsers.map((u) => [u.id, u.fullName]));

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

    for (const item of periodSaleItems) {
      const entry = byProduct.get(item.productId) ?? {
        productId: item.productId,
        name: item.productNameSnapshot,
        sku: item.skuSnapshot,
        quantitySold: 0,
        quantityRefunded: 0,
        netRevenueMinor: 0,
      };
      entry.quantitySold += item.quantity;
      entry.netRevenueMinor += item.lineTotalMinor;
      byProduct.set(item.productId, entry);
    }

    for (const rItem of periodRefundItems) {
      const prod = prodMap.get(rItem.productId);
      const entry = byProduct.get(rItem.productId) ?? {
        productId: rItem.productId,
        name: rItem.productNameSnapshot,
        sku: prod?.sku ?? '',
        quantitySold: 0,
        quantityRefunded: 0,
        netRevenueMinor: 0,
      };
      entry.quantityRefunded += rItem.quantity;
      entry.netRevenueMinor -= rItem.amountMinor;
      byProduct.set(rItem.productId, entry);
    }

    const salesByProduct = Array.from(byProduct.values()).sort(
      (a, b) => b.netRevenueMinor - a.netRevenueMinor,
    );

    const byCategory = new Map<
      string,
      { categoryName: string; netQuantity: number; netRevenueMinor: number }
    >();
    for (const pStat of salesByProduct) {
      const prod = prodMap.get(pStat.productId);
      const catName = prod?.categoryId
        ? (catMap.get(prod.categoryId) ?? 'Uncategorised')
        : 'Uncategorised';
      const entry = byCategory.get(catName) ?? {
        categoryName: catName,
        netQuantity: 0,
        netRevenueMinor: 0,
      };
      entry.netQuantity += pStat.quantitySold - pStat.quantityRefunded;
      entry.netRevenueMinor += pStat.netRevenueMinor;
      byCategory.set(catName, entry);
    }

    // 3. Hourly Sales
    const hourlyMap = new Map<
      number,
      { hour: number; salesCount: number; grossSalesMinor: number }
    >();
    for (const s of periodSales) {
      const hr = s.createdAt.getUTCHours();
      const entry = hourlyMap.get(hr) ?? { hour: hr, salesCount: 0, grossSalesMinor: 0 };
      entry.salesCount += 1;
      entry.grossSalesMinor += s.grandTotalMinor;
      hourlyMap.set(hr, entry);
    }

    // 4. Payment Breakdown (net of cash change due)
    const saleChangeMap = new Map(periodSales.map((s) => [s.id, s.changeDueMinor]));
    const payMap = new Map<
      PaymentMethod,
      { method: PaymentMethod; totalMinor: number; count: number }
    >();
    const changeApplied = new Set<string>();

    for (const p of periodPayments) {
      const method = p.method as PaymentMethod;
      const entry = payMap.get(method) ?? { method, totalMinor: 0, count: 0 };
      let netAmt = p.amountMinor;
      if (method === 'cash' && !changeApplied.has(p.saleId)) {
        netAmt -= saleChangeMap.get(p.saleId) ?? 0;
        changeApplied.add(p.saleId);
      }
      entry.totalMinor += netAmt;
      entry.count += 1;
      payMap.set(method, entry);
    }

    // 5. Tax Summary
    const taxMap = new Map<
      number,
      { taxRateBps: number; taxableNetMinor: number; taxCollectedMinor: number }
    >();
    for (const item of periodSaleItems) {
      const entry = taxMap.get(item.taxRateBpsSnapshot) ?? {
        taxRateBps: item.taxRateBpsSnapshot,
        taxableNetMinor: 0,
        taxCollectedMinor: 0,
      };
      entry.taxableNetMinor += item.lineNetMinor;
      entry.taxCollectedMinor += item.lineTaxMinor;
      taxMap.set(item.taxRateBpsSnapshot, entry);
    }

    // 6. Stock Valuation, Low-Stock & Slow Movers
    let totalUnits = 0;
    let totalCostMinor = 0;
    let totalRetailMinor = 0;
    const lowStockItems: ShopReportDto['lowStockItems'] = [];
    const slowMovers: ShopReportDto['slowMovers'] = [];

    for (const p of shopProducts) {
      if (p.status !== 'active') continue;
      const qty = stockMap.get(p.id) ?? 0;
      const positiveQty = Math.max(0, qty);
      totalUnits += positiveQty;
      totalCostMinor += positiveQty * p.costPriceMinor;
      totalRetailMinor += positiveQty * p.priceMinor;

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

      const soldUnits = byProduct.get(p.id)?.quantitySold ?? 0;
      slowMovers.push({
        productId: p.id,
        name: p.name,
        sku: p.sku,
        currentStock: qty,
        unitsSoldInPeriod: soldUnits,
      });
    }

    slowMovers.sort((a, b) => a.unitsSoldInPeriod - b.unitsSoldInPeriod);

    return {
      shopId,
      currency: shop.currency as CurrencyCode,
      from: from.toISOString(),
      to: to.toISOString(),
      generatedAt: new Date().toISOString(),
      unsyncedDevicesNotice,
      salesSummary: {
        salesCount: periodSales.length,
        grossSalesMinor,
        refundsCount: refundCorrs.length,
        refundsTotalMinor,
        netSalesMinor: grossSalesMinor - refundsTotalMinor,
        netTaxMinor: grossTaxMinor - refundTaxMinor,
        discountsTotalMinor,
        voidsCount: voidCorrs.length,
      },
      salesByProduct,
      salesByCategory: Array.from(byCategory.values()).sort(
        (a, b) => b.netRevenueMinor - a.netRevenueMinor,
      ),
      hourlySales: Array.from(hourlyMap.values()).sort((a, b) => a.hour - b.hour),
      salesByPeriod: buildSalesByPeriod(periodSales, refundCorrs),
      paymentBreakdown: Array.from(payMap.values()),
      taxSummary: Array.from(taxMap.values()).sort((a, b) => a.taxRateBps - b.taxRateBps),
      stockValuation: { totalUnits, totalCostMinor, totalRetailMinor },
      lowStockItems: lowStockItems.sort((a, b) => a.currentStock - b.currentStock),
      slowMovers: slowMovers.slice(0, 15),
      shiftVariance: shiftRows.map((sh) => ({
        shiftId: sh.id,
        userName: userMap.get(sh.userId) ?? 'Staff',
        status: sh.status as 'open' | 'closed',
        expectedCashMinor: sh.expectedCashMinor,
        countedCashMinor: sh.countedCashMinor ?? null,
        varianceMinor: sh.varianceMinor ?? null,
        openedAt: sh.openedAt.toISOString(),
        closedAt: sh.closedAt ? sh.closedAt.toISOString() : null,
      })),
    };
  }

  app.get(
    '/api/shops/:shopId/reports',
    {
      preHandler: [
        guards.authenticate,
        guards.requirePermission('reports:read'),
        guards.requireShopAccess,
      ],
    },
    async (request, reply) => {
      const { shopId } = request.params as { shopId: string };
      const query = request.query as { from?: string; to?: string; cashierId?: string };

      const now = new Date();
      const defaultFrom = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
      const from = query.from ? new Date(query.from) : defaultFrom;
      const to = query.to ? new Date(query.to) : now;

      const report = await buildShopReport({
        shopId,
        from,
        to,
        cashierId: query.cashierId || undefined,
      });
      if (!report) return reply.code(404).send({ error: 'Shop not found' });
      return { report };
    },
  );

  app.get(
    '/api/shops/:shopId/reports/export.csv',
    {
      preHandler: [
        guards.authenticate,
        guards.requirePermission('reports:read'),
        guards.requireShopAccess,
      ],
    },
    async (request, reply) => {
      const { shopId } = request.params as { shopId: string };
      const query = request.query as { from?: string; to?: string; cashierId?: string };
      const now = new Date();
      const from = query.from ? new Date(query.from) : new Date(now.getTime() - 30 * 86400_000);
      const to = query.to ? new Date(query.to) : now;

      const report = await buildShopReport({
        shopId,
        from,
        to,
        cashierId: query.cashierId || undefined,
      });
      if (!report) return reply.code(404).send({ error: 'Shop not found' });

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

      return reply
        .header('content-type', 'text/csv; charset=utf-8')
        .header('content-disposition', 'attachment; filename="shop-report.csv"')
        .send(lines.join('\n'));
    },
  );

  app.get(
    '/api/shops/:shopId/dashboard',
    {
      preHandler: [
        guards.authenticate,
        guards.requirePermission('reports:read'),
        guards.requireShopAccess,
      ],
    },
    async (request, reply) => {
      const { shopId } = request.params as { shopId: string };
      const [shop] = await db.select().from(shops).where(eq(shops.id, shopId)).limit(1);
      if (!shop) return reply.code(404).send({ error: 'Shop not found' });

      const now = new Date();
      const startToday = new Date(
        Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()),
      );
      const startYesterday = new Date(startToday.getTime() - 24 * 60 * 60 * 1000);
      const startWeek = getMondayStartUtc(now);
      const startMonth = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
      const startYear = new Date(Date.UTC(now.getUTCFullYear(), 0, 1));
      const start7Days = new Date(startToday.getTime() - 6 * 24 * 60 * 60 * 1000);

      const [
        todaySales,
        yesterdaySales,
        todayRefunds,
        yesterdayRefunds,
        yearSales,
        yearRefunds,
        openNegReviews,
        orgUsers,
        todayReport,
      ] = await Promise.all([
        db
          .select()
          .from(sales)
          .where(and(eq(sales.shopId, shopId), gte(sales.createdAt, startToday)))
          .orderBy(desc(sales.createdAt)),
        db
          .select()
          .from(sales)
          .where(
            and(
              eq(sales.shopId, shopId),
              gte(sales.createdAt, startYesterday),
              lte(sales.createdAt, startToday),
            ),
          )
          .orderBy(desc(sales.createdAt)),
        db
          .select()
          .from(saleCorrections)
          .where(
            and(
              eq(saleCorrections.shopId, shopId),
              eq(saleCorrections.type, 'refund'),
              gte(saleCorrections.createdAt, startToday),
            ),
          ),
        db
          .select()
          .from(saleCorrections)
          .where(
            and(
              eq(saleCorrections.shopId, shopId),
              eq(saleCorrections.type, 'refund'),
              gte(saleCorrections.createdAt, startYesterday),
              lte(saleCorrections.createdAt, startToday),
            ),
          ),
        db
          .select({
            grandTotalMinor: sales.grandTotalMinor,
            createdAt: sales.createdAt,
          })
          .from(sales)
          .where(and(eq(sales.shopId, shopId), gte(sales.createdAt, startYear))),
        db
          .select({
            refundTotalMinor: saleCorrections.refundTotalMinor,
            createdAt: saleCorrections.createdAt,
          })
          .from(saleCorrections)
          .where(
            and(
              eq(saleCorrections.shopId, shopId),
              eq(saleCorrections.type, 'refund'),
              gte(saleCorrections.createdAt, startYear),
            ),
          ),
        db
          .select({ count: sql<number>`COUNT(*)::int` })
          .from(negativeStockReviews)
          .where(
            and(eq(negativeStockReviews.shopId, shopId), eq(negativeStockReviews.status, 'open')),
          ),
        db.select().from(users).where(eq(users.organisationId, shop.organisationId)),
        buildShopReport({ shopId, from: startToday, to: now }),
      ]);

      const calcPeriod = (since: Date) => {
        const sFiltered = yearSales.filter((s) => s.createdAt >= since);
        const rFiltered = yearRefunds.filter((r) => r.createdAt >= since);
        return {
          count: sFiltered.length,
          netMinor:
            sFiltered.reduce((a, s) => a + s.grandTotalMinor, 0) -
            rFiltered.reduce((a, r) => a + r.refundTotalMinor, 0),
        };
      };
      const weekStats = calcPeriod(startWeek);
      const monthStats = calcPeriod(startMonth);
      const yearStats = calcPeriod(startYear);

      // Build continuous 7-day daily trend array (fills $0 days so the chart always has 7 bars)
      const recentDailyMap = new Map<string, SalesPeriodBucket>();
      for (let i = 0; i < 7; i += 1) {
        const dt = new Date(start7Days.getTime() + i * 24 * 60 * 60 * 1000);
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
      for (const s of yearSales) {
        const key = s.createdAt.toISOString().slice(0, 10);
        const b = recentDailyMap.get(key);
        if (b) {
          b.salesCount += 1;
          b.grossSalesMinor += s.grandTotalMinor;
          b.netSalesMinor += s.grandTotalMinor;
        }
      }
      for (const r of yearRefunds) {
        const key = r.createdAt.toISOString().slice(0, 10);
        const b = recentDailyMap.get(key);
        if (b) {
          b.refundsTotalMinor += r.refundTotalMinor;
          b.netSalesMinor -= r.refundTotalMinor;
        }
      }
      const recentDailySales = Array.from(recentDailyMap.values());

      const userMap = new Map(orgUsers.map((u) => [u.id, u.fullName]));

      // Look up original receipt numbers for refunded sales so dashboard rows show clear references
      const refundSaleIds = Array.from(
        new Set(
          [...todayRefunds, ...yesterdayRefunds]
            .map((r) => r.originalSaleId)
            .filter((id): id is string => Boolean(id)),
        ),
      );
      const origReceiptRows =
        refundSaleIds.length > 0
          ? await db
              .select({ id: sales.id, receiptNumber: sales.receiptNumber })
              .from(sales)
              .where(inArray(sales.id, refundSaleIds))
          : [];
      const receiptMap = new Map(origReceiptRows.map((row) => [row.id, row.receiptNumber]));

      const formatRefundLabel = (reason: string, origSaleId: string | null): string => {
        const cleanReason = reason.trim();
        const shortReason =
          cleanReason.length > 28 ? `${cleanReason.slice(0, 27)}…` : cleanReason;
        const origReceipt = origSaleId ? receiptMap.get(origSaleId) : undefined;
        return origReceipt ? `REFUND · ${origReceipt} (${shortReason})` : `REFUND (${shortReason})`;
      };

      const mapTx = (
        sList: typeof todaySales,
        rList: typeof todayRefunds,
      ): DashboardTransactionItem[] =>
        [
          ...sList.map((s) => ({
            id: s.id,
            kind: 'sale' as const,
            reference: s.receiptNumber,
            cashierName: userMap.get(s.userId) ?? 'Staff',
            amountMinor: s.grandTotalMinor,
            createdAt: s.createdAt.toISOString(),
          })),
          ...rList.map((r) => ({
            id: r.id,
            kind: 'refund' as const,
            reference: formatRefundLabel(r.reason, r.originalSaleId),
            cashierName: userMap.get(r.approvedByUserId) ?? 'Manager',
            amountMinor: -r.refundTotalMinor,
            createdAt: r.createdAt.toISOString(),
          })),
        ].sort((a, b) => b.createdAt.localeCompare(a.createdAt));

      const todayNetSalesMinor =
        todaySales.reduce((a, s) => a + s.grandTotalMinor, 0) -
        todayRefunds.reduce((a, r) => a + r.refundTotalMinor, 0);
      const yesterdayNetSalesMinor =
        yesterdaySales.reduce((a, s) => a + s.grandTotalMinor, 0) -
        yesterdayRefunds.reduce((a, r) => a + r.refundTotalMinor, 0);

      const dashboard: DashboardDto = {
        shopId,
        currency: shop.currency as CurrencyCode,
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
        recentDailySales,
        topProducts: (todayReport?.salesByProduct ?? []).slice(0, 5).map((p) => ({
          productId: p.productId,
          name: p.name,
          sku: p.sku,
          quantitySold: p.quantitySold - p.quantityRefunded,
          revenueMinor: p.netRevenueMinor,
        })),
        lowStockAlerts: (todayReport?.lowStockItems ?? []).slice(0, 8).map((l) => ({
          productId: l.productId,
          name: l.name,
          sku: l.sku,
          currentStock: l.currentStock,
        })),
        openNegativeStockCount: Number(openNegReviews[0]?.count ?? 0),
        unsyncedDevicesWarning: todayReport?.unsyncedDevicesNotice.message ?? null,
        todayTransactions: mapTx(todaySales, todayRefunds),
        yesterdayTransactions: mapTx(yesterdaySales, yesterdayRefunds),
      };

      return { dashboard };
    },
  );

  // ---- Consolidated Owner "All Shops" Dashboard ----
  app.get(
    '/api/owner/dashboard',
    {
      preHandler: [guards.authenticate],
    },
    async (request, reply) => {
      const auth = request.auth!;
      if (auth.role !== 'owner') {
        return reply
          .code(403)
          .send({ error: 'Forbidden: All-Shops dashboard is restricted to organisation owners' });
      }

      const orgShops = await db
        .select()
        .from(shops)
        .where(and(eq(shops.organisationId, auth.organisationId), eq(shops.status, 'active')));

      const now = new Date();
      const startToday = new Date(
        Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 0, 0, 0),
      );
      const startYesterday = new Date(startToday.getTime() - 24 * 60 * 60 * 1000);

      const shopSummaries: OwnerDashboardShopSummaryDto[] = [];
      const currencyMap = new Map<CurrencyCode, OwnerDashboardCurrencyGroupDto>();
      let totalLowStockCount = 0;
      let totalOpenNegativeStockCount = 0;

      for (const shop of orgShops) {
        const [todaySales, yesterdaySales, todayRefunds, yesterdayRefunds, openNeg, report] =
          await Promise.all([
            db
              .select({ grandTotalMinor: sales.grandTotalMinor })
              .from(sales)
              .where(and(eq(sales.shopId, shop.id), gte(sales.createdAt, startToday))),
            db
              .select({ grandTotalMinor: sales.grandTotalMinor })
              .from(sales)
              .where(
                and(
                  eq(sales.shopId, shop.id),
                  gte(sales.createdAt, startYesterday),
                  lte(sales.createdAt, startToday),
                ),
              ),
            db
              .select({ refundTotalMinor: saleCorrections.refundTotalMinor })
              .from(saleCorrections)
              .where(
                and(
                  eq(saleCorrections.shopId, shop.id),
                  eq(saleCorrections.type, 'refund'),
                  gte(saleCorrections.createdAt, startToday),
                ),
              ),
            db
              .select({ refundTotalMinor: saleCorrections.refundTotalMinor })
              .from(saleCorrections)
              .where(
                and(
                  eq(saleCorrections.shopId, shop.id),
                  eq(saleCorrections.type, 'refund'),
                  gte(saleCorrections.createdAt, startYesterday),
                  lte(saleCorrections.createdAt, startToday),
                ),
              ),
            db
              .select({ count: sql<number>`COUNT(*)::int` })
              .from(negativeStockReviews)
              .where(
                and(
                  eq(negativeStockReviews.shopId, shop.id),
                  eq(negativeStockReviews.status, 'open'),
                ),
              ),
            buildShopReport({ shopId: shop.id, from: startToday, to: now }),
          ]);

        const todayRefundsMinor = todayRefunds.reduce((a, r) => a + r.refundTotalMinor, 0);
        const todayNetSalesMinor =
          todaySales.reduce((a, s) => a + s.grandTotalMinor, 0) - todayRefundsMinor;
        const yesterdayNetSalesMinor =
          yesterdaySales.reduce((a, s) => a + s.grandTotalMinor, 0) -
          yesterdayRefunds.reduce((a, r) => a + r.refundTotalMinor, 0);
        const lowStockCount = report?.lowStockItems.length ?? 0;
        const openNegativeStockCount = Number(openNeg[0]?.count ?? 0);
        const cur = shop.currency as CurrencyCode;

        totalLowStockCount += lowStockCount;
        totalOpenNegativeStockCount += openNegativeStockCount;

        shopSummaries.push({
          shopId: shop.id,
          shopName: shop.name,
          currency: cur,
          todayNetSalesMinor,
          yesterdayNetSalesMinor,
          todaySalesCount: todaySales.length,
          todayRefundsMinor,
          lowStockCount,
          openNegativeStockCount,
        });

        const existingGroup = currencyMap.get(cur) ?? {
          currency: cur,
          todayNetSalesMinor: 0,
          yesterdayNetSalesMinor: 0,
          todaySalesCount: 0,
          todayRefundsMinor: 0,
        };
        existingGroup.todayNetSalesMinor += todayNetSalesMinor;
        existingGroup.yesterdayNetSalesMinor += yesterdayNetSalesMinor;
        existingGroup.todaySalesCount += todaySales.length;
        existingGroup.todayRefundsMinor += todayRefundsMinor;
        currencyMap.set(cur, existingGroup);
      }

      const response: OwnerDashboardResponse = {
        organisationId: auth.organisationId,
        shopCount: orgShops.length,
        totalLowStockCount,
        totalOpenNegativeStockCount,
        totalsByCurrency: Array.from(currencyMap.values()),
        shops: shopSummaries.sort((a, b) => b.todayNetSalesMinor - a.todayNetSalesMinor),
      };

      return response;
    },
  );

  // ---- Wave D: Double-Entry Accounting Journal CSV (QuickBooks / Xero) ----
  app.get(
    '/api/shops/:shopId/reports/accounting-journal.csv',
    {
      preHandler: [
        guards.authenticate,
        guards.requirePermission('reports:read'),
        guards.requireShopAccess,
      ],
    },
    async (request, reply) => {
      const { shopId } = request.params as { shopId: string };
      const query = request.query as { from?: string; to?: string };
      const [shop] = await db.select().from(shops).where(eq(shops.id, shopId)).limit(1);
      if (!shop) {
        return reply.code(404).send({ error: 'Shop not found' });
      }

      const to = query.to ? new Date(query.to) : new Date();
      const from = query.from
        ? new Date(query.from)
        : new Date(to.getTime() - 30 * 24 * 60 * 60 * 1000);

      const saleRows = await db
        .select()
        .from(sales)
        .where(and(eq(sales.shopId, shopId), gte(sales.createdAt, from), lte(sales.createdAt, to)))
        .orderBy(sales.createdAt);

      const saleIds = saleRows.map((s) => s.id);
      const paymentRows =
        saleIds.length > 0
          ? await db.select().from(salePayments).where(inArray(salePayments.saleId, saleIds))
          : [];
      const paymentsBySale = new Map<string, typeof paymentRows>();
      for (const p of paymentRows) {
        const arr = paymentsBySale.get(p.saleId) ?? [];
        arr.push(p);
        paymentsBySale.set(p.saleId, arr);
      }

      const refundRows = await db
        .select()
        .from(saleCorrections)
        .where(
          and(
            eq(saleCorrections.shopId, shopId),
            eq(saleCorrections.type, 'refund'),
            gte(saleCorrections.createdAt, from),
            lte(saleCorrections.createdAt, to),
          ),
        )
        .orderBy(saleCorrections.createdAt);

      const minorToDecimal = (minor: number): string => {
        const neg = minor < 0 ? '-' : '';
        const abs = Math.abs(minor);
        const major = Math.floor(abs / 100);
        const cents = String(abs % 100).padStart(2, '0');
        return `${neg}${major}.${cents}`;
      };
      const esc = (v: string) => `"${v.replace(/"/g, '""')}"`;

      const lines: string[] = ['Date,JournalNo,Account,Description,Debit,Credit,Currency'];

      for (const s of saleRows) {
        const dateStr = s.createdAt.toISOString().slice(0, 10);
        const jNo = `JE-${s.receiptNumber}`;
        const pList = paymentsBySale.get(s.id) ?? [];

        let cashNet = 0;
        let cardTotal = 0;
        let momoTotal = 0;
        for (const p of pList) {
          if (p.method === 'cash') cashNet += p.amountMinor;
          else if (p.method === 'card_external') cardTotal += p.amountMinor;
          else momoTotal += p.amountMinor;
        }
        cashNet = Math.max(0, cashNet - s.changeDueMinor);

        if (cashNet > 0) {
          lines.push(
            `${dateStr},${esc(jNo)},${esc('Cash Drawer')},${esc(`Sale ${s.receiptNumber}`)},${minorToDecimal(cashNet)},0.00,${s.currency}`,
          );
        }
        if (cardTotal > 0) {
          lines.push(
            `${dateStr},${esc(jNo)},${esc('Card Clearing')},${esc(`Sale ${s.receiptNumber}`)},${minorToDecimal(cardTotal)},0.00,${s.currency}`,
          );
        }
        if (momoTotal > 0) {
          lines.push(
            `${dateStr},${esc(jNo)},${esc('Mobile Money Clearing')},${esc(`Sale ${s.receiptNumber}`)},${minorToDecimal(momoTotal)},0.00,${s.currency}`,
          );
        }
        if (s.subtotalMinor > 0) {
          lines.push(
            `${dateStr},${esc(jNo)},${esc('Sales Revenue')},${esc(`Sale ${s.receiptNumber}`)},0.00,${minorToDecimal(s.subtotalMinor)},${s.currency}`,
          );
        }
        if (s.taxTotalMinor > 0) {
          lines.push(
            `${dateStr},${esc(jNo)},${esc('Sales Tax Payable')},${esc(`Sale ${s.receiptNumber}`)},0.00,${minorToDecimal(s.taxTotalMinor)},${s.currency}`,
          );
        }
      }

      for (const r of refundRows) {
        const dateStr = r.createdAt.toISOString().slice(0, 10);
        const jNo = `JE-REF-${r.id.slice(0, 8).toUpperCase()}`;
        const netRefund = r.refundTotalMinor - r.taxTotalMinor;
        if (netRefund > 0) {
          lines.push(
            `${dateStr},${esc(jNo)},${esc('Sales Returns & Allowances')},${esc(`Refund: ${r.reason}`)},${minorToDecimal(netRefund)},0.00,${shop.currency}`,
          );
        }
        if (r.taxTotalMinor > 0) {
          lines.push(
            `${dateStr},${esc(jNo)},${esc('Sales Tax Payable')},${esc(`Refund tax: ${r.reason}`)},${minorToDecimal(r.taxTotalMinor)},0.00,${shop.currency}`,
          );
        }
        if (r.refundTotalMinor > 0) {
          lines.push(
            `${dateStr},${esc(jNo)},${esc('Cash Drawer')},${esc(`Refund: ${r.reason}`)},0.00,${minorToDecimal(r.refundTotalMinor)},${shop.currency}`,
          );
        }
      }

      return reply
        .header('Content-Type', 'text/csv; charset=utf-8')
        .header('Content-Disposition', 'attachment; filename="accounting-journal.csv"')
        .send(lines.join('\n'));
    },
  );
}
