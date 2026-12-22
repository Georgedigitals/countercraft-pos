import { randomUUID } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import type { CategoryToneDto, ProductUnit, ProductVariantDto } from '@pos/shared';
import type { AppDb } from './client.js';
import { categories, products, stockMovements } from './schema.js';

interface SeedCategory {
  name: string;
  colorTone: CategoryToneDto;
}

interface SeedProduct {
  name: string;
  sku: string;
  barcode: string;
  category: string;
  priceMinor: number;
  costPriceMinor: number;
  taxRateBps: number | null;
  unit: ProductUnit;
  lowStockThreshold: number | null;
  initialStock: number;
  variants?: Array<{ label: string; skuSuffix?: string; priceDeltaMinor?: number }>;
}

const SEED_CATEGORIES: readonly SeedCategory[] = [
  { name: 'Coffee & Tea', colorTone: 'clay' },
  { name: 'Chilled & Dairy', colorTone: 'sage' },
  { name: 'Bakery & Pantry', colorTone: 'ochre' },
  { name: 'Household & Care', colorTone: 'slate' },
  { name: 'Beverages', colorTone: 'plum' },
  { name: 'Snacks & Bulk', colorTone: 'stone' },
];

export const SEED_PRODUCTS: readonly SeedProduct[] = [
  // Coffee & Tea (7)
  {
    name: 'House Espresso Beans 250g',
    sku: 'COF-001',
    barcode: '5010001000011',
    category: 'Coffee & Tea',
    priceMinor: 1250,
    costPriceMinor: 720,
    taxRateBps: 0,
    unit: 'each',
    lowStockThreshold: 6,
    initialStock: 24,
    variants: [{ label: 'Whole Bean' }, { label: 'Filter Grind' }, { label: 'Espresso Grind' }],
  },
  {
    name: 'Single-Origin Filter Roast 250g',
    sku: 'COF-002',
    barcode: '5010001000028',
    category: 'Coffee & Tea',
    priceMinor: 1450,
    costPriceMinor: 840,
    taxRateBps: 0,
    unit: 'each',
    lowStockThreshold: 5,
    initialStock: 3,
  },
  {
    name: 'Decaf Swiss Water Roast 250g',
    sku: 'COF-003',
    barcode: '5010001000035',
    category: 'Coffee & Tea',
    priceMinor: 1320,
    costPriceMinor: 780,
    taxRateBps: 0,
    unit: 'each',
    lowStockThreshold: 4,
    initialStock: 11,
  },
  {
    name: 'Assam Loose Leaf Tea 100g',
    sku: 'TEA-004',
    barcode: '5010001000042',
    category: 'Coffee & Tea',
    priceMinor: 680,
    costPriceMinor: 350,
    taxRateBps: 0,
    unit: 'each',
    lowStockThreshold: 5,
    initialStock: 19,
  },
  {
    name: 'Bergamot Earl Grey 40 Bags',
    sku: 'TEA-005',
    barcode: '5010001000059',
    category: 'Coffee & Tea',
    priceMinor: 540,
    costPriceMinor: 280,
    taxRateBps: 0,
    unit: 'each',
    lowStockThreshold: 5,
    initialStock: 14,
  },
  {
    name: 'Ceremonial Matcha Tin 30g',
    sku: 'TEA-006',
    barcode: '5010001000066',
    category: 'Coffee & Tea',
    priceMinor: 1890,
    costPriceMinor: 1100,
    taxRateBps: 0,
    unit: 'each',
    lowStockThreshold: 4,
    initialStock: 2,
  },
  {
    name: 'Spiced Chai Concentrate 500ml',
    sku: 'TEA-007',
    barcode: '5010001000073',
    category: 'Coffee & Tea',
    priceMinor: 750,
    costPriceMinor: 410,
    taxRateBps: 0,
    unit: 'litre',
    lowStockThreshold: 5,
    initialStock: 9,
  },

  // Chilled & Dairy (7)
  {
    name: 'Organic Whole Milk 1L',
    sku: 'CHL-008',
    barcode: '5010001000080',
    category: 'Chilled & Dairy',
    priceMinor: 240,
    costPriceMinor: 145,
    taxRateBps: 0,
    unit: 'litre',
    lowStockThreshold: 8,
    initialStock: 22,
  },
  {
    name: 'Barista Oat Drink 1L',
    sku: 'CHL-009',
    barcode: '5010001000097',
    category: 'Chilled & Dairy',
    priceMinor: 380,
    costPriceMinor: 230,
    taxRateBps: 0,
    unit: 'litre',
    lowStockThreshold: 6,
    initialStock: 4,
  },
  {
    name: 'Salted Farmhouse Butter 250g',
    sku: 'CHL-010',
    barcode: '5010001000103',
    category: 'Chilled & Dairy',
    priceMinor: 420,
    costPriceMinor: 260,
    taxRateBps: 0,
    unit: 'each',
    lowStockThreshold: 5,
    initialStock: 16,
  },
  {
    name: 'Greek Strained Yoghurt 500g',
    sku: 'CHL-011',
    barcode: '5010001000110',
    category: 'Chilled & Dairy',
    priceMinor: 360,
    costPriceMinor: 210,
    taxRateBps: 0,
    unit: 'each',
    lowStockThreshold: 5,
    initialStock: 12,
  },
  {
    name: 'Aged Cheddar Block 200g',
    sku: 'CHL-012',
    barcode: '5010001000127',
    category: 'Chilled & Dairy',
    priceMinor: 495,
    costPriceMinor: 295,
    taxRateBps: 0,
    unit: 'each',
    lowStockThreshold: 5,
    initialStock: 15,
  },
  {
    name: 'Free-Range Eggs 6-Pack',
    sku: 'CHL-013',
    barcode: '5010001000134',
    category: 'Chilled & Dairy',
    priceMinor: 330,
    costPriceMinor: 205,
    taxRateBps: 0,
    unit: 'each',
    lowStockThreshold: 6,
    initialStock: 18,
  },
  {
    name: 'Fresh Basil Pesto 180g',
    sku: 'CHL-014',
    barcode: '5010001000141',
    category: 'Chilled & Dairy',
    priceMinor: 460,
    costPriceMinor: 250,
    taxRateBps: 0,
    unit: 'each',
    lowStockThreshold: 4,
    initialStock: 0,
  },

  // Bakery & Pantry (7)
  {
    name: 'Country Sourdough Loaf',
    sku: 'BAK-015',
    barcode: '5010001000158',
    category: 'Bakery & Pantry',
    priceMinor: 580,
    costPriceMinor: 260,
    taxRateBps: 0,
    unit: 'each',
    lowStockThreshold: 4,
    initialStock: 0,
  },
  {
    name: 'Seeded Rye Boule',
    sku: 'BAK-016',
    barcode: '5010001000165',
    category: 'Bakery & Pantry',
    priceMinor: 620,
    costPriceMinor: 290,
    taxRateBps: 0,
    unit: 'each',
    lowStockThreshold: 4,
    initialStock: 7,
  },
  {
    name: 'All-Butter Croissant',
    sku: 'BAK-017',
    barcode: '5010001000172',
    category: 'Bakery & Pantry',
    priceMinor: 290,
    costPriceMinor: 120,
    taxRateBps: 0,
    unit: 'each',
    lowStockThreshold: 6,
    initialStock: 14,
  },
  {
    name: 'Extra-Virgin Olive Oil 500ml',
    sku: 'PAN-018',
    barcode: '5010001000189',
    category: 'Bakery & Pantry',
    priceMinor: 1180,
    costPriceMinor: 710,
    taxRateBps: 0,
    unit: 'litre',
    lowStockThreshold: 4,
    initialStock: 10,
  },
  {
    name: 'Wildflower Raw Honey 340g',
    sku: 'PAN-019',
    barcode: '5010001000196',
    category: 'Bakery & Pantry',
    priceMinor: 890,
    costPriceMinor: 520,
    taxRateBps: 0,
    unit: 'each',
    lowStockThreshold: 4,
    initialStock: 3,
  },
  {
    name: 'Bronze-Die Rigatoni 500g',
    sku: 'PAN-020',
    barcode: '5010001000202',
    category: 'Bakery & Pantry',
    priceMinor: 310,
    costPriceMinor: 165,
    taxRateBps: 0,
    unit: 'each',
    lowStockThreshold: 6,
    initialStock: 26,
  },
  {
    name: 'San Marzano Tomatoes 400g',
    sku: 'PAN-021',
    barcode: '5010001000219',
    category: 'Bakery & Pantry',
    priceMinor: 280,
    costPriceMinor: 150,
    taxRateBps: 0,
    unit: 'each',
    lowStockThreshold: 8,
    initialStock: 30,
  },

  // Household & Care (7)
  {
    name: 'Plant-Based Dish Soap 500ml',
    sku: 'HHD-022',
    barcode: '5010001000226',
    category: 'Household & Care',
    priceMinor: 450,
    costPriceMinor: 230,
    taxRateBps: 1500,
    unit: 'litre',
    lowStockThreshold: 5,
    initialStock: 17,
    variants: [{ label: 'Lemon Verbena' }, { label: 'Unscented' }],
  },
  {
    name: 'Recycled Kitchen Roll 2-Pack',
    sku: 'HHD-023',
    barcode: '5010001000233',
    category: 'Household & Care',
    priceMinor: 390,
    costPriceMinor: 210,
    taxRateBps: 1500,
    unit: 'each',
    lowStockThreshold: 6,
    initialStock: 20,
  },
  {
    name: 'Olive Oil Hand Wash 300ml',
    sku: 'HHD-024',
    barcode: '5010001000240',
    category: 'Household & Care',
    priceMinor: 640,
    costPriceMinor: 330,
    taxRateBps: 1500,
    unit: 'each',
    lowStockThreshold: 4,
    initialStock: 12,
  },
  {
    name: 'Beeswax Food Wraps (Set of 3)',
    sku: 'HHD-025',
    barcode: '5010001000257',
    category: 'Household & Care',
    priceMinor: 1200,
    costPriceMinor: 650,
    taxRateBps: 1500,
    unit: 'each',
    lowStockThreshold: 4,
    initialStock: 3,
  },
  {
    name: 'Cotton Canvas Tote Bag',
    sku: 'HHD-026',
    barcode: '5010001000264',
    category: 'Household & Care',
    priceMinor: 750,
    costPriceMinor: 310,
    taxRateBps: 1500,
    unit: 'each',
    lowStockThreshold: 5,
    initialStock: 25,
  },
  {
    name: 'Soy Wax Counter Candle',
    sku: 'HHD-027',
    barcode: '5010001000271',
    category: 'Household & Care',
    priceMinor: 1400,
    costPriceMinor: 690,
    taxRateBps: 1500,
    unit: 'each',
    lowStockThreshold: 4,
    initialStock: 8,
    variants: [{ label: 'Cedar & Fig' }, { label: 'Bergamot' }],
  },
  {
    name: 'Stainless Steel Sponge 2-Pack',
    sku: 'HHD-028',
    barcode: '5010001000288',
    category: 'Household & Care',
    priceMinor: 320,
    costPriceMinor: 140,
    taxRateBps: 1500,
    unit: 'each',
    lowStockThreshold: 5,
    initialStock: 15,
  },

  // Beverages (6)
  {
    name: 'Sparkling Mineral Water 750ml',
    sku: 'BEV-029',
    barcode: '5010001000295',
    category: 'Beverages',
    priceMinor: 260,
    costPriceMinor: 115,
    taxRateBps: 1000,
    unit: 'litre',
    lowStockThreshold: 10,
    initialStock: 36,
  },
  {
    name: 'Hibiscus Ginger Tonic 330ml',
    sku: 'BEV-030',
    barcode: '5010001000301',
    category: 'Beverages',
    priceMinor: 340,
    costPriceMinor: 170,
    taxRateBps: 1000,
    unit: 'each',
    lowStockThreshold: 8,
    initialStock: 21,
  },
  {
    name: 'Cold-Pressed Apple Juice 500ml',
    sku: 'BEV-031',
    barcode: '5010001000318',
    category: 'Beverages',
    priceMinor: 410,
    costPriceMinor: 210,
    taxRateBps: 0,
    unit: 'litre',
    lowStockThreshold: 6,
    initialStock: 13,
  },
  {
    name: 'Raw Ginger Kombucha 330ml',
    sku: 'BEV-032',
    barcode: '5010001000325',
    category: 'Beverages',
    priceMinor: 390,
    costPriceMinor: 205,
    taxRateBps: 1000,
    unit: 'each',
    lowStockThreshold: 6,
    initialStock: 4,
  },
  {
    name: 'Sicilian Blood Orange Soda',
    sku: 'BEV-033',
    barcode: '5010001000332',
    category: 'Beverages',
    priceMinor: 275,
    costPriceMinor: 135,
    taxRateBps: 1000,
    unit: 'each',
    lowStockThreshold: 8,
    initialStock: 28,
  },
  {
    name: 'Iced Matcha Oat Latte 250ml',
    sku: 'BEV-034',
    barcode: '5010001000349',
    category: 'Beverages',
    priceMinor: 395,
    costPriceMinor: 210,
    taxRateBps: 1000,
    unit: 'each',
    lowStockThreshold: 6,
    initialStock: 12,
  },

  // Snacks & Bulk (6)
  {
    name: 'Dark Chocolate Sea Salt 70% Bar',
    sku: 'SNK-035',
    barcode: '5010001000356',
    category: 'Snacks & Bulk',
    priceMinor: 420,
    costPriceMinor: 225,
    taxRateBps: 1000,
    unit: 'each',
    lowStockThreshold: 8,
    initialStock: 29,
    variants: [{ label: '70% Dark' }, { label: 'Milk Hazelnut', priceDeltaMinor: 30 }],
  },
  {
    name: 'Roasted Salted Almonds (Bulk)',
    sku: 'SNK-036',
    barcode: '5010001000363',
    category: 'Snacks & Bulk',
    priceMinor: 1650,
    costPriceMinor: 980,
    taxRateBps: 0,
    unit: 'kg',
    lowStockThreshold: 5,
    initialStock: 14,
  },
  {
    name: 'Rolled Jumbo Oats (Bulk)',
    sku: 'SNK-037',
    barcode: '5010001000370',
    category: 'Snacks & Bulk',
    priceMinor: 320,
    costPriceMinor: 160,
    taxRateBps: 0,
    unit: 'kg',
    lowStockThreshold: 6,
    initialStock: 20,
  },
  {
    name: 'Rosemary Sea Salt Crackers',
    sku: 'SNK-038',
    barcode: '5010001000387',
    category: 'Snacks & Bulk',
    priceMinor: 380,
    costPriceMinor: 195,
    taxRateBps: 0,
    unit: 'each',
    lowStockThreshold: 6,
    initialStock: 16,
  },
  {
    name: 'Kettle-Cooked Olive Oil Crisps',
    sku: 'SNK-039',
    barcode: '5010001000394',
    category: 'Snacks & Bulk',
    priceMinor: 295,
    costPriceMinor: 145,
    taxRateBps: 1000,
    unit: 'each',
    lowStockThreshold: 8,
    initialStock: 25,
  },
  {
    name: 'Organic Dried Mango Strips 150g',
    sku: 'SNK-040',
    barcode: '5010001000400',
    category: 'Snacks & Bulk',
    priceMinor: 520,
    costPriceMinor: 290,
    taxRateBps: 0,
    unit: 'each',
    lowStockThreshold: 5,
    initialStock: 3,
  },
];

