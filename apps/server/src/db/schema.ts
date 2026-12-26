import {
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import type { ProductVariantDto } from '@pos/shared';

export const organisations = pgTable('organisations', {
  id: uuid('id').primaryKey(),
  name: text('name').notNull(),
  status: text('status').notNull().default('active'),
  plan: text('plan').notNull().default('business'),
  subscriptionStatus: text('subscription_status').notNull().default('active'), // 'trial' | 'active' | 'expired'
  trialEndsAt: timestamp('trial_ends_at', { withTimezone: true }),
  currentPeriodEnd: timestamp('current_period_end', { withTimezone: true }),
  paystackCustomerCode: text('paystack_customer_code'),
  paystackSubscriptionCode: text('paystack_subscription_code'),
  maxShops: integer('max_shops').notNull().default(999),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const shops = pgTable('shops', {
  id: uuid('id').primaryKey(),
  organisationId: uuid('organisation_id')
    .notNull()
    .references(() => organisations.id),
  name: text('name').notNull(),
  businessType: text('business_type').notNull().default('General Retail'),
  brandName: text('brand_name').notNull(),
  brandPrimaryColor: text('brand_primary_color').notNull().default('#1E4D3B'),
  address: text('address').notNull().default(''),
  phone: text('phone').notNull().default(''),
  currency: text('currency').notNull().default('USD'),
  taxMode: text('tax_mode').notNull().default('exclusive'),
  defaultTaxRateBps: integer('default_tax_rate_bps').notNull().default(0),
  allowPerProductTaxRates: boolean('allow_per_product_tax_rates').notNull().default(true),
  receiptHeader: text('receipt_header').notNull().default('Thank you for shopping with us!'),
  receiptFooter: text('receipt_footer').notNull().default('Keep this receipt for returns.'),
  logoUrl: text('logo_url'),
  lowStockDefaultThreshold: integer('low_stock_default_threshold').notNull().default(5),
  allowOverselling: boolean('allow_overselling').notNull().default(false),
  offlineSessionMaxHours: integer('offline_session_max_hours').notNull().default(24),
  dataRetentionDays: integer('data_retention_days').notNull().default(365),
  status: text('status').notNull().default('active'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const users = pgTable(
  'users',
  {
    id: uuid('id').primaryKey(),
    organisationId: uuid('organisation_id')
      .notNull()
      .references(() => organisations.id),
    shopId: uuid('shop_id').references(() => shops.id),
    role: text('role').notNull(), // 'owner' | 'manager' | 'cashier'
    fullName: text('full_name').notNull(),
    email: text('email'),
    passwordHash: text('password_hash'),
    pinHash: text('pin_hash'),
    offlinePinSalt: text('offline_pin_salt'),
    offlinePinVerifierHash: text('offline_pin_verifier_hash'),
    status: text('status').notNull().default('active'),
    failedLoginAttempts: integer('failed_login_attempts').notNull().default(0),
    lockedUntil: timestamp('locked_until', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [uniqueIndex('users_email_unique_idx').on(table.email)],
);

export const devices = pgTable(
  'devices',
  {
    id: uuid('id').primaryKey(),
    organisationId: uuid('organisation_id')
      .notNull()
      .references(() => organisations.id),
    shopId: uuid('shop_id')
      .notNull()
      .references(() => shops.id),
    deviceCode: text('device_code').notNull(),
    name: text('name').notNull(),
    deviceSecretHash: text('device_secret_hash').notNull(),
    status: text('status').notNull().default('active'), // 'active' | 'revoked'
    registeredByUserId: uuid('registered_by_user_id')
      .notNull()
      .references(() => users.id),
    lastSeenAt: timestamp('last_seen_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [uniqueIndex('devices_shop_code_unique_idx').on(table.shopId, table.deviceCode)],
);

export const refreshTokens = pgTable('refresh_tokens', {
  id: uuid('id').primaryKey(),
  userId: uuid('user_id')
    .notNull()
    .references(() => users.id),
  deviceId: uuid('device_id').references(() => devices.id),
  tokenHash: text('token_hash').notNull(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  revokedAt: timestamp('revoked_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const categories = pgTable(
  'categories',
  {
    id: uuid('id').primaryKey(),
    organisationId: uuid('organisation_id')
      .notNull()
      .references(() => organisations.id),
    shopId: uuid('shop_id')
      .notNull()
      .references(() => shops.id),
    name: text('name').notNull(),
    colorTone: text('color_tone').notNull().default('stone'),
    status: text('status').notNull().default('active'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [uniqueIndex('categories_shop_name_unique_idx').on(table.shopId, table.name)],
);

export const products = pgTable(
  'products',
  {
    id: uuid('id').primaryKey(),
    organisationId: uuid('organisation_id')
      .notNull()
      .references(() => organisations.id),
    shopId: uuid('shop_id')
      .notNull()
      .references(() => shops.id),
    categoryId: uuid('category_id').references(() => categories.id),
    name: text('name').notNull(),
    sku: text('sku').notNull(),
    barcode: text('barcode'),
    priceMinor: integer('price_minor').notNull(),
    costPriceMinor: integer('cost_price_minor').notNull().default(0),
    taxRateBps: integer('tax_rate_bps'),
    unit: text('unit').notNull().default('each'),
    lowStockThreshold: integer('low_stock_threshold'),
    variantsJson: jsonb('variants_json').$type<ProductVariantDto[]>().notNull().default([]),
    fieldUpdatedAt: jsonb('field_updated_at').$type<Record<string, string>>().notNull().default({}),
    status: text('status').notNull().default('active'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [uniqueIndex('products_shop_sku_unique_idx').on(table.shopId, table.sku)],
);

export const stockMovements = pgTable(
  'stock_movements',
  {
    id: uuid('id').primaryKey(),
    organisationId: uuid('organisation_id')
      .notNull()
      .references(() => organisations.id),
    shopId: uuid('shop_id')
      .notNull()
      .references(() => shops.id),
    productId: uuid('product_id')
      .notNull()
      .references(() => products.id),
    type: text('type').notNull(),
    quantityDelta: integer('quantity_delta').notNull(),
    quantityDeltaMilli: integer('quantity_delta_milli'),
    batchCode: text('batch_code'),
    expiresAt: timestamp('expires_at', { withTimezone: true }),
    reason: text('reason').notNull().default(''),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    deviceId: uuid('device_id').references(() => devices.id),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('stock_movements_shop_product_idx').on(table.shopId, table.productId, table.createdAt),
  ],
);

export const shifts = pgTable(
  'shifts',
  {
    id: uuid('id').primaryKey(),
    organisationId: uuid('organisation_id')
      .notNull()
      .references(() => organisations.id),
    shopId: uuid('shop_id')
      .notNull()
      .references(() => shops.id),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    deviceId: uuid('device_id').references(() => devices.id),
    status: text('status').notNull().default('open'), // 'open' | 'closed'
    openingFloatMinor: integer('opening_float_minor').notNull().default(0),
    expectedCashMinor: integer('expected_cash_minor').notNull().default(0),
    countedCashMinor: integer('counted_cash_minor'),
    varianceMinor: integer('variance_minor'),
    notes: text('notes'),
    openedAt: timestamp('opened_at', { withTimezone: true }).notNull().defaultNow(),
    closedAt: timestamp('closed_at', { withTimezone: true }),
  },
  (table) => [index('shifts_shop_user_status_idx').on(table.shopId, table.userId, table.status)],
);

export const sales = pgTable(
  'sales',
  {
    id: uuid('id').primaryKey(),
    organisationId: uuid('organisation_id')
      .notNull()
      .references(() => organisations.id),
    shopId: uuid('shop_id')
      .notNull()
      .references(() => shops.id),
    shiftId: uuid('shift_id').references(() => shifts.id),
    customerId: uuid('customer_id'),
    deviceId: uuid('device_id').references(() => devices.id),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    receiptNumber: text('receipt_number').notNull(),
    currency: text('currency').notNull(),
    taxMode: text('tax_mode').notNull(),
    subtotalMinor: integer('subtotal_minor').notNull(),
    lineDiscountTotalMinor: integer('line_discount_total_minor').notNull().default(0),
    saleDiscountMinor: integer('sale_discount_minor').notNull().default(0),
    taxTotalMinor: integer('tax_total_minor').notNull().default(0),
    grandTotalMinor: integer('grand_total_minor').notNull(),
    totalTenderedMinor: integer('total_tendered_minor').notNull(),
    changeDueMinor: integer('change_due_minor').notNull().default(0),
    notes: text('notes'),
    status: text('status').notNull().default('completed'),
    clientCreatedAt: timestamp('client_created_at', { withTimezone: true }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('sales_shop_receipt_unique_idx').on(table.shopId, table.receiptNumber),
    index('sales_shop_created_idx').on(table.shopId, table.createdAt),
  ],
);

export const saleItems = pgTable(
  'sale_items',
  {
    id: uuid('id').primaryKey(),
    saleId: uuid('sale_id')
      .notNull()
      .references(() => sales.id),
    productId: uuid('product_id')
      .notNull()
      .references(() => products.id),
    productNameSnapshot: text('product_name_snapshot').notNull(),
    skuSnapshot: text('sku_snapshot').notNull(),
    unitSnapshot: text('unit_snapshot').notNull(),
    variantLabel: text('variant_label'),
    quantity: integer('quantity').notNull(),
    quantityMilli: integer('quantity_milli'),
    unitPriceMinorSnapshot: integer('unit_price_minor_snapshot').notNull(),
    taxRateBpsSnapshot: integer('tax_rate_bps_snapshot').notNull(),
    lineDiscountMinor: integer('line_discount_minor').notNull().default(0),
    lineNetMinor: integer('line_net_minor').notNull(),
    lineTaxMinor: integer('line_tax_minor').notNull(),
    lineTotalMinor: integer('line_total_minor').notNull(),
    note: text('note'),
  },
  (table) => [index('sale_items_sale_idx').on(table.saleId)],
);

export const salePayments = pgTable(
  'sale_payments',
  {
    id: uuid('id').primaryKey(),
    saleId: uuid('sale_id')
      .notNull()
      .references(() => sales.id),
    method: text('method').notNull(),
    amountMinor: integer('amount_minor').notNull(),
    reference: text('reference'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index('sale_payments_sale_idx').on(table.saleId)],
);

export const receiptReprints = pgTable(
  'receipt_reprints',
  {
    id: uuid('id').primaryKey(),
    saleId: uuid('sale_id')
      .notNull()
      .references(() => sales.id),
    shopId: uuid('shop_id')
      .notNull()
      .references(() => shops.id),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    deviceId: uuid('device_id').references(() => devices.id),
    paperWidthMm: integer('paper_width_mm').notNull().default(80),
    channel: text('channel').notNull().default('print'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index('receipt_reprints_sale_idx').on(table.saleId)],
);

export const processedOutboxEntries = pgTable(
  'processed_outbox_entries',
  {
    id: uuid('id').primaryKey(), // client outboxId
    organisationId: uuid('organisation_id')
      .notNull()
      .references(() => organisations.id),
    shopId: uuid('shop_id')
      .notNull()
      .references(() => shops.id),
    saleId: uuid('sale_id').notNull(),
    status: text('status').notNull(), // 'accepted' | 'quarantined'
    resultJson: jsonb('result_json').$type<Record<string, unknown>>().notNull(),
    serverReceivedAt: timestamp('server_received_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [index('processed_outbox_shop_sale_idx').on(table.shopId, table.saleId)],
);

export const quarantinedSales = pgTable(
  'quarantined_sales',
  {
    id: uuid('id').primaryKey(),
    organisationId: uuid('organisation_id')
      .notNull()
      .references(() => organisations.id),
    shopId: uuid('shop_id')
      .notNull()
      .references(() => shops.id),
    outboxId: uuid('outbox_id').notNull(),
    saleId: uuid('sale_id').notNull(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    deviceId: uuid('device_id').references(() => devices.id),
    reason: text('reason').notNull(),
    claimedTotalMinor: integer('claimed_total_minor').notNull(),
    expectedTotalMinor: integer('expected_total_minor'),
    payloadJson: jsonb('payload_json').$type<Record<string, unknown>>().notNull(),
    status: text('status').notNull().default('open'), // 'open' | 'resolved'
    clientCreatedAt: timestamp('client_created_at', { withTimezone: true }).notNull(),
    serverReceivedAt: timestamp('server_received_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [index('quarantined_sales_shop_status_idx').on(table.shopId, table.status)],
);

export const negativeStockReviews = pgTable(
  'negative_stock_reviews',
  {
    id: uuid('id').primaryKey(),
    organisationId: uuid('organisation_id')
      .notNull()
      .references(() => organisations.id),
    shopId: uuid('shop_id')
      .notNull()
      .references(() => shops.id),
    productId: uuid('product_id')
      .notNull()
      .references(() => products.id),
    triggerSaleId: uuid('trigger_sale_id'),
    status: text('status').notNull().default('open'), // 'open' | 'resolved'
    resolutionNote: text('resolution_note'),
    resolvedByUserId: uuid('resolved_by_user_id').references(() => users.id),
    flaggedAt: timestamp('flagged_at', { withTimezone: true }).notNull().defaultNow(),
    resolvedAt: timestamp('resolved_at', { withTimezone: true }),
  },
  (table) => [index('negative_stock_reviews_shop_status_idx').on(table.shopId, table.status)],
);

export const auditLogs = pgTable(
  'audit_logs',
  {
    id: uuid('id').primaryKey(),
    organisationId: uuid('organisation_id')
      .notNull()
      .references(() => organisations.id),
    shopId: uuid('shop_id').references(() => shops.id),
    actorUserId: uuid('actor_user_id')
      .notNull()
      .references(() => users.id),
    deviceId: uuid('device_id').references(() => devices.id),
    entityType: text('entity_type').notNull(),
    entityId: uuid('entity_id').notNull(),
    action: text('action').notNull(),
    fieldName: text('field_name'),
    oldValue: text('old_value'),
    newValue: text('new_value'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index('audit_logs_shop_created_idx').on(table.shopId, table.createdAt)],
);

export const stockTransfers = pgTable(
  'stock_transfers',
  {
    id: uuid('id').primaryKey(),
    organisationId: uuid('organisation_id')
      .notNull()
      .references(() => organisations.id),
    fromShopId: uuid('from_shop_id')
      .notNull()
      .references(() => shops.id),
    toShopId: uuid('to_shop_id')
      .notNull()
      .references(() => shops.id),
    sourceProductId: uuid('source_product_id')
      .notNull()
      .references(() => products.id),
    destinationProductId: uuid('destination_product_id').references(() => products.id),
    quantity: integer('quantity').notNull(),
    status: text('status').notNull().default('in_transit'), // 'in_transit' | 'received' | 'cancelled'
    outMovementId: uuid('out_movement_id').notNull(),
    inMovementId: uuid('in_movement_id'),
    notes: text('notes').notNull().default(''),
    createdByUserId: uuid('created_by_user_id')
      .notNull()
      .references(() => users.id),
    receivedByUserId: uuid('received_by_user_id').references(() => users.id),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    receivedAt: timestamp('received_at', { withTimezone: true }),
  },
  (table) => [index('stock_transfers_org_status_idx').on(table.organisationId, table.status)],
);

export const customers = pgTable(
  'customers',
  {
    id: uuid('id').primaryKey(),
    organisationId: uuid('organisation_id')
      .notNull()
      .references(() => organisations.id),
    shopId: uuid('shop_id')
      .notNull()
      .references(() => shops.id),
    fullName: text('full_name').notNull(),
    phone: text('phone').notNull().default(''),
    loyaltyPoints: integer('loyalty_points').notNull().default(0),
    status: text('status').notNull().default('active'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index('customers_shop_idx').on(table.shopId)],
);

export const saleCorrections = pgTable(
  'sale_corrections',
  {
    id: uuid('id').primaryKey(),
    organisationId: uuid('organisation_id')
      .notNull()
      .references(() => organisations.id),
    shopId: uuid('shop_id')
      .notNull()
      .references(() => shops.id),
    type: text('type').notNull(), // 'refund' | 'void'
    originalSaleId: uuid('original_sale_id').references(() => sales.id),
    reason: text('reason').notNull(),
    returnToStock: boolean('return_to_stock').notNull().default(false),
    refundTotalMinor: integer('refund_total_minor').notNull().default(0),
    taxTotalMinor: integer('tax_total_minor').notNull().default(0),
    requestedByUserId: uuid('requested_by_user_id')
      .notNull()
      .references(() => users.id),
    approvedByUserId: uuid('approved_by_user_id')
      .notNull()
      .references(() => users.id),
    deviceId: uuid('device_id').references(() => devices.id),
    clientCreatedAt: timestamp('client_created_at', { withTimezone: true }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index('sale_corrections_shop_created_idx').on(table.shopId, table.createdAt)],
);

export const saleCorrectionItems = pgTable(
  'sale_correction_items',
  {
    id: uuid('id').primaryKey(),
    correctionId: uuid('correction_id')
      .notNull()
      .references(() => saleCorrections.id),
    saleItemId: uuid('sale_item_id'),
    productId: uuid('product_id').notNull(),
    productNameSnapshot: text('product_name_snapshot').notNull(),
    quantity: integer('quantity').notNull(),
    amountMinor: integer('amount_minor').notNull(),
    taxMinor: integer('tax_minor').notNull().default(0),
    movementId: uuid('movement_id'),
  },
  (table) => [index('sale_correction_items_corr_idx').on(table.correctionId)],
);

export const suppliers = pgTable(
  'suppliers',
  {
    id: uuid('id').primaryKey(),
    organisationId: uuid('organisation_id')
      .notNull()
      .references(() => organisations.id),
    shopId: uuid('shop_id')
      .notNull()
      .references(() => shops.id),
    name: text('name').notNull(),
    contactName: text('contact_name').notNull().default(''),
    phone: text('phone').notNull().default(''),
    email: text('email').notNull().default(''),
    notes: text('notes').notNull().default(''),
    status: text('status').notNull().default('active'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index('suppliers_shop_idx').on(table.shopId)],
);

export const purchaseOrders = pgTable(
  'purchase_orders',
  {
    id: uuid('id').primaryKey(),
    organisationId: uuid('organisation_id')
      .notNull()
      .references(() => organisations.id),
    shopId: uuid('shop_id')
      .notNull()
      .references(() => shops.id),
    supplierId: uuid('supplier_id')
      .notNull()
      .references(() => suppliers.id),
    poNumber: text('po_number').notNull(),
    status: text('status').notNull().default('ordered'),
    expectedAt: timestamp('expected_at', { withTimezone: true }),
    notes: text('notes').notNull().default(''),
    createdByUserId: uuid('created_by_user_id')
      .notNull()
      .references(() => users.id),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [uniqueIndex('purchase_orders_shop_po_unique_idx').on(table.shopId, table.poNumber)],
);

export const purchaseOrderItems = pgTable(
  'purchase_order_items',
  {
    id: uuid('id').primaryKey(),
    poId: uuid('po_id')
      .notNull()
      .references(() => purchaseOrders.id),
    productId: uuid('product_id')
      .notNull()
      .references(() => products.id),
    orderedQtyMilli: integer('ordered_qty_milli').notNull(),
    receivedQtyMilli: integer('received_qty_milli').notNull().default(0),
    unitCostMinor: integer('unit_cost_minor').notNull().default(0),
  },
  (table) => [index('purchase_order_items_po_idx').on(table.poId)],
);

export const billingPayments = pgTable(
  'billing_payments',
  {
    id: uuid('id').primaryKey(),
    organisationId: uuid('organisation_id')
      .notNull()
      .references(() => organisations.id),
    reference: text('reference').notNull(),
    plan: text('plan').notNull(),
    amountKobo: integer('amount_kobo').notNull(),
    currency: text('currency').notNull().default('NGN'),
    status: text('status').notNull().default('pending'), // 'pending' | 'success' | 'failed'
    channel: text('channel'),
    paidAt: timestamp('paid_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('billing_payments_reference_unique_idx').on(table.reference),
    index('billing_payments_org_idx').on(table.organisationId, table.createdAt),
  ],
);

export type OrganisationRow = typeof organisations.$inferSelect;
export type BillingPaymentRow = typeof billingPayments.$inferSelect;
export type ShopRow = typeof shops.$inferSelect;
export type UserRow = typeof users.$inferSelect;
export type DeviceRow = typeof devices.$inferSelect;
export type RefreshTokenRow = typeof refreshTokens.$inferSelect;
export type CategoryRow = typeof categories.$inferSelect;
export type ProductRow = typeof products.$inferSelect;
export type StockMovementRow = typeof stockMovements.$inferSelect;
export type ShiftRow = typeof shifts.$inferSelect;
export type SaleRow = typeof sales.$inferSelect;
export type SaleItemRow = typeof saleItems.$inferSelect;
export type SalePaymentRow = typeof salePayments.$inferSelect;
export type QuarantinedSaleRow = typeof quarantinedSales.$inferSelect;
