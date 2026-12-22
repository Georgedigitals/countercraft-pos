import { randomUUID } from 'node:crypto';
import { and, desc, eq, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import {
  adjustStockRequestSchema,
  classifyStockStatus,
  createCategoryRequestSchema,
  createProductRequestSchema,
  csvImportRequestSchema,
  parseProductsCsv,
  receiveStockRequestSchema,
  serializeProductsCsv,
  stocktakeRequestSchema,
  updateCategoryRequestSchema,
  updateProductRequestSchema,
  type CategoryDto,
  type CategoryToneDto,
  type CurrencyCode,
  type ProductDto,
  type ProductUnit,
  type StockMovementDto,
  type StockMovementType,
} from '@pos/shared';
import type { AppDb } from '../db/client.js';
import { auditLogs, categories, products, shops, stockMovements, users } from '../db/schema.js';
import { seedShopCatalogue } from '../db/seed.js';
import type { createAuthGuards } from '../auth/middleware.js';
import { shopEventBus } from '../realtime/eventBus.js';
import { recordAudit } from '../audit/logger.js';

export function registerCatalogueRoutes(
  app: FastifyInstance,
  db: AppDb,
  guards: ReturnType<typeof createAuthGuards>,
) {
  async function getShopLedgerStocks(shopId: string): Promise<Map<string, number>> {
    const rows = await db
      .select({
        productId: stockMovements.productId,
        total: sql<number>`COALESCE(SUM(${stockMovements.quantityDelta}), 0)::int`,
      })
      .from(stockMovements)
      .where(eq(stockMovements.shopId, shopId))
      .groupBy(stockMovements.productId);

    return new Map(rows.map((r) => [r.productId, Number(r.total)]));
  }

  async function getProductCurrentStock(shopId: string, productId: string): Promise<number> {
    const [row] = await db
      .select({
        total: sql<number>`COALESCE(SUM(${stockMovements.quantityDelta}), 0)::int`,
      })
      .from(stockMovements)
      .where(and(eq(stockMovements.shopId, shopId), eq(stockMovements.productId, productId)));
    return Number(row?.total ?? 0);
  }

  async function loadShopProducts(shopId: string): Promise<ProductDto[]> {
    const [shop] = await db.select().from(shops).where(eq(shops.id, shopId)).limit(1);
    const defaultThreshold = shop?.lowStockDefaultThreshold ?? 5;

    const [catRows, prodRows, stockMap] = await Promise.all([
      db.select().from(categories).where(eq(categories.shopId, shopId)),
      db.select().from(products).where(eq(products.shopId, shopId)),
      getShopLedgerStocks(shopId),
    ]);

    const catMap = new Map(catRows.map((c) => [c.id, c]));

    return prodRows
      .map((p): ProductDto => {
        const cat = p.categoryId ? catMap.get(p.categoryId) : undefined;
        const currentStock = stockMap.get(p.id) ?? 0;
        const effectiveThreshold = p.lowStockThreshold ?? defaultThreshold;
        const stockStatus = classifyStockStatus(currentStock, effectiveThreshold);

        return {
          id: p.id,
          shopId: p.shopId,
          categoryId: p.categoryId ?? null,
          categoryName: cat?.name ?? null,
          categoryTone: (cat?.colorTone as CategoryToneDto | undefined) ?? 'stone',
          name: p.name,
          sku: p.sku,
          barcode: p.barcode ?? null,
          priceMinor: p.priceMinor,
          costPriceMinor: p.costPriceMinor,
          taxRateBps: p.taxRateBps ?? null,
          unit: p.unit as ProductUnit,
          lowStockThreshold: p.lowStockThreshold ?? null,
          effectiveLowStockThreshold: effectiveThreshold,
          variants: Array.isArray(p.variantsJson) ? p.variantsJson : [],
          status: p.status as 'active' | 'inactive',
          currentStock,
          stockStatus,
          flaggedNegativeStock: currentStock < 0,
        };
      })
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  // ---- Categories ----
  app.get(
    '/api/shops/:shopId/categories',
    {
      preHandler: [
        guards.authenticate,
        guards.requirePermission('products:read'),
        guards.requireShopAccess,
      ],
    },
    async (request) => {
      const { shopId } = request.params as { shopId: string };
      const rows = await db.select().from(categories).where(eq(categories.shopId, shopId));
      const list: CategoryDto[] = rows
        .map((c) => ({
          id: c.id,
          shopId: c.shopId,
          name: c.name,
          colorTone: c.colorTone as CategoryToneDto,
          status: c.status as 'active' | 'inactive',
        }))
        .sort((a, b) => a.name.localeCompare(b.name));
      return { categories: list };
    },
  );

  app.post(
    '/api/shops/:shopId/categories',
    {
      preHandler: [
        guards.authenticate,
        guards.requirePermission('products:write'),
        guards.requireShopAccess,
      ],
    },
    async (request, reply) => {
      const { shopId } = request.params as { shopId: string };
      const parsed = createCategoryRequestSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply
          .code(400)
          .send({ error: 'Validation failed', details: parsed.error.flatten() });
      }

      const existing = await db
        .select({ id: categories.id })
        .from(categories)
        .where(and(eq(categories.shopId, shopId), eq(categories.name, parsed.data.name)))
        .limit(1);
      if (existing.length > 0) {
        return reply.code(409).send({ error: 'A category with this name already exists' });
      }

      const [created] = await db
        .insert(categories)
        .values({
          id: randomUUID(),
          organisationId: request.auth!.organisationId,
          shopId,
          name: parsed.data.name,
          colorTone: parsed.data.colorTone,
          status: 'active',
        })
        .returning();

      return reply.code(201).send({
        category: {
          id: created!.id,
          shopId: created!.shopId,
          name: created!.name,
          colorTone: created!.colorTone as CategoryToneDto,
          status: created!.status as 'active' | 'inactive',
        },
      });
    },
  );

  app.patch(
    '/api/shops/:shopId/categories/:categoryId',
    {
      preHandler: [
        guards.authenticate,
        guards.requirePermission('products:write'),
        guards.requireShopAccess,
      ],
    },
    async (request, reply) => {
      const { shopId, categoryId } = request.params as { shopId: string; categoryId: string };
      const parsed = updateCategoryRequestSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply
          .code(400)
          .send({ error: 'Validation failed', details: parsed.error.flatten() });
      }

      const [updated] = await db
        .update(categories)
        .set({ ...parsed.data, updatedAt: new Date() })
        .where(and(eq(categories.id, categoryId), eq(categories.shopId, shopId)))
        .returning();

      if (!updated) {
        return reply.code(404).send({ error: 'Category not found' });
      }

      return {
        category: {
          id: updated.id,
          shopId: updated.shopId,
          name: updated.name,
          colorTone: updated.colorTone as CategoryToneDto,
          status: updated.status as 'active' | 'inactive',
        },
      };
    },
  );

  // ---- Products ----
  app.get(
    '/api/shops/:shopId/products',
    {
      preHandler: [
        guards.authenticate,
        guards.requirePermission('products:read'),
        guards.requireShopAccess,
      ],
    },
    async (request) => {
      const { shopId } = request.params as { shopId: string };
      const query = request.query as {
        search?: string;
        categoryId?: string;
        stockStatus?: string;
        includeInactive?: string;
      };

      let list = await loadShopProducts(shopId);

      if (query.includeInactive !== 'true') {
        list = list.filter((p) => p.status === 'active');
      }
      if (query.categoryId) {
        list = list.filter((p) => p.categoryId === query.categoryId);
      }
      if (query.stockStatus) {
        list = list.filter((p) => p.stockStatus === query.stockStatus);
      }
      if (query.search?.trim()) {
        const needle = query.search.trim().toLowerCase();
        list = list.filter(
          (p) =>
            p.name.toLowerCase().includes(needle) ||
            p.sku.toLowerCase().includes(needle) ||
            (p.barcode && p.barcode.toLowerCase().includes(needle)),
        );
      }

      return { products: list };
    },
  );

  app.post(
    '/api/shops/:shopId/products',
    {
      preHandler: [
        guards.authenticate,
        guards.requirePermission('products:write'),
        guards.requireShopAccess,
      ],
    },
    async (request, reply) => {
      const { shopId } = request.params as { shopId: string };
      const parsed = createProductRequestSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply
          .code(400)
          .send({ error: 'Validation failed', details: parsed.error.flatten() });
      }

      const data = parsed.data;
      const barcode = data.barcode?.trim() ? data.barcode.trim() : null;

      const existingSku = await db
        .select({ id: products.id })
        .from(products)
        .where(and(eq(products.shopId, shopId), eq(products.sku, data.sku)))
        .limit(1);
      if (existingSku.length > 0) {
        return reply.code(409).send({ error: `SKU "${data.sku}" already exists in this shop` });
      }

      if (barcode) {
        const existingBarcode = await db
          .select({ id: products.id })
          .from(products)
          .where(and(eq(products.shopId, shopId), eq(products.barcode, barcode)))
          .limit(1);
        if (existingBarcode.length > 0) {
          return reply
            .code(409)
            .send({ error: `Barcode "${barcode}" is already assigned to another product` });
        }
      }

      const id = randomUUID();
      await db.insert(products).values({
        id,
        organisationId: request.auth!.organisationId,
        shopId,
        categoryId: data.categoryId ?? null,
        name: data.name,
        sku: data.sku,
        barcode,
        priceMinor: data.priceMinor,
        costPriceMinor: data.costPriceMinor,
        taxRateBps: data.taxRateBps ?? null,
        unit: data.unit,
        lowStockThreshold: data.lowStockThreshold ?? null,
        variantsJson: data.variants,
        status: data.status,
      });

      const all = await loadShopProducts(shopId);
      const created = all.find((p) => p.id === id);
      return reply.code(201).send({ product: created });
    },
  );

  app.patch(
    '/api/shops/:shopId/products/:productId',
    {
      preHandler: [
        guards.authenticate,
        guards.requirePermission('products:write'),
        guards.requireShopAccess,
      ],
    },
    async (request, reply) => {
      const { shopId, productId } = request.params as { shopId: string; productId: string };
      const parsed = updateProductRequestSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply
          .code(400)
          .send({ error: 'Validation failed', details: parsed.error.flatten() });
      }

      const [existing] = await db
        .select()
        .from(products)
        .where(and(eq(products.id, productId), eq(products.shopId, shopId)))
        .limit(1);
      if (!existing) {
        return reply.code(404).send({ error: 'Product not found' });
      }

      const data = parsed.data;
      const serverNow = new Date();
      const serverNowIso = serverNow.toISOString();
      const fieldTimestamps: Record<string, string> = {
        ...(existing.fieldUpdatedAt ?? {}),
      };
      const auditEntries: Array<{ fieldName: string; oldValue: string; newValue: string }> = [];

      const updates: Partial<typeof products.$inferInsert> = {
        updatedAt: serverNow,
      };

      const recordChange = (fieldName: string, oldVal: unknown, newVal: unknown) => {
        const oldStr = oldVal === null || oldVal === undefined ? '' : String(oldVal);
        const newStr = newVal === null || newVal === undefined ? '' : String(newVal);
        if (oldStr !== newStr) {
          fieldTimestamps[fieldName] = serverNowIso;
          auditEntries.push({ fieldName, oldValue: oldStr, newValue: newStr });
        }
      };

      if (data.name !== undefined) {
        recordChange('name', existing.name, data.name);
        updates.name = data.name;
      }
      if (data.sku !== undefined) {
        recordChange('sku', existing.sku, data.sku);
        updates.sku = data.sku;
      }
      if (data.barcode !== undefined) {
        const normalized = data.barcode?.trim() || null;
        recordChange('barcode', existing.barcode, normalized);
        updates.barcode = normalized;
      }
      if (data.categoryId !== undefined) {
        recordChange('categoryId', existing.categoryId, data.categoryId);
        updates.categoryId = data.categoryId;
      }
      if (data.priceMinor !== undefined) {
        recordChange('priceMinor', existing.priceMinor, data.priceMinor);
        updates.priceMinor = data.priceMinor;
      }
      if (data.costPriceMinor !== undefined) {
        recordChange('costPriceMinor', existing.costPriceMinor, data.costPriceMinor);
        updates.costPriceMinor = data.costPriceMinor;
      }
      if (data.taxRateBps !== undefined) {
        recordChange('taxRateBps', existing.taxRateBps, data.taxRateBps);
        updates.taxRateBps = data.taxRateBps;
      }
      if (data.unit !== undefined) {
        recordChange('unit', existing.unit, data.unit);
        updates.unit = data.unit;
      }
      if (data.lowStockThreshold !== undefined) {
        recordChange('lowStockThreshold', existing.lowStockThreshold, data.lowStockThreshold);
        updates.lowStockThreshold = data.lowStockThreshold;
      }
      if (data.variants !== undefined) {
        updates.variantsJson = data.variants;
        fieldTimestamps.variants = serverNowIso;
      }
      if (data.status !== undefined) {
        recordChange('status', existing.status, data.status);
        updates.status = data.status;
      }
      updates.fieldUpdatedAt = fieldTimestamps;

      await db.update(products).set(updates).where(eq(products.id, productId));

      for (const entry of auditEntries) {
        await db.insert(auditLogs).values({
          id: randomUUID(),
          organisationId: request.auth!.organisationId,
          shopId,
          actorUserId: request.auth!.userId,
          deviceId: request.auth!.deviceId,
          entityType: 'product',
          entityId: productId,
          action: 'product_updated',
          fieldName: entry.fieldName,
          oldValue: entry.oldValue,
          newValue: entry.newValue,
          createdAt: serverNow,
        });
      }

      shopEventBus.publish({
        type: 'product_updated',
        shopId,
        entityId: productId,
        timestamp: serverNowIso,
      });

      const all = await loadShopProducts(shopId);
      const updated = all.find((p) => p.id === productId);
      return { product: updated };
    },
  );

  // ---- Stock Ledger ----
  app.get(
    '/api/shops/:shopId/stock/movements',
    {
      preHandler: [
        guards.authenticate,
        guards.requirePermission('stock:manage'),
        guards.requireShopAccess,
      ],
    },
    async (request) => {
      const { shopId } = request.params as { shopId: string };
      const query = request.query as { productId?: string; type?: string; limit?: string };
      const limit = Math.min(Math.max(Number(query.limit) || 100, 1), 500);

      const conditions = [eq(stockMovements.shopId, shopId)];
      if (query.productId) conditions.push(eq(stockMovements.productId, query.productId));
      if (query.type) conditions.push(eq(stockMovements.type, query.type));

      const rows = await db
        .select({
          id: stockMovements.id,
          shopId: stockMovements.shopId,
          productId: stockMovements.productId,
          productName: products.name,
          productSku: products.sku,
          type: stockMovements.type,
          quantityDelta: stockMovements.quantityDelta,
          reason: stockMovements.reason,
          userId: stockMovements.userId,
          userName: users.fullName,
          deviceId: stockMovements.deviceId,
          createdAt: stockMovements.createdAt,
        })
        .from(stockMovements)
        .innerJoin(products, eq(products.id, stockMovements.productId))
        .innerJoin(users, eq(users.id, stockMovements.userId))
        .where(and(...conditions))
        .orderBy(desc(stockMovements.createdAt))
        .limit(limit);

      const list: StockMovementDto[] = rows.map((r) => ({
        id: r.id,
        shopId: r.shopId,
        productId: r.productId,
        productName: r.productName,
        productSku: r.productSku,
        type: r.type as StockMovementType,
        quantityDelta: r.quantityDelta,
        reason: r.reason,
        userId: r.userId,
        userName: r.userName,
        deviceId: r.deviceId ?? null,
        createdAt: r.createdAt.toISOString(),
      }));

      return { movements: list };
    },
  );

  app.post(
    '/api/shops/:shopId/stock/receive',
    {
      preHandler: [
        guards.authenticate,
        guards.requirePermission('stock:manage'),
        guards.requireShopAccess,
      ],
    },
    async (request, reply) => {
      const { shopId } = request.params as { shopId: string };
      const parsed = receiveStockRequestSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply
          .code(400)
          .send({ error: 'Validation failed', details: parsed.error.flatten() });
      }

      const recordedIds: string[] = [];
      for (const item of parsed.data.items) {
        const [prod] = await db
          .select({ id: products.id })
          .from(products)
          .where(and(eq(products.id, item.productId), eq(products.shopId, shopId)))
          .limit(1);
        if (!prod) {
          return reply.code(404).send({ error: `Product not found: ${item.productId}` });
        }

        const movementId = item.movementId ?? randomUUID();
        await db
          .insert(stockMovements)
          .values({
            id: movementId,
            organisationId: request.auth!.organisationId,
            shopId,
            productId: item.productId,
            type: 'purchase',
            quantityDelta: item.quantity,
            quantityDeltaMilli: item.quantityMilli ?? item.quantity * 1000,
            batchCode: item.batchCode?.trim() || null,
            expiresAt: item.expiresAt ? new Date(item.expiresAt) : null,
            reason: parsed.data.reason,
            userId: request.auth!.userId,
            deviceId: request.auth!.deviceId,
          })
          .onConflictDoNothing({ target: stockMovements.id });
        recordedIds.push(movementId);
      }

      return reply.code(201).send({ recordedMovementIds: recordedIds });
    },
  );

  app.post(
    '/api/shops/:shopId/stock/adjust',
    {
      preHandler: [
        guards.authenticate,
        guards.requirePermission('stock:manage'),
        guards.requireShopAccess,
      ],
    },
    async (request, reply) => {
      const { shopId } = request.params as { shopId: string };
      const parsed = adjustStockRequestSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply
          .code(400)
          .send({ error: 'Validation failed', details: parsed.error.flatten() });
      }

      const [shop] = await db.select().from(shops).where(eq(shops.id, shopId)).limit(1);
      const [prod] = await db
        .select({ id: products.id })
        .from(products)
        .where(and(eq(products.id, parsed.data.productId), eq(products.shopId, shopId)))
        .limit(1);

      if (!prod || !shop) {
        return reply.code(404).send({ error: 'Product not found' });
      }

      const currentStock = await getProductCurrentStock(shopId, prod.id);
      const resultingStock = currentStock + parsed.data.quantityDelta;
      if (resultingStock < 0 && !shop.allowOverselling) {
        return reply.code(409).send({
          error: `Adjustment would result in negative stock (${resultingStock}). Enable "Allow Overselling" in Shop Settings to permit negative stock.`,
        });
      }

      const movementId = parsed.data.movementId ?? randomUUID();
      await db
        .insert(stockMovements)
        .values({
          id: movementId,
          organisationId: request.auth!.organisationId,
          shopId,
          productId: prod.id,
          type: 'adjustment',
          quantityDelta: parsed.data.quantityDelta,
          reason: parsed.data.reason,
          userId: request.auth!.userId,
          deviceId: request.auth!.deviceId,
        })
        .onConflictDoNothing({ target: stockMovements.id });

      const newStock = await getProductCurrentStock(shopId, prod.id);
      await recordAudit(db, {
        organisationId: request.auth!.organisationId,
        shopId,
        actorUserId: request.auth!.userId,
        deviceId: request.auth!.deviceId,
        entityType: 'stock',
        entityId: prod.id,
        action: 'stock_adjusted',
        fieldName: 'quantityDelta',
        oldValue: String(currentStock),
        newValue: `${newStock} (${parsed.data.quantityDelta > 0 ? '+' : ''}${parsed.data.quantityDelta}: ${parsed.data.reason})`,
      });

      return reply.code(201).send({
        movementId,
        productId: prod.id,
        currentStock: newStock,
        flaggedNegativeStock: newStock < 0,
      });
    },
  );

  app.post(
    '/api/shops/:shopId/stock/stocktake',
    {
      preHandler: [
        guards.authenticate,
        guards.requirePermission('stock:manage'),
        guards.requireShopAccess,
      ],
    },
    async (request, reply) => {
      const { shopId } = request.params as { shopId: string };
      const parsed = stocktakeRequestSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply
          .code(400)
          .send({ error: 'Validation failed', details: parsed.error.flatten() });
      }

      const adjustments: Array<{
        productId: string;
        previousStock: number;
        countedQuantity: number;
        delta: number;
        movementId: string | null;
      }> = [];

      for (const item of parsed.data.items) {
        const [prod] = await db
          .select({ id: products.id })
          .from(products)
          .where(and(eq(products.id, item.productId), eq(products.shopId, shopId)))
          .limit(1);
        if (!prod) {
          return reply.code(404).send({ error: `Product not found: ${item.productId}` });
        }

        const currentStock = await getProductCurrentStock(shopId, prod.id);
        const delta = item.countedQuantity - currentStock;
        let movementId: string | null = null;

        if (delta !== 0) {
          movementId = item.movementId ?? randomUUID();
          await db
            .insert(stockMovements)
            .values({
              id: movementId,
              organisationId: request.auth!.organisationId,
              shopId,
              productId: prod.id,
              type: 'stocktake',
              quantityDelta: delta,
              reason: `${parsed.data.reason} (counted ${item.countedQuantity}, expected ${currentStock})`,
              userId: request.auth!.userId,
              deviceId: request.auth!.deviceId,
            })
            .onConflictDoNothing({ target: stockMovements.id });
        }

        adjustments.push({
          productId: prod.id,
          previousStock: currentStock,
          countedQuantity: item.countedQuantity,
          delta,
          movementId,
        });
      }

      return reply.code(201).send({ adjustments });
    },
  );

  // ---- CSV Import Preview, Import, Export & Seed ----
  app.post(
    '/api/shops/:shopId/products/import/preview',
    {
      preHandler: [
        guards.authenticate,
        guards.requirePermission('products:write'),
        guards.requireShopAccess,
      ],
    },
    async (request, reply) => {
      const { shopId } = request.params as { shopId: string };
      const parsedBody = csvImportRequestSchema.safeParse(request.body);
      if (!parsedBody.success) {
        return reply
          .code(400)
          .send({ error: 'Validation failed', details: parsedBody.error.flatten() });
      }

      const [shop] = await db.select().from(shops).where(eq(shops.id, shopId)).limit(1);
      const currency = (shop?.currency as CurrencyCode | undefined) ?? 'USD';

      const result = parseProductsCsv(parsedBody.data.csvText, currency);
      const existingProducts = await db
        .select({ sku: products.sku, barcode: products.barcode })
        .from(products)
        .where(eq(products.shopId, shopId));

      const existingSkus = new Set(existingProducts.map((p) => p.sku.toUpperCase()));
      const existingBarcodes = new Set(
        existingProducts.map((p) => p.barcode).filter((b): b is string => Boolean(b)),
      );

      const finalValid = [];
      for (const row of result.validRows) {
        if (existingSkus.has(row.sku.toUpperCase())) {
          result.errors.push({
            rowNumber: row.rowNumber,
            field: 'sku',
            message: `SKU "${row.sku}" already exists in this shop`,
          });
        } else if (row.barcode && existingBarcodes.has(row.barcode)) {
          result.errors.push({
            rowNumber: row.rowNumber,
            field: 'barcode',
            message: `Barcode "${row.barcode}" already exists in this shop`,
          });
        } else {
          finalValid.push(row);
        }
      }

      return {
        totalDataRows: result.totalDataRows,
        validRows: finalValid,
        errors: result.errors.sort((a, b) => a.rowNumber - b.rowNumber),
      };
    },
  );

  app.post(
    '/api/shops/:shopId/products/import',
    {
      preHandler: [
        guards.authenticate,
        guards.requirePermission('products:write'),
        guards.requireShopAccess,
      ],
    },
    async (request, reply) => {
      const { shopId } = request.params as { shopId: string };
      const parsedBody = csvImportRequestSchema.safeParse(request.body);
      if (!parsedBody.success) {
        return reply
          .code(400)
          .send({ error: 'Validation failed', details: parsedBody.error.flatten() });
      }

      const [shop] = await db.select().from(shops).where(eq(shops.id, shopId)).limit(1);
      const currency = (shop?.currency as CurrencyCode | undefined) ?? 'USD';
      const result = parseProductsCsv(parsedBody.data.csvText, currency);

      const existingProducts = await db
        .select({ sku: products.sku, barcode: products.barcode })
        .from(products)
        .where(eq(products.shopId, shopId));
      const existingSkus = new Set(existingProducts.map((p) => p.sku.toUpperCase()));
      const existingBarcodes = new Set(
        existingProducts.map((p) => p.barcode).filter((b): b is string => Boolean(b)),
      );

      for (const row of result.validRows) {
        if (existingSkus.has(row.sku.toUpperCase())) {
          result.errors.push({
            rowNumber: row.rowNumber,
            field: 'sku',
            message: `SKU "${row.sku}" already exists in this shop`,
          });
        } else if (row.barcode && existingBarcodes.has(row.barcode)) {
          result.errors.push({
            rowNumber: row.rowNumber,
            field: 'barcode',
            message: `Barcode "${row.barcode}" already exists in this shop`,
          });
        }
      }

      if (result.errors.length > 0) {
        return reply.code(400).send({
          error: `CSV import rejected: ${result.errors.length} validation error(s) found`,
          errors: result.errors.sort((a, b) => a.rowNumber - b.rowNumber),
        });
      }

      const existingCats = await db.select().from(categories).where(eq(categories.shopId, shopId));
      const catByName = new Map(existingCats.map((c) => [c.name.toLowerCase(), c.id]));

      let importedCount = 0;
      let movementsCount = 0;

      for (const row of result.validRows) {
        let categoryId = catByName.get(row.categoryName.toLowerCase()) ?? null;
        if (!categoryId) {
          categoryId = randomUUID();
          await db.insert(categories).values({
            id: categoryId,
            organisationId: request.auth!.organisationId,
            shopId,
            name: row.categoryName,
            colorTone: row.categoryTone,
            status: 'active',
          });
          catByName.set(row.categoryName.toLowerCase(), categoryId);
        }

        const productId = randomUUID();
        await db.insert(products).values({
          id: productId,
          organisationId: request.auth!.organisationId,
          shopId,
          categoryId,
          name: row.name,
          sku: row.sku,
          barcode: row.barcode,
          priceMinor: row.priceMinor,
          costPriceMinor: row.costPriceMinor,
          taxRateBps: row.taxRateBps,
          unit: row.unit,
          lowStockThreshold: row.lowStockThreshold,
          variantsJson: [],
          status: row.status,
        });
        importedCount++;

        if (row.initialStock > 0) {
          await db.insert(stockMovements).values({
            id: randomUUID(),
            organisationId: request.auth!.organisationId,
            shopId,
            productId,
            type: 'purchase',
            quantityDelta: row.initialStock,
            reason: 'CSV product import initial stock',
            userId: request.auth!.userId,
            deviceId: request.auth!.deviceId,
          });
          movementsCount++;
        }
      }

      return reply.code(201).send({ importedCount, movementsCount });
    },
  );

  app.get(
    '/api/shops/:shopId/products/export.csv',
    {
      preHandler: [
        guards.authenticate,
        guards.requirePermission('products:read'),
        guards.requireShopAccess,
      ],
    },
    async (request, reply) => {
      const { shopId } = request.params as { shopId: string };
      const [shop] = await db.select().from(shops).where(eq(shops.id, shopId)).limit(1);
      const currency = (shop?.currency as CurrencyCode | undefined) ?? 'USD';
      const list = await loadShopProducts(shopId);
      const csv = serializeProductsCsv(list, currency);

      return reply
        .header('content-type', 'text/csv; charset=utf-8')
        .header('content-disposition', 'attachment; filename="products-export.csv"')
        .send(csv);
    },
  );

  app.post(
    '/api/shops/:shopId/catalogue/seed',
    {
      preHandler: [
        guards.authenticate,
        guards.requirePermission('products:write'),
        guards.requireShopAccess,
      ],
    },
    async (request, reply) => {
      const { shopId } = request.params as { shopId: string };
      const summary = await seedShopCatalogue(db, {
        organisationId: request.auth!.organisationId,
        shopId,
        userId: request.auth!.userId,
      });
      return reply.code(201).send(summary);
    },
  );
}