export async function seedShopCatalogue(
  db: AppDb,
  params: { organisationId: string; shopId: string; userId: string },
): Promise<{ categoriesCreated: number; productsCreated: number; movementsCreated: number }> {
  const { organisationId, shopId, userId } = params;

  const existingCats = await db.select().from(categories).where(eq(categories.shopId, shopId));
  const categoryByName = new Map(existingCats.map((c) => [c.name.toLowerCase(), c.id]));

  let categoriesCreated = 0;
  for (const cat of SEED_CATEGORIES) {
    if (!categoryByName.has(cat.name.toLowerCase())) {
      const id = randomUUID();
      await db.insert(categories).values({
        id,
        organisationId,
        shopId,
        name: cat.name,
        colorTone: cat.colorTone,
        status: 'active',
      });
      categoryByName.set(cat.name.toLowerCase(), id);
      categoriesCreated++;
    }
  }

  let productsCreated = 0;
  let movementsCreated = 0;

  for (const item of SEED_PRODUCTS) {
    const existing = await db
      .select({ id: products.id })
      .from(products)
      .where(and(eq(products.shopId, shopId), eq(products.sku, item.sku)))
      .limit(1);

    if (existing.length > 0) continue;

    const productId = randomUUID();
    const variants: ProductVariantDto[] = (item.variants ?? []).map((v) => ({
      id: randomUUID(),
      label: v.label,
      skuSuffix: v.skuSuffix,
      priceDeltaMinor: v.priceDeltaMinor ?? 0,
    }));

    await db.insert(products).values({
      id: productId,
      organisationId,
      shopId,
      categoryId: categoryByName.get(item.category.toLowerCase()) ?? null,
      name: item.name,
      sku: item.sku,
      barcode: item.barcode,
      priceMinor: item.priceMinor,
      costPriceMinor: item.costPriceMinor,
      taxRateBps: item.taxRateBps,
      unit: item.unit,
      lowStockThreshold: item.lowStockThreshold,
      variantsJson: variants,
      status: 'active',
    });
    productsCreated++;

    if (item.initialStock > 0) {
      await db.insert(stockMovements).values({
        id: randomUUID(),
        organisationId,
        shopId,
        productId,
        type: 'purchase',
        quantityDelta: item.initialStock,
        reason: 'Initial opening stock seed',
        userId,
        deviceId: null,
      });
      movementsCreated++;
    }
  }

  return { categoriesCreated, productsCreated, movementsCreated };
}
