export interface Migration {
  id: string;
  sql: string;
}

export const MIGRATIONS: readonly Migration[] = [
  {
    id: '0001_phase2_accounts_roles_settings',
    sql: `
      CREATE TABLE IF NOT EXISTS schema_migrations (
        id TEXT PRIMARY KEY,
        applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS organisations (
        id UUID PRIMARY KEY,
        name TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'active',
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS shops (
        id UUID PRIMARY KEY,
        organisation_id UUID NOT NULL REFERENCES organisations(id),
        name TEXT NOT NULL,
        business_type TEXT NOT NULL DEFAULT 'General Retail',
        brand_name TEXT NOT NULL,
        brand_primary_color TEXT NOT NULL DEFAULT '#1E4D3B',
        address TEXT NOT NULL DEFAULT '',
        phone TEXT NOT NULL DEFAULT '',
        currency TEXT NOT NULL DEFAULT 'USD',
        tax_mode TEXT NOT NULL DEFAULT 'exclusive',
        default_tax_rate_bps INTEGER NOT NULL DEFAULT 0,
        allow_per_product_tax_rates BOOLEAN NOT NULL DEFAULT TRUE,
        receipt_header TEXT NOT NULL DEFAULT 'Thank you for shopping with us!',
        receipt_footer TEXT NOT NULL DEFAULT 'Keep this receipt for returns.',
        logo_url TEXT,
        low_stock_default_threshold INTEGER NOT NULL DEFAULT 5,
        offline_session_max_hours INTEGER NOT NULL DEFAULT 24,
        status TEXT NOT NULL DEFAULT 'active',
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS users (
        id UUID PRIMARY KEY,
        organisation_id UUID NOT NULL REFERENCES organisations(id),
        shop_id UUID REFERENCES shops(id),
        role TEXT NOT NULL,
        full_name TEXT NOT NULL,
        email TEXT,
        password_hash TEXT,
        pin_hash TEXT,
        offline_pin_salt TEXT,
        offline_pin_verifier_hash TEXT,
        status TEXT NOT NULL DEFAULT 'active',
        failed_login_attempts INTEGER NOT NULL DEFAULT 0,
        locked_until TIMESTAMPTZ,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE UNIQUE INDEX IF NOT EXISTS users_email_unique_idx ON users (email);

      CREATE TABLE IF NOT EXISTS devices (
        id UUID PRIMARY KEY,
        organisation_id UUID NOT NULL REFERENCES organisations(id),
        shop_id UUID NOT NULL REFERENCES shops(id),
        device_code TEXT NOT NULL,
        name TEXT NOT NULL,
        device_secret_hash TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'active',
        registered_by_user_id UUID NOT NULL REFERENCES users(id),
        last_seen_at TIMESTAMPTZ,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE UNIQUE INDEX IF NOT EXISTS devices_shop_code_unique_idx
        ON devices (shop_id, device_code);

      CREATE TABLE IF NOT EXISTS refresh_tokens (
        id UUID PRIMARY KEY,
        user_id UUID NOT NULL REFERENCES users(id),
        device_id UUID REFERENCES devices(id),
        token_hash TEXT NOT NULL,
        expires_at TIMESTAMPTZ NOT NULL,
        revoked_at TIMESTAMPTZ,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `,
  },
  {
    id: '0002_phase3_catalogue_and_stock_ledger',
    sql: `
      ALTER TABLE shops
        ADD COLUMN IF NOT EXISTS allow_overselling BOOLEAN NOT NULL DEFAULT FALSE;

      CREATE TABLE IF NOT EXISTS categories (
        id UUID PRIMARY KEY,
        organisation_id UUID NOT NULL REFERENCES organisations(id),
        shop_id UUID NOT NULL REFERENCES shops(id),
        name TEXT NOT NULL,
        color_tone TEXT NOT NULL DEFAULT 'stone',
        status TEXT NOT NULL DEFAULT 'active',
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE UNIQUE INDEX IF NOT EXISTS categories_shop_name_unique_idx
        ON categories (shop_id, name);

      CREATE TABLE IF NOT EXISTS products (
        id UUID PRIMARY KEY,
        organisation_id UUID NOT NULL REFERENCES organisations(id),
        shop_id UUID NOT NULL REFERENCES shops(id),
        category_id UUID REFERENCES categories(id),
        name TEXT NOT NULL,
        sku TEXT NOT NULL,
        barcode TEXT,
        price_minor INTEGER NOT NULL,
        cost_price_minor INTEGER NOT NULL DEFAULT 0,
        tax_rate_bps INTEGER,
        unit TEXT NOT NULL DEFAULT 'each',
        low_stock_threshold INTEGER,
        variants_json JSONB NOT NULL DEFAULT '[]'::jsonb,
        status TEXT NOT NULL DEFAULT 'active',
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE UNIQUE INDEX IF NOT EXISTS products_shop_sku_unique_idx
        ON products (shop_id, sku);

      CREATE UNIQUE INDEX IF NOT EXISTS products_shop_barcode_unique_idx
        ON products (shop_id, barcode)
        WHERE barcode IS NOT NULL;

      CREATE TABLE IF NOT EXISTS stock_movements (
        id UUID PRIMARY KEY,
        organisation_id UUID NOT NULL REFERENCES organisations(id),
        shop_id UUID NOT NULL REFERENCES shops(id),
        product_id UUID NOT NULL REFERENCES products(id),
        type TEXT NOT NULL,
        quantity_delta INTEGER NOT NULL,
        reason TEXT NOT NULL DEFAULT '',
        user_id UUID NOT NULL REFERENCES users(id),
        device_id UUID REFERENCES devices(id),
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE INDEX IF NOT EXISTS stock_movements_shop_product_idx
        ON stock_movements (shop_id, product_id, created_at);
    `,
  },
  {
    id: '0003_phase4_sales_receipts_shifts',
    sql: `
      CREATE TABLE IF NOT EXISTS shifts (
        id UUID PRIMARY KEY,
        organisation_id UUID NOT NULL REFERENCES organisations(id),
        shop_id UUID NOT NULL REFERENCES shops(id),
        user_id UUID NOT NULL REFERENCES users(id),
        device_id UUID REFERENCES devices(id),
        status TEXT NOT NULL DEFAULT 'open',
        opening_float_minor INTEGER NOT NULL DEFAULT 0,
        expected_cash_minor INTEGER NOT NULL DEFAULT 0,
        counted_cash_minor INTEGER,
        variance_minor INTEGER,
        notes TEXT,
        opened_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        closed_at TIMESTAMPTZ
      );

      CREATE INDEX IF NOT EXISTS shifts_shop_user_status_idx
        ON shifts (shop_id, user_id, status);

      CREATE TABLE IF NOT EXISTS sales (
        id UUID PRIMARY KEY,
        organisation_id UUID NOT NULL REFERENCES organisations(id),
        shop_id UUID NOT NULL REFERENCES shops(id),
        shift_id UUID REFERENCES shifts(id),
        device_id UUID REFERENCES devices(id),
        user_id UUID NOT NULL REFERENCES users(id),
        receipt_number TEXT NOT NULL,
        currency TEXT NOT NULL,
        tax_mode TEXT NOT NULL,
        subtotal_minor INTEGER NOT NULL,
        line_discount_total_minor INTEGER NOT NULL DEFAULT 0,
        sale_discount_minor INTEGER NOT NULL DEFAULT 0,
        tax_total_minor INTEGER NOT NULL DEFAULT 0,
        grand_total_minor INTEGER NOT NULL,
        total_tendered_minor INTEGER NOT NULL,
        change_due_minor INTEGER NOT NULL DEFAULT 0,
        notes TEXT,
        status TEXT NOT NULL DEFAULT 'completed',
        client_created_at TIMESTAMPTZ NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE UNIQUE INDEX IF NOT EXISTS sales_shop_receipt_unique_idx
        ON sales (shop_id, receipt_number);

      CREATE INDEX IF NOT EXISTS sales_shop_created_idx
        ON sales (shop_id, created_at);

      CREATE TABLE IF NOT EXISTS sale_items (
        id UUID PRIMARY KEY,
        sale_id UUID NOT NULL REFERENCES sales(id),
        product_id UUID NOT NULL REFERENCES products(id),
        product_name_snapshot TEXT NOT NULL,
        sku_snapshot TEXT NOT NULL,
        unit_snapshot TEXT NOT NULL,
        variant_label TEXT,
        quantity INTEGER NOT NULL,
        unit_price_minor_snapshot INTEGER NOT NULL,
        tax_rate_bps_snapshot INTEGER NOT NULL,
        line_discount_minor INTEGER NOT NULL DEFAULT 0,
        line_net_minor INTEGER NOT NULL,
        line_tax_minor INTEGER NOT NULL,
        line_total_minor INTEGER NOT NULL,
        note TEXT
      );

      CREATE INDEX IF NOT EXISTS sale_items_sale_idx ON sale_items (sale_id);

      CREATE TABLE IF NOT EXISTS sale_payments (
        id UUID PRIMARY KEY,
        sale_id UUID NOT NULL REFERENCES sales(id),
        method TEXT NOT NULL,
        amount_minor INTEGER NOT NULL,
        reference TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE INDEX IF NOT EXISTS sale_payments_sale_idx ON sale_payments (sale_id);

      CREATE TABLE IF NOT EXISTS receipt_reprints (
        id UUID PRIMARY KEY,
        sale_id UUID NOT NULL REFERENCES sales(id),
        shop_id UUID NOT NULL REFERENCES shops(id),
        user_id UUID NOT NULL REFERENCES users(id),
        device_id UUID REFERENCES devices(id),
        paper_width_mm INTEGER NOT NULL DEFAULT 80,
        channel TEXT NOT NULL DEFAULT 'print',
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE INDEX IF NOT EXISTS receipt_reprints_sale_idx ON receipt_reprints (sale_id);
    `,
  },
  {
    id: '0004_phase6_sync_and_quarantine',
    sql: `
      CREATE TABLE IF NOT EXISTS processed_outbox_entries (
        id UUID PRIMARY KEY,
        organisation_id UUID NOT NULL REFERENCES organisations(id),
        shop_id UUID NOT NULL REFERENCES shops(id),
        sale_id UUID NOT NULL,
        status TEXT NOT NULL,
        result_json JSONB NOT NULL,
        server_received_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE INDEX IF NOT EXISTS processed_outbox_shop_sale_idx
        ON processed_outbox_entries (shop_id, sale_id);

      CREATE TABLE IF NOT EXISTS quarantined_sales (
        id UUID PRIMARY KEY,
        organisation_id UUID NOT NULL REFERENCES organisations(id),
        shop_id UUID NOT NULL REFERENCES shops(id),
        outbox_id UUID NOT NULL,
        sale_id UUID NOT NULL,
        user_id UUID NOT NULL REFERENCES users(id),
        device_id UUID REFERENCES devices(id),
        reason TEXT NOT NULL,
        claimed_total_minor INTEGER NOT NULL,
        expected_total_minor INTEGER,
        payload_json JSONB NOT NULL,
        status TEXT NOT NULL DEFAULT 'open',
        client_created_at TIMESTAMPTZ NOT NULL,
        server_received_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE INDEX IF NOT EXISTS quarantined_sales_shop_status_idx
        ON quarantined_sales (shop_id, status);
    `,
  },
  {
    id: '0005_phase7_multidevice_transfers_audit',
    sql: `
      ALTER TABLE products
        ADD COLUMN IF NOT EXISTS field_updated_at JSONB NOT NULL DEFAULT '{}'::jsonb;

      CREATE TABLE IF NOT EXISTS negative_stock_reviews (
        id UUID PRIMARY KEY,
        organisation_id UUID NOT NULL REFERENCES organisations(id),
        shop_id UUID NOT NULL REFERENCES shops(id),
        product_id UUID NOT NULL REFERENCES products(id),
        trigger_sale_id UUID,
        status TEXT NOT NULL DEFAULT 'open',
        resolution_note TEXT,
        resolved_by_user_id UUID REFERENCES users(id),
        flagged_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        resolved_at TIMESTAMPTZ
      );

      CREATE INDEX IF NOT EXISTS negative_stock_reviews_shop_status_idx
        ON negative_stock_reviews (shop_id, status);

      CREATE TABLE IF NOT EXISTS audit_logs (
        id UUID PRIMARY KEY,
        organisation_id UUID NOT NULL REFERENCES organisations(id),
        shop_id UUID REFERENCES shops(id),
        actor_user_id UUID NOT NULL REFERENCES users(id),
        device_id UUID REFERENCES devices(id),
        entity_type TEXT NOT NULL,
        entity_id UUID NOT NULL,
        action TEXT NOT NULL,
        field_name TEXT,
        old_value TEXT,
        new_value TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE INDEX IF NOT EXISTS audit_logs_shop_created_idx
        ON audit_logs (shop_id, created_at);

      CREATE TABLE IF NOT EXISTS stock_transfers (
        id UUID PRIMARY KEY,
        organisation_id UUID NOT NULL REFERENCES organisations(id),
        from_shop_id UUID NOT NULL REFERENCES shops(id),
        to_shop_id UUID NOT NULL REFERENCES shops(id),
        source_product_id UUID NOT NULL REFERENCES products(id),
        destination_product_id UUID REFERENCES products(id),
        quantity INTEGER NOT NULL,
        status TEXT NOT NULL DEFAULT 'in_transit',
        out_movement_id UUID NOT NULL,
        in_movement_id UUID,
        notes TEXT NOT NULL DEFAULT '',
        created_by_user_id UUID NOT NULL REFERENCES users(id),
        received_by_user_id UUID REFERENCES users(id),
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        received_at TIMESTAMPTZ
      );

      CREATE INDEX IF NOT EXISTS stock_transfers_org_status_idx
        ON stock_transfers (organisation_id, status);
    `,
  },
  {
    id: '0006_phase8_refunds_voids_customers',
    sql: `
      CREATE TABLE IF NOT EXISTS customers (
        id UUID PRIMARY KEY,
        organisation_id UUID NOT NULL REFERENCES organisations(id),
        shop_id UUID NOT NULL REFERENCES shops(id),
        full_name TEXT NOT NULL,
        phone TEXT NOT NULL DEFAULT '',
        loyalty_points INTEGER NOT NULL DEFAULT 0,
        status TEXT NOT NULL DEFAULT 'active',
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE INDEX IF NOT EXISTS customers_shop_idx ON customers (shop_id);

      ALTER TABLE sales
        ADD COLUMN IF NOT EXISTS customer_id UUID REFERENCES customers(id);

      CREATE TABLE IF NOT EXISTS sale_corrections (
        id UUID PRIMARY KEY,
        organisation_id UUID NOT NULL REFERENCES organisations(id),
        shop_id UUID NOT NULL REFERENCES shops(id),
        type TEXT NOT NULL,
        original_sale_id UUID REFERENCES sales(id),
        reason TEXT NOT NULL,
        return_to_stock BOOLEAN NOT NULL DEFAULT FALSE,
        refund_total_minor INTEGER NOT NULL DEFAULT 0,
        tax_total_minor INTEGER NOT NULL DEFAULT 0,
        requested_by_user_id UUID NOT NULL REFERENCES users(id),
        approved_by_user_id UUID NOT NULL REFERENCES users(id),
        device_id UUID REFERENCES devices(id),
        client_created_at TIMESTAMPTZ NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE INDEX IF NOT EXISTS sale_corrections_shop_created_idx
        ON sale_corrections (shop_id, created_at);

      CREATE TABLE IF NOT EXISTS sale_correction_items (
        id UUID PRIMARY KEY,
        correction_id UUID NOT NULL REFERENCES sale_corrections(id),
        sale_item_id UUID,
        product_id UUID NOT NULL,
        product_name_snapshot TEXT NOT NULL,
        quantity INTEGER NOT NULL,
        amount_minor INTEGER NOT NULL,
        tax_minor INTEGER NOT NULL DEFAULT 0,
        movement_id UUID
      );

      CREATE INDEX IF NOT EXISTS sale_correction_items_corr_idx
        ON sale_correction_items (correction_id);
    `,
  },
  {
    id: '0007_phase9_retention_privacy',
    sql: `
      ALTER TABLE shops
        ADD COLUMN IF NOT EXISTS data_retention_days INTEGER NOT NULL DEFAULT 365;
    `,
  },
  {
    id: '0008_wave_c_purchasing_batches_milli',
    sql: `
      ALTER TABLE stock_movements
        ADD COLUMN IF NOT EXISTS quantity_delta_milli INTEGER,
        ADD COLUMN IF NOT EXISTS batch_code TEXT,
        ADD COLUMN IF NOT EXISTS expires_at TIMESTAMPTZ;

      ALTER TABLE sale_items
        ADD COLUMN IF NOT EXISTS quantity_milli INTEGER;

      CREATE TABLE IF NOT EXISTS suppliers (
        id UUID PRIMARY KEY,
        organisation_id UUID NOT NULL REFERENCES organisations(id),
        shop_id UUID NOT NULL REFERENCES shops(id),
        name TEXT NOT NULL,
        contact_name TEXT NOT NULL DEFAULT '',
        phone TEXT NOT NULL DEFAULT '',
        email TEXT NOT NULL DEFAULT '',
        notes TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT 'active',
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE INDEX IF NOT EXISTS suppliers_shop_idx ON suppliers (shop_id);

      CREATE TABLE IF NOT EXISTS purchase_orders (
        id UUID PRIMARY KEY,
        organisation_id UUID NOT NULL REFERENCES organisations(id),
        shop_id UUID NOT NULL REFERENCES shops(id),
        supplier_id UUID NOT NULL REFERENCES suppliers(id),
        po_number TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'ordered',
        expected_at TIMESTAMPTZ,
        notes TEXT NOT NULL DEFAULT '',
        created_by_user_id UUID NOT NULL REFERENCES users(id),
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE UNIQUE INDEX IF NOT EXISTS purchase_orders_shop_po_unique_idx
        ON purchase_orders (shop_id, po_number);

      CREATE TABLE IF NOT EXISTS purchase_order_items (
        id UUID PRIMARY KEY,
        po_id UUID NOT NULL REFERENCES purchase_orders(id),
        product_id UUID NOT NULL REFERENCES products(id),
        ordered_qty_milli INTEGER NOT NULL,
        received_qty_milli INTEGER NOT NULL DEFAULT 0,
        unit_cost_minor INTEGER NOT NULL DEFAULT 0
      );

      CREATE INDEX IF NOT EXISTS purchase_order_items_po_idx
        ON purchase_order_items (po_id);
    `,
  },
  {
    id: '0009_saas_trial_paystack_billing',
    sql: `
      ALTER TABLE organisations
        ADD COLUMN IF NOT EXISTS plan TEXT NOT NULL DEFAULT 'business',
        ADD COLUMN IF NOT EXISTS subscription_status TEXT NOT NULL DEFAULT 'active',
        ADD COLUMN IF NOT EXISTS trial_ends_at TIMESTAMPTZ,
        ADD COLUMN IF NOT EXISTS current_period_end TIMESTAMPTZ,
        ADD COLUMN IF NOT EXISTS paystack_customer_code TEXT,
        ADD COLUMN IF NOT EXISTS paystack_subscription_code TEXT,
        ADD COLUMN IF NOT EXISTS max_shops INTEGER NOT NULL DEFAULT 999;

      CREATE TABLE IF NOT EXISTS billing_payments (
        id UUID PRIMARY KEY,
        organisation_id UUID NOT NULL REFERENCES organisations(id),
        reference TEXT NOT NULL,
        plan TEXT NOT NULL,
        amount_kobo INTEGER NOT NULL,
        currency TEXT NOT NULL DEFAULT 'NGN',
        status TEXT NOT NULL DEFAULT 'pending',
        channel TEXT,
        paid_at TIMESTAMPTZ,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE UNIQUE INDEX IF NOT EXISTS billing_payments_reference_unique_idx
        ON billing_payments (reference);

      CREATE INDEX IF NOT EXISTS billing_payments_org_idx
        ON billing_payments (organisation_id, created_at);
    `,
  },
];
