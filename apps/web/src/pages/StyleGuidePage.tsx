import { useMemo, useState, type CSSProperties } from 'react';
import {
  Barcode,
  Boxes,
  Check,
  CreditCard,
  Layers,
  LayoutGrid,
  Palette,
  RefreshCw,
  ShoppingBag,
  SlidersHorizontal,
  Store,
} from 'lucide-react';
import {
  SUPPORTED_CURRENCIES,
  formatMoney,
  multiplyMoneyByInt,
  sumMoney,
  type ConnectionStatus,
  type CurrencyCode,
  type MinorUnits,
} from '@pos/shared';
import {
  BottomSheet,
  Button,
  CartLine,
  DataRow,
  EmptyState,
  Input,
  Modal,
  NumericKeypad,
  ProductTile,
  QuantityStepper,
  SearchField,
  Select,
  SkeletonLoader,
  StatusBadge,
  Toast,
  type CategoryTone,
  type StockLevel,
} from '../components/ui';
import './StyleGuidePage.css';

interface BrandPreset {
  id: string;
  label: string;
  primary: string;
  hover: string;
}

const BRAND_PRESETS: readonly BrandPreset[] = [
  { id: 'forest', label: 'Deep Forest', primary: '#1E4D3B', hover: '#163B2D' },
  { id: 'espresso', label: 'Espresso Bark', primary: '#3B2820', hover: '#2A1B15' },
  { id: 'navy', label: 'Ledger Navy', primary: '#1C3557', hover: '#13253E' },
  { id: 'oxblood', label: 'Oxblood Clay', primary: '#6E2429', hover: '#531A1E' },
];

interface DemoProduct {
  id: string;
  name: string;
  category: string;
  categoryTone: CategoryTone;
  sku: string;
  price: MinorUnits;
  stockCount: number;
  stockLevel: StockLevel;
  inactive?: boolean;
}

const DEMO_PRODUCTS: readonly DemoProduct[] = [
  {
    id: 'p1',
    name: 'Whole-Bean Espresso 250g',
    category: 'Coffee',
    categoryTone: 'clay',
    sku: 'COF-001',
    price: 1250,
    stockCount: 24,
    stockLevel: 'in_stock',
  },
  {
    id: 'p2',
    name: 'Organic Oat Milk 1L',
    category: 'Chilled',
    categoryTone: 'sage',
    sku: 'CHL-014',
    price: 380,
    stockCount: 4,
    stockLevel: 'low_stock',
  },
  {
    id: 'p3',
    name: 'Sourdough Country Loaf',
    category: 'Bakery',
    categoryTone: 'ochre',
    sku: 'BAK-008',
    price: 650,
    stockCount: 0,
    stockLevel: 'out_of_stock',
  },
  {
    id: 'p4',
    name: 'Ceramic Pour-Over Dripper',
    category: 'Hardware',
    categoryTone: 'slate',
    sku: 'HDW-022',
    price: 2800,
    stockCount: 11,
    stockLevel: 'in_stock',
  },
  {
    id: 'p5',
    name: 'Hibiscus Ginger Tonic',
    category: 'Beverages',
    categoryTone: 'plum',
    sku: 'BEV-031',
    price: 420,
    stockCount: 18,
    stockLevel: 'in_stock',
  },
  {
    id: 'p6',
    name: 'Seasonal Gift Box (Archived)',
    category: 'Gifts',
    categoryTone: 'stone',
    sku: 'GFT-009',
    price: 3500,
    stockCount: 2,
    stockLevel: 'low_stock',
    inactive: true,
  },
];

interface DemoCartItem {
  id: string;
  name: string;
  unitPrice: MinorUnits;
  quantity: number;
  note?: string;
}

