import {
  calculatePaymentSummary,
  calculateSaleTotals,
  classifyStockStatus,
  formatReceiptNumber,
  type CategoryDto,
  type PaymentMethod,
  type ProductDto,
  type SaleItemDto,
  type ShopSettingsDto,
} from '@pos/shared';
import {
  CURRENT_OUTBOX_SCHEMA_VERSION,
  type LocalSaleRecord,
  type LocalStockMovementRecord,
  type OutboxRecord,
  type PosLocalDb,
} from './posDb';

export interface LocalSaleLineInput {
  product: ProductDto;
  variantLabel: string | null;
  unitPriceMinor: number;
  quantity: number;
  quantityMilli?: number;
  lineDiscountMinor: number;
  note: string | null;
}

export interface LocalSalePaymentInput {
  id: string;
  method: PaymentMethod;
  amountMinor: number;
  reference: string | null;
}

export interface CommitLocalSaleParams {
  shop: ShopSettingsDto;
  userId: string;
  cashierName: string;
  deviceId: string | null;
  deviceCode: string;
  shiftId?: string | null;
  customerId?: string | null;
  items: readonly LocalSaleLineInput[];
  saleDiscountMinor: number;
  payments: readonly LocalSalePaymentInput[];
  notes: string | null;
  saleId?: string;
}

/**
 * Hydrates server catalogue snapshots into IndexedDB without disturbing
 * pending local sales, unsynced stock movements, or queued outbox entries.
 */
export async function hydrateLocalCatalogue(
  db: PosLocalDb,
  params: {
    shop: ShopSettingsDto;
    categories: readonly CategoryDto[];
    products: readonly ProductDto[];
  },
): Promise<void> {
  const { shop, categories, products } = params;
  const now = new Date().toISOString();

  await db.transaction(
    'rw',
    [db.settings, db.categories, db.products, db.stockSnapshots],
    async () => {
      await db.settings.put(shop);
      await db.categories.where('shopId').equals(shop.id).delete();
      if (categories.length > 0) {
        await db.categories.bulkPut([...categories]);
      }

      await db.products.where('shopId').equals(shop.id).delete();
      if (products.length > 0) {
        await db.products.bulkPut([...products]);
      }

      await db.stockSnapshots.where('shopId').equals(shop.id).delete();
      if (products.length > 0) {
        await db.stockSnapshots.bulkPut(
          products.map((p) => ({
            shopId: shop.id,
            productId: p.id,
            quantity: p.currentStock,
            capturedAt: now,
          })),
        );
      }
    },
  );
}

/**
 * Computes live local product stock strictly as:
 *   server stockSnapshot + SUM(unsynced local stock_movements)
 */