export function StyleGuidePage() {
  const [brand, setBrand] = useState<BrandPreset>(BRAND_PRESETS[0]!);
  const [currency, setCurrency] = useState<CurrencyCode>('USD');
  const [connStatus, setConnStatus] = useState<ConnectionStatus>('online');

  const [searchQuery, setSearchQuery] = useState('');
  const [stepperQty, setStepperQty] = useState(2);
  const [priceInput, setPriceInput] = useState('14.50');
  const [taxSelect, setTaxSelect] = useState('exclusive');

  const [cart, setCart] = useState<DemoCartItem[]>([
    {
      id: 'p1',
      name: 'Whole-Bean Espresso 250g',
      unitPrice: 1250,
      quantity: 2,
      note: 'Ground for Aeropress',
    },
    {
      id: 'p2',
      name: 'Organic Oat Milk 1L',
      unitPrice: 380,
      quantity: 1,
    },
  ]);

  const [sheetOpen, setSheetOpen] = useState(false);
  const [modalOpen, setModalOpen] = useState(false);
  const [keypadValue, setKeypadValue] = useState('25.00');
  const [toastVisible, setToastVisible] = useState(true);

  const cartCount = useMemo(() => cart.reduce((acc, item) => acc + item.quantity, 0), [cart]);
  const cartTotal = useMemo(
    () => sumMoney(cart.map((item) => multiplyMoneyByInt(item.unitPrice, item.quantity))),
    [cart],
  );

  const themeStyle = {
    '--color-brand-primary': brand.primary,
    '--color-brand-primary-hover': brand.hover,
  } as CSSProperties;

  function addToCart(product: DemoProduct) {
    setCart((prev) => {
      const existing = prev.find((c) => c.id === product.id);
      if (existing) {
        return prev.map((c) => (c.id === product.id ? { ...c, quantity: c.quantity + 1 } : c));
      }
      return [
        ...prev,
        { id: product.id, name: product.name, unitPrice: product.price, quantity: 1 },
      ];
    });
  }

  function updateCartQty(id: string, next: number) {
    setCart((prev) => prev.map((c) => (c.id === id ? { ...c, quantity: next } : c)));
  }

  function removeCartItem(id: string) {
    setCart((prev) => prev.filter((c) => c.id !== id));
  }

  function handleKeypadDigit(digit: string) {
    setKeypadValue((prev) => {
      if (digit === '.' && prev.includes('.')) return prev;
      if (prev === '0' && digit !== '.') return digit;
      return prev.length < 9 ? `${prev}${digit}` : prev;
    });
  }

  const cartContent =
    cart.length === 0 ? (
      <EmptyState
        mode="empty"
        title="Cart is empty"
        description="Tap any product tile to add an item to this sample counter ticket."
      />
    ) : (
      cart.map((item) => (
        <CartLine
          key={item.id}
          name={item.name}
          unitPrice={item.unitPrice}
          quantity={item.quantity}
          currency={currency}
          note={item.note}
          onQuantityChange={(next) => updateCartQty(item.id, next)}
          onRemove={() => removeCartItem(item.id)}
        />
      ))
    );

  return (
    <div className="sg-shell" style={themeStyle}>
      {/* Top Bar */}
      <header className="sg-topbar">
        <div className="sg-topbar__brand">
          <div className="sg-topbar__mark" aria-hidden="true">
            <Store size={22} />
          </div>
          <div>
            <div className="sg-topbar__title">CounterCraft POS</div>
            <div className="sg-topbar__sub">Phase 1 · White-Label Design System</div>
          </div>
        </div>
        <StatusBadge connectionStatus={connStatus} />
      </header>

      <div className="sg-workspace">
        {/* Persistent Tablet/Desktop Left Navigation */}
        <nav className="sg-rail" aria-label="Style guide sections">
          <a className="sg-rail__link" href="#tokens">
            <Palette size={18} aria-hidden="true" />
            Tokens &amp; Brand
          </a>
          <a className="sg-rail__link" href="#controls">
            <SlidersHorizontal size={18} aria-hidden="true" />
            Buttons &amp; Inputs
          </a>
          <a className="sg-rail__link" href="#retail">
            <LayoutGrid size={18} aria-hidden="true" />
            Tiles &amp; Cart
          </a>
          <a className="sg-rail__link" href="#feedback">
            <Layers size={18} aria-hidden="true" />
            Overlays &amp; States
          </a>
          <a className="sg-rail__link" href="#data">
            <Boxes size={18} aria-hidden="true" />
            Rows &amp; Keypad
          </a>
        </nav>

        {/* Main Style-Guide Content */}
        <main className="sg-main">
          {/* Section 1: White-Label Controls & Tokens */}
          <section id="tokens" className="sg-section">
            <div className="sg-section__head">
              <span className="sg-section__eyebrow">01 · Foundation</span>
              <h1 className="sg-section__title">White-Label Tokens &amp; Palette</h1>
              <p className="sg-section__desc">
                Warm off-white canvas, deep ink text, configurable brand primary colour, one hot
                action accent, and status colours reserved strictly for status.
              </p>
            </div>

            <div className="sg-card">
              <div className="sg-grid-2">
                <div>
                  <p className="pos-field__label" style={{ marginBottom: 'var(--space-2)' }}>
                    Brand Primary Preview (CSS Variable Override)
                  </p>
                  <div className="sg-brand-pills" role="group" aria-label="Brand primary colour">
                    {BRAND_PRESETS.map((preset) => (
                      <button
                        key={preset.id}
                        type="button"
                        className={`sg-brand-pill ${
                          brand.id === preset.id ? 'sg-brand-pill--active' : ''
                        }`}
                        onClick={() => setBrand(preset)}
                        aria-pressed={brand.id === preset.id}
                      >
                        <span
                          className="sg-brand-pill__dot"
                          style={{ backgroundColor: preset.primary }}
                          aria-hidden="true"
                        />
                        {preset.label}
                      </button>
                    ))}
                  </div>
                </div>

                <Select
                  label="Currency Display Preview"
                  value={currency}
                  onChange={(e) => setCurrency(e.target.value as CurrencyCode)}
                  options={SUPPORTED_CURRENCIES.map((c) => ({
                    value: c.code,
                    label: `${c.code} (${c.symbol}) — ${c.name}`,
                  }))}
                  helperText="All prices are stored as integer minor units and rendered with tabular numerals."
                />
              </div>

              <div className="sg-swatches">
                <div className="sg-swatch">
                  <div
                    className="sg-swatch__chip"
                    style={{ backgroundColor: 'var(--color-canvas)' }}
                  />
                  <span className="sg-swatch__name">Warm Canvas</span>
                  <span className="sg-swatch__hex tabular-nums">#FAF7F2</span>
                </div>
                <div className="sg-swatch">
                  <div
                    className="sg-swatch__chip"
                    style={{ backgroundColor: 'var(--color-brand-primary)' }}
                  />
                  <span className="sg-swatch__name">Brand Primary</span>
                  <span className="sg-swatch__hex tabular-nums">{brand.primary}</span>
                </div>
                <div className="sg-swatch">
                  <div
                    className="sg-swatch__chip"
                    style={{ backgroundColor: 'var(--color-accent)' }}
                  />
                  <span className="sg-swatch__name">Action Accent</span>
                  <span className="sg-swatch__hex tabular-nums">#C23B17</span>
                </div>
                <div className="sg-swatch">
                  <div
                    className="sg-swatch__chip"
                    style={{ backgroundColor: 'var(--color-highlight)' }}
                  />
                  <span className="sg-swatch__name">Soft Highlight</span>
                  <span className="sg-swatch__hex tabular-nums">#F2E5CF</span>
                </div>
              </div>
            </div>
          </section>

          {/* Section 2: Buttons, Inputs, Select, Search, Stepper */}
          <section id="controls" className="sg-section">
            <div className="sg-section__head">
              <span className="sg-section__eyebrow">02 · Interactive Controls</span>
              <h2 className="sg-section__title">Buttons, Forms &amp; Steppers</h2>
              <p className="sg-section__desc">
                Every interactive control maintains at least a 48px touch target, clear focus rings,
                and tactile press feedback with no hover-only affordances.
              </p>
            </div>

            <div className="sg-card">
              <div className="sg-row">
                <Button variant="accent" size="lg" leftIcon={<CreditCard size={20} />}>
                  Charge {formatMoney(cartTotal, currency)}
                </Button>
                <Button variant="brand">Save Product</Button>
                <Button variant="secondary">Hold Cart</Button>
                <Button variant="ghost">Cancel</Button>
                <Button variant="danger">Void Sale</Button>
              </div>
              <div className="sg-row">
                <Button variant="brand" loading>
                  Saving Locally
                </Button>
                <Button variant="secondary" disabled>
                  Disabled Action
                </Button>
                <QuantityStepper
                  value={stepperQty}
                  min={0}
                  max={10}
                  onChange={setStepperQty}
                  label="Sample quantity"
                />
                <QuantityStepper
                  value={1}
                  min={1}
                  max={1}
                  disabled
                  onChange={() => undefined}
                  label="Disabled stepper"
                />
              </div>
            </div>

            <div className="sg-card">
              <SearchField
                value={searchQuery}
                onChange={setSearchQuery}
                trailingAction={
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label="Scan barcode"
                    onClick={() => setSearchQuery('COF-001')}
                  >
                    <Barcode size={20} aria-hidden="true" />
                  </Button>
                }
              />

              <div className="sg-grid-2">
                <Input
                  label="Unit Price (Numeric Keypad)"
                  inputMode="decimal"
                  tabular
                  prefix={currency}
                  value={priceInput}
                  onChange={(e) => setPriceInput(e.target.value)}
                  helperText="Opens numeric keypad on phones and tablets."
                />
                <Input
                  label="SKU Code (Error State)"
                  defaultValue="BAD SKU!!"
                  error="SKU may only contain letters, numbers, and hyphens."
                />
                <Select
                  label="Tax Mode"
                  value={taxSelect}
                  onChange={(e) => setTaxSelect(e.target.value)}
                  options={[
                    { value: 'exclusive', label: 'Tax Exclusive (added at checkout)' },
                    { value: 'inclusive', label: 'Tax Inclusive (included in shelf price)' },
                  ]}
                />
                <Input
                  label="Registered Terminal ID (Disabled)"
                  defaultValue="DEV-01-COUNTER"
                  disabled
                  helperText="Assigned when a manager registers this device."
                />
              </div>
            </div>
          </section>

          {/* Section 3: Product Tiles & Cart Lines */}
          <section id="retail" className="sg-section">
            <div className="sg-section__head">
              <span className="sg-section__eyebrow">03 · Counter Primitives</span>
              <h2 className="sg-section__title">
                Category-Coloured Product Tiles &amp; Cart Lines
              </h2>
              <p className="sg-section__desc">
                Tap any active tile to add it to the sample cart (visible in the right panel on
                desktop or the sticky pay bar on phones).
              </p>
            </div>

            <div className="sg-product-grid">
              {DEMO_PRODUCTS.map((product) => (
                <ProductTile
                  key={product.id}
                  name={product.name}
                  category={product.category}
                  categoryTone={product.categoryTone}
                  sku={product.sku}
                  price={product.price}
                  currency={currency}
                  stockCount={product.stockCount}
                  stockLevel={product.stockLevel}
                  inactive={product.inactive}
                  onSelect={() => addToCart(product)}
                />
              ))}
            </div>

            <div className="sg-card">
              <h3 className="font-display" style={{ fontSize: 'var(--text-lg)' }}>
                Cart Line Specimen
              </h3>
              <div className="pos-data-list">{cartContent}</div>
            </div>
          </section>

          {/* Section 4: Status Badges, Toasts, Overlays, Empty/Error/Offline & Skeletons */}
          <section id="feedback" className="sg-section">
            <div className="sg-section__head">
              <span className="sg-section__eyebrow">04 · System States &amp; Overlays</span>
              <h2 className="sg-section__title">
                Status Badges, Toasts, Sheets &amp; Screen States
              </h2>
              <p className="sg-section__desc">
                Reserved connection status slots, accessible dialogs, and designed loading, empty,
                error, and offline states.
              </p>
            </div>

            <div className="sg-card">
              <p className="pos-field__label">Connection Status Slots (click to preview top bar)</p>
              <div className="sg-row">
                {(['online', 'offline', 'syncing', 'sync_error'] as const).map((status) => (
                  <button
                    key={status}
                    type="button"
                    onClick={() => setConnStatus(status)}
                    style={{ background: 'none', border: 0, padding: 0 }}
                  >
                    <StatusBadge connectionStatus={status} />
                  </button>
                ))}
              </div>

              <div className="sg-row">
                <Button variant="brand" onClick={() => setSheetOpen(true)}>
                  Open Bottom Sheet
                </Button>
                <Button variant="secondary" onClick={() => setModalOpen(true)}>
                  Open Modal Dialog
                </Button>
              </div>
            </div>

            <div className="pos-data-list">
              {toastVisible && (
                <Toast
                  tone="success"
                  title="Sale saved locally"
                  description="Receipt D1-1217-0008 written to device storage and queued for sync."
                  onDismiss={() => setToastVisible(false)}
                />
              )}
              <Toast
                tone="warning"
                title="Working offline"
                description="Sales are saved on this device and will upload automatically when back online."
              />
              <Toast
                tone="error"
                title="Sync paused — 1 item needs attention"
                description="Connection timed out while uploading batch #14. Tap Retry when ready."
              />
              <Toast
                tone="info"
                title="Shift opened"
                description={`Opening cash float recorded at ${formatMoney(10000, currency)}.`}
              />
            </div>

            <div className="sg-grid-2">
              <EmptyState
                mode="empty"
                title="No matching products"
                description="Try clearing your search filter or scanning a barcode."
                action={<Button variant="secondary">Clear Search</Button>}
              />
              <EmptyState
                mode="error"
                title="Could not load shop report"
                description="The server returned an unexpected error. Your local sales are unaffected."
                action={
                  <Button variant="danger" leftIcon={<RefreshCw size={16} />}>
                    Retry Request
                  </Button>
                }
              />
              <EmptyState
                mode="offline"
                title="Offline mode active"
                description="Selling continues normally. Cross-shop reports will refresh once connected."
              />
              <div className="sg-card">
                <p className="pos-field__label">Skeleton Loaders (Loading State)</p>
                <SkeletonLoader variant="tile" count={1} label="Loading product tile" />
                <SkeletonLoader variant="row" count={1} label="Loading table row" />
                <SkeletonLoader variant="text" count={2} label="Loading lines" />
              </div>
            </div>
          </section>

          {/* Section 5: Responsive Data Rows & Numeric Keypad */}
          <section id="data" className="sg-section">
            <div className="sg-section__head">
              <span className="sg-section__eyebrow">05 · Data &amp; Counter Entry</span>
              <h2 className="sg-section__title">Responsive Data Rows &amp; Numeric Keypad</h2>
              <p className="sg-section__desc">
                Data rows stack cleanly on 375px phones and align into multi-column tables on 768px+
                screens without horizontal scrolling.
              </p>
            </div>

            <div className="pos-data-list">
              <DataRow
                title="Receipt D1-1217-0014"
                subtitle="13:24 · Cash · Terminal D1"
                cells={[
                  { label: 'Items', value: '4 units', tabular: true },
                  { label: 'Total', value: formatMoney(4280, currency), tabular: true },
                  { label: 'Status', value: <StatusBadge tone="success" label="SYNCED" /> },
                ]}
                trailing={<Button variant="secondary">Details</Button>}
              />
              <DataRow
                title="Receipt D1-1217-0015"
                subtitle="13:31 · Card (Ext) · Terminal D1"
                cells={[
                  { label: 'Items', value: '2 units', tabular: true },
                  { label: 'Total', value: formatMoney(1630, currency), tabular: true },
                  { label: 'Status', value: <StatusBadge tone="warning" label="PENDING SYNC" /> },
                ]}
                trailing={<Button variant="secondary">Details</Button>}
              />
            </div>

            <div className="sg-card">
              <div className="sg-keypad-display">
                <span className="sg-keypad-display__label">Cash Tendered</span>
                <span className="sg-keypad-display__val tabular-nums">
                  {currency} {keypadValue || '0'}
                </span>
              </div>
              <NumericKeypad
                onDigit={handleKeypadDigit}
                onBackspace={() => setKeypadValue((v) => v.slice(0, -1))}
                onClear={() => setKeypadValue('')}
                onConfirm={() => setToastVisible(true)}
                confirmLabel="Confirm Amount"
              />
            </div>
          </section>
        </main>

        {/* Persistent Desktop Side Panel (>= 1280px) */}
        <aside className="sg-sidepanel" aria-label="Sample counter cart">
          <div className="sg-sidepanel__head">
            <div>
              <h2 className="font-display" style={{ fontSize: 'var(--text-xl)' }}>
                Counter Ticket
              </h2>
              <p className="pos-cart-line__sub tabular-nums">{cartCount} items in preview</p>
            </div>
            <ShoppingBag size={22} aria-hidden="true" />
          </div>
          <div className="sg-sidepanel__body">{cartContent}</div>
          <div className="sg-sidepanel__foot">
            <div
              style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline' }}
            >
              <span className="pos-field__label">Total</span>
              <span
                className="font-display tabular-nums"
                style={{ fontSize: 'var(--text-2xl)', fontWeight: 800 }}
              >
                {formatMoney(cartTotal, currency)}
              </span>
            </div>
            <Button
              variant="accent"
              size="lg"
              fullWidth
              leftIcon={<Check size={20} />}
              onClick={() => setModalOpen(true)}
            >
              Preview Checkout Modal
            </Button>
          </div>
        </aside>
      </div>

      {/* Mobile-only Sticky Pay Bar + Bottom Navigation (< 768px) */}
      <div className="sg-mobile-dock">
        <div className="sg-sticky-pay">
          <div className="sg-sticky-pay__meta">
            <span className="sg-sticky-pay__count tabular-nums">{cartCount} items</span>
            <span className="sg-sticky-pay__total tabular-nums">
              {formatMoney(cartTotal, currency)}
            </span>
          </div>
          <Button variant="accent" onClick={() => setSheetOpen(true)}>
            View Ticket
          </Button>
        </div>
        <nav className="sg-bottom-nav" aria-label="Mobile sections">
          <a className="sg-bottom-nav__item sg-bottom-nav__item--active" href="#tokens">
            <Palette size={20} aria-hidden="true" />
            Tokens
          </a>
          <a className="sg-bottom-nav__item" href="#controls">
            <SlidersHorizontal size={20} aria-hidden="true" />
            Controls
          </a>
          <a className="sg-bottom-nav__item" href="#retail">
            <LayoutGrid size={20} aria-hidden="true" />
            Tiles
          </a>
          <a className="sg-bottom-nav__item" href="#data">
            <Boxes size={20} aria-hidden="true" />
            Keypad
          </a>
        </nav>
      </div>

      {/* Interactive BottomSheet & Modal */}
      <BottomSheet
        open={sheetOpen}
        onClose={() => setSheetOpen(false)}
        title={`Counter Ticket (${cartCount})`}
        footer={
          <Button variant="accent" size="lg" fullWidth onClick={() => setSheetOpen(false)}>
            Done · {formatMoney(cartTotal, currency)}
          </Button>
        }
      >
        <div className="pos-data-list">{cartContent}</div>
      </BottomSheet>

      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title="Confirm Counter Action"
        footer={
          <>
            <Button variant="secondary" onClick={() => setModalOpen(false)}>
              Cancel
            </Button>
            <Button variant="accent" onClick={() => setModalOpen(false)}>
              Confirm
            </Button>
          </>
        }
      >
        <p style={{ color: 'var(--color-ink-muted)' }}>
          This modal demonstrates the accessible dialog surface, keyboard Escape closing, backdrop
          dismissal, and high-contrast action hierarchy.
        </p>
      </Modal>
    </div>
  );
}