export async function getLocalProductsWithStock(
  db: PosLocalDb,
  shopId: string,
): Promise<{ categories: CategoryDto[]; products: ProductDto[] }> {
  const [shop, cats, prods, snapshots, unsyncedMovements] = await Promise.all([
    db.settings.get(shopId),
    db.categories.where('shopId').equals(shopId).toArray(),
    db.products.where('shopId').equals(shopId).toArray(),
    db.stockSnapshots.where('shopId').equals(shopId).toArray(),
    db.stockMovements
      .where('shopId')
      .equals(shopId)
      .filter((m) => m.synced === 0)
      .toArray(),
  ]);

  const defaultThreshold = shop?.lowStockDefaultThreshold ?? 5;
  const snapshotMap = new Map(snapshots.map((s) => [s.productId, s.quantity]));
  const deltaMap = new Map<string, number>();

  for (const m of unsyncedMovements) {
    deltaMap.set(m.productId, (deltaMap.get(m.productId) ?? 0) + m.quantityDelta);
  }

  const enriched = prods
    .filter((p) => p.status === 'active')
    .map((p): ProductDto => {
      const base = snapshotMap.get(p.id) ?? p.currentStock;
      const localDelta = deltaMap.get(p.id) ?? 0;
      const currentStock = base + localDelta;
      const threshold = p.lowStockThreshold ?? defaultThreshold;
      return {
        ...p,
        currentStock,
        effectiveLowStockThreshold: threshold,
        stockStatus: classifyStockStatus(currentStock, threshold),
        flaggedNegativeStock: currentStock < 0,
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name));

  return {
    categories: cats.sort((a, b) => a.name.localeCompare(b.name)),
    products: enriched,
  };
}

/**
 * NON-NEGOTIABLE PRINCIPLE #2:
 * Writes the sale, its negative stock movements, and an outbox entry in ONE
 * atomic IndexedDB transaction. Only after this promise resolves may the UI
 * display success or clear the cart.
 */
export async function commitLocalSale(
  db: PosLocalDb,
  params: CommitLocalSaleParams,
): Promise<{
  sale: LocalSaleRecord;
  outboxEntry: OutboxRecord;
  movements: LocalStockMovementRecord[];
}> {
  const {
    shop,
    userId,
    cashierName,
    deviceId,
    deviceCode,
    shiftId = null,
    customerId = null,
    items,
    saleDiscountMinor,
    payments,
    notes,
  } = params;

  const totals = calculateSaleTotals({
    lines: items.map((item) => ({
      unitPriceMinor: item.unitPriceMinor,
      quantity: item.quantity,
      quantityMilli: item.quantityMilli,
      lineDiscountMinor: item.lineDiscountMinor,
      taxRateBps: shop.allowPerProductTaxRates
        ? (item.product.taxRateBps ?? shop.defaultTaxRateBps)
        : shop.defaultTaxRateBps,
    })),
    saleDiscountMinor,
    taxMode: shop.taxMode,
    defaultTaxRateBps: shop.defaultTaxRateBps,
  });

  const paymentSummary = calculatePaymentSummary(
    totals.grandTotalMinor,
    payments.map((p) => ({ method: p.method, amountMinor: p.amountMinor })),
  );

  if (!paymentSummary.isFullyPaid) {
    throw new Error(`Payment is short by ${paymentSummary.remainingMinor} minor units`);
  }

  const saleId = params.saleId ?? crypto.randomUUID();
  const now = new Date();
  const nowIso = now.toISOString();
  const mm = String(now.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(now.getUTCDate()).padStart(2, '0');
  const seqKey = `receiptSeq:${shop.id}:${deviceCode}:${mm}${dd}`;

  return db.transaction(
    'rw',
    [db.sales, db.stockMovements, db.outbox, db.meta, db.stockSnapshots],
    async () => {
      // Enforce shop overselling policy locally before committing
      if (!shop.allowOverselling) {
        const qtyNeeded = new Map<string, number>();
        for (const item of items) {
          qtyNeeded.set(item.product.id, (qtyNeeded.get(item.product.id) ?? 0) + item.quantity);
        }

        for (const [productId, needed] of qtyNeeded.entries()) {
          const snap = await db.stockSnapshots.get([shop.id, productId]);
          const pendingMovs = await db.stockMovements
            .where('productId')
            .equals(productId)
            .filter((m) => m.shopId === shop.id && m.synced === 0)
            .toArray();
          const localDelta = pendingMovs.reduce((acc, m) => acc + m.quantityDelta, 0);
          const available = (snap?.quantity ?? 0) + localDelta;
          if (available < needed) {
            const prod = items.find((i) => i.product.id === productId)!.product;
            throw new Error(
              `Insufficient local stock for "${prod.name}" (available: ${available}, requested: ${needed}).`,
            );
          }
        }
      }

      const metaRow = await db.meta.get(seqKey);
      const nextSeq = (typeof metaRow?.value === 'number' ? metaRow.value : 0) + 1;
      await db.meta.put({ key: seqKey, value: nextSeq });
      const receiptNumber = formatReceiptNumber(deviceCode, now, nextSeq);

      const saleItems: SaleItemDto[] = items.map((item, idx) => {
        const comp = totals.lines[idx]!;
        return {
          id: crypto.randomUUID(),
          productId: item.product.id,
          productNameSnapshot: item.product.name,
          skuSnapshot: item.product.sku,
          unitSnapshot: item.product.unit,
          variantLabel: item.variantLabel,
          quantity: comp.quantity,
          quantityMilli: comp.quantityMilli,
          unitPriceMinorSnapshot: comp.unitPriceMinor,
          taxRateBpsSnapshot: comp.taxRateBps,
          lineDiscountMinor: comp.lineDiscountMinor,
          lineNetMinor: comp.lineNetMinor,
          lineTaxMinor: comp.lineTaxMinor,
          lineTotalMinor: comp.lineTotalMinor,
          note: item.note,
        };
      });

      const saleRecord: LocalSaleRecord = {
        id: saleId,
        shopId: shop.id,
        shiftId,
        deviceId,
        userId,
        cashierName,
        receiptNumber,
        currency: shop.currency,
        taxMode: shop.taxMode,
        subtotalMinor: totals.netSubtotalMinor,
        lineDiscountTotalMinor: totals.lineDiscountTotalMinor,
        saleDiscountMinor: totals.saleDiscountMinor,
        taxTotalMinor: totals.taxTotalMinor,
        grandTotalMinor: totals.grandTotalMinor,
        totalTenderedMinor: paymentSummary.totalTenderedMinor,
        changeDueMinor: paymentSummary.changeDueMinor,
        notes,
        status: 'completed',
        reprintCount: 0,
        clientCreatedAt: nowIso,
        createdAt: nowIso,
        items: saleItems,
        payments: payments.map((p) => ({
          id: p.id,
          method: p.method,
          amountMinor: p.amountMinor,
          reference: p.reference,
        })),
        syncStatus: 'pending',
      };

      const movements: LocalStockMovementRecord[] = saleItems.map((si) => ({
        id: crypto.randomUUID(),
        shopId: shop.id,
        productId: si.productId,
        saleId,
        type: 'sale',
        quantityDelta: -si.quantity,
        reason: `Sale ${receiptNumber}`,
        userId,
        deviceId,
        synced: 0,
        createdAt: nowIso,
      }));

      const outboxEntry: OutboxRecord = {
        id: crypto.randomUUID(),
        shopId: shop.id,
        type: 'sale',
        schemaVersion: CURRENT_OUTBOX_SCHEMA_VERSION,
        status: 'pending',
        attempts: 0,
        lastError: null,
        createdAt: nowIso,
        payload: {
          id: saleId,
          receiptNumber,
          shiftId,
          customerId,
          items: items.map((item, idx) => ({
            movementId: movements[idx]!.id,
            productId: item.product.id,
            variantLabel: item.variantLabel,
            quantity: item.quantity,
            quantityMilli: item.quantityMilli,
            lineDiscountMinor: item.lineDiscountMinor,
            note: item.note,
          })),
          saleDiscountMinor,
          payments: payments.map((p) => ({
            id: p.id,
            method: p.method,
            amountMinor: p.amountMinor,
            reference: p.reference,
          })),
          notes,
          clientCreatedAt: nowIso,
          claimedGrandTotalMinor: totals.grandTotalMinor,
          claimedTaxTotalMinor: totals.taxTotalMinor,
        },
      };

      await db.sales.add(saleRecord);
      await db.stockMovements.bulkAdd(movements);
      await db.outbox.add(outboxEntry);

      return { sale: saleRecord, outboxEntry, movements };
    },
  );
}

export async function getLocalSales(db: PosLocalDb, shopId: string): Promise<LocalSaleRecord[]> {
  const rows = await db.sales.where('shopId').equals(shopId).toArray();
  return rows.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export async function getPendingOutboxCount(db: PosLocalDb, shopId: string): Promise<number> {
  return db.outbox
    .where('shopId')
    .equals(shopId)
    .filter((e) => e.status === 'pending' || e.status === 'failed' || e.status === 'sending')
    .count();
}
