import { useCallback, useEffect, useMemo, useState } from 'react';
import { Barcode, CreditCard, PauseCircle, PlayCircle, ShoppingBag, Tag } from 'lucide-react';
import {
  calculateLineGrossFromMilli,
  calculateSaleTotals,
  formatMoney,
  formatQuantity,
  getCurrencyConfig,
  hasPermission,
  parseMajorToMinor,
  parseQuantityToMilli,
  type CategoryDto,
  type CustomerDto,
  type ProductDto,
  type SaleDto,
} from '@pos/shared';
import {
  BottomSheet,
  Button,
  CartLine,
  EmptyState,
  Input,
  Modal,
  ProductTile,
  SearchField,
  Select,
  SkeletonLoader,
  Toast,
} from '../components/ui';
import { BarcodeScannerModal } from '../components/BarcodeScannerModal';
import { CheckoutModal, type PaymentLegDraft } from '../components/CheckoutModal';
import { ReceiptModal } from '../components/ReceiptModal';
import { useAuth } from '../context/AuthContext';
import { api } from '../lib/api';
import { useKeyboardWedgeScanner } from '../lib/useBarcodeScanner';
import { useRealtimeEvents } from '../lib/useRealtimeEvents';
import { posDb } from '../db/posDb';
import {
  commitLocalSale,
  getLocalProductsWithStock,
  hydrateLocalCatalogue,
} from '../db/localSales';
import { getLocalCustomers, getLocalOpenShift, hydrateLocalCustomers } from '../db/localShifts';
import './SellPage.css';

interface CartEntry {
  key: string;
  product: ProductDto;
  variantLabel: string | null;
  unitPriceMinor: number;
  quantity: number;
  quantityMilli?: number;
  lineDiscountMinor: number;
  note: string;
}

interface HeldCart {
  id: string;
  label: string;
  savedAt: string;
  items: CartEntry[];
  saleDiscountMinor: number;
  notes: string;
  customerId: string;
}

export function SellPage() {
  const { activeShop, accessToken, user, connectionStatus, registeredDevice } = useAuth();
  const currency = activeShop?.currency ?? 'USD';
  const canWholeSaleDiscount = user ? hasPermission(user.role, 'sales:discount') : false;

  const [categories, setCategories] = useState<CategoryDto[]>([]);
  const [products, setProducts] = useState<ProductDto[]>([]);
  const [customers, setCustomers] = useState<CustomerDto[]>([]);
  const [selectedCustomerId, setSelectedCustomerId] = useState('');
  const [activeShiftId, setActiveShiftId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [search, setSearch] = useState('');
  const [selectedCategoryId, setSelectedCategoryId] = useState('');
  const [scannerOpen, setScannerOpen] = useState(false);

  // Cart & Hold/Resume (persisted per shop in localStorage so mid-sale refreshes never lose items)
  const [cart, setCart] = useState<CartEntry[]>([]);
  const [saleDiscountMinor, setSaleDiscountMinor] = useState(0);
  const [saleNotes, setSaleNotes] = useState('');
  const [heldCarts, setHeldCarts] = useState<HeldCart[]>([]);
  const [cartHydratedShopId, setCartHydratedShopId] = useState<string | null>(null);
  const [heldModalOpen, setHeldModalOpen] = useState(false);

  // Restore saved draft cart & held carts whenever activeShop changes or page refreshes
  useEffect(() => {
    if (!activeShop) return;
    try {
      const raw = localStorage.getItem(`pos.draftCart.v1:${activeShop.id}`);
      if (raw) {
        const parsed = JSON.parse(raw) as {
          cart?: CartEntry[];
          saleDiscountMinor?: number;
          saleNotes?: string;
          selectedCustomerId?: string;
          heldCarts?: HeldCart[];
        };
        setCart(Array.isArray(parsed.cart) ? parsed.cart : []);
        setSaleDiscountMinor(
          typeof parsed.saleDiscountMinor === 'number' ? parsed.saleDiscountMinor : 0,
        );
        setSaleNotes(typeof parsed.saleNotes === 'string' ? parsed.saleNotes : '');
        setSelectedCustomerId(
          typeof parsed.selectedCustomerId === 'string' ? parsed.selectedCustomerId : '',
        );
        setHeldCarts(Array.isArray(parsed.heldCarts) ? parsed.heldCarts : []);
      } else {
        setCart([]);
        setSaleDiscountMinor(0);
        setSaleNotes('');
        setSelectedCustomerId('');
        setHeldCarts([]);
      }
    } catch {
      // ignore corrupted draft
    }
    setCartHydratedShopId(activeShop.id);
  }, [activeShop]);

  // Persist active draft cart & held carts to localStorage
  useEffect(() => {
    if (!activeShop || cartHydratedShopId !== activeShop.id) return;
    try {
      localStorage.setItem(
        `pos.draftCart.v1:${activeShop.id}`,
        JSON.stringify({
          cart,
          saleDiscountMinor,
          saleNotes,
          selectedCustomerId,
          heldCarts,
        }),
      );
    } catch {
      // ignore storage quota errors on draft cart
    }
  }, [
    activeShop,
    cartHydratedShopId,
    cart,
    saleDiscountMinor,
    saleNotes,
    selectedCustomerId,
    heldCarts,
  ]);

  // Mobile cart sheet & modals
  const [cartSheetOpen, setCartSheetOpen] = useState(false);
  const [variantProduct, setVariantProduct] = useState<ProductDto | null>(null);
  const [weightProduct, setWeightProduct] = useState<ProductDto | null>(null);
  const [weightInput, setWeightInput] = useState('0.500');
  const [editingLine, setEditingLine] = useState<CartEntry | null>(null);
  const [lineDiscInput, setLineDiscInput] = useState('0.00');
  const [lineDiscError, setLineDiscError] = useState<string | null>(null);
  const [lineNoteInput, setLineNoteInput] = useState('');
  const [discountModalOpen, setDiscountModalOpen] = useState(false);
  const [saleDiscInput, setSaleDiscInput] = useState('0.00');
  const [saleDiscError, setSaleDiscError] = useState<string | null>(null);

  // Checkout & Receipt
  const [checkoutOpen, setCheckoutOpen] = useState(false);
  const [submittingSale, setSubmittingSale] = useState(false);
  const [checkoutError, setCheckoutError] = useState<string | null>(null);
  const [completedSale, setCompletedSale] = useState<SaleDto | null>(null);

  const loadProducts = useCallback(async () => {
    if (!activeShop) return;
    setLoading(true);
    setError(null);
    try {
      // 1. Always load immediately from IndexedDB so offline cold starts work instantaneously
      const [local, localCusts, localShift] = await Promise.all([
        getLocalProductsWithStock(posDb, activeShop.id),
        getLocalCustomers(posDb, activeShop.id),
        user ? getLocalOpenShift(posDb, activeShop.id, user.id) : Promise.resolve(null),
      ]);
      setCustomers(localCusts);
      if (localShift) setActiveShiftId(localShift.id);

      if (local.products.length > 0 || connectionStatus === 'offline' || !accessToken) {
        setCategories(local.categories);
        setProducts(local.products);
        setLoading(false);
      }

      // 2. When online, hydrate latest server snapshot into IndexedDB and re-derive local stock
      if (connectionStatus === 'online' && accessToken) {
        try {
          const [catRes, prodRes, custRes, shiftRes] = await Promise.all([
            api.listCategories(accessToken, activeShop.id),
            api.listProducts(accessToken, activeShop.id, { includeInactive: false }),
            api.listCustomers(accessToken, activeShop.id).catch(() => null),
            api.currentShift(accessToken, activeShop.id).catch(() => null),
          ]);
          await hydrateLocalCatalogue(posDb, {
            shop: activeShop,
            categories: catRes.categories,
            products: prodRes.products,
          });
          if (custRes) {
            await hydrateLocalCustomers(posDb, activeShop.id, custRes.customers);
            setCustomers(await getLocalCustomers(posDb, activeShop.id));
          }
          if (shiftRes?.shift) {
            setActiveShiftId(shiftRes.shift.id);
          }
          const refreshed = await getLocalProductsWithStock(posDb, activeShop.id);
          setCategories(refreshed.categories);
          setProducts(refreshed.products);
        } catch {
          // Stay smoothly on cached local catalogue if network drops mid-fetch
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load local catalogue');
    } finally {
      setLoading(false);
    }
  }, [activeShop, accessToken, connectionStatus, user]);

  useEffect(() => {
    void loadProducts();
  }, [loadProducts]);

  useRealtimeEvents({
    shopId: activeShop?.id ?? null,
    accessToken,
    enabled: connectionStatus === 'online',
    onRefresh: useCallback(() => {
      void loadProducts();
    }, [loadProducts]),
  });

  const addItemToCart = useCallback(
    (
      product: ProductDto,
      variantLabel: string | null = null,
      priceDeltaMinor = 0,
      quantityMilli?: number,
    ) => {
      const key =
        quantityMilli !== undefined
          ? `${product.id}::${variantLabel ?? ''}::${quantityMilli}`
          : `${product.id}::${variantLabel ?? ''}`;
      const unitPriceMinor = product.priceMinor + priceDeltaMinor;
      setCart((prev) => {
        const existing = prev.find((c) => c.key === key);
        if (existing && quantityMilli === undefined) {
          return prev.map((c) => (c.key === key ? { ...c, quantity: c.quantity + 1 } : c));
        }
        return [
          ...prev,
          {
            key: quantityMilli !== undefined ? `${key}::${crypto.randomUUID().slice(0, 6)}` : key,
            product,
            variantLabel,
            unitPriceMinor,
            quantity:
              quantityMilli !== undefined ? Math.max(1, Math.round(quantityMilli / 1000)) : 1,
            quantityMilli,
            lineDiscountMinor: 0,
            note: '',
          },
        ];
      });
    },
    [],
  );

  const handleBarcodeScan = useCallback(
    (code: string) => {
      const match = products.find(
        (p) =>
          (p.barcode && p.barcode.toLowerCase() === code.toLowerCase()) ||
          p.sku.toLowerCase() === code.toLowerCase(),
      );
      if (!match) {
        setError(`No product found for barcode "${code}"`);
        return;
      }
      if (match.variants.length > 0) {
        setVariantProduct(match);
      } else {
        addItemToCart(match);
        setNotice(`Added ${match.name}`);
      }
    },
    [products, addItemToCart],
  );

  useKeyboardWedgeScanner(
    handleBarcodeScan,
    !checkoutOpen && !completedSale && !discountModalOpen && !editingLine && !heldModalOpen,
  );

  const filteredProducts = useMemo(() => {
    const q = search.trim().toLowerCase();
    return products.filter((p) => {
      if (selectedCategoryId && p.categoryId !== selectedCategoryId) return false;
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        p.sku.toLowerCase().includes(q) ||
        (p.barcode && p.barcode.toLowerCase().includes(q))
      );
    });
  }, [products, search, selectedCategoryId]);

  const currencyMinorUnits = getCurrencyConfig(currency).minorUnits;
  const currencyDivisor = 10 ** currencyMinorUnits;

  const getLineSubtotalMinor = useCallback((entry: CartEntry): number => {
    if (entry.quantityMilli !== undefined) {
      return calculateLineGrossFromMilli(entry.unitPriceMinor, entry.quantityMilli);
    }
    return entry.unitPriceMinor * entry.quantity;
  }, []);

  const formatMinorForInput = useCallback(
    (minor: number): string => (minor / currencyDivisor).toFixed(currencyMinorUnits),
    [currencyDivisor, currencyMinorUnits],
  );

  const clampedCart = useMemo(
    () =>
      cart.map((c) => {
        const maxDisc = getLineSubtotalMinor(c);
        return c.lineDiscountMinor > maxDisc ? { ...c, lineDiscountMinor: maxDisc } : c;
      }),
    [cart, getLineSubtotalMinor],
  );

  const maxSaleDiscountMinor = useMemo(
    () => clampedCart.reduce((acc, c) => acc + (getLineSubtotalMinor(c) - c.lineDiscountMinor), 0),
    [clampedCart, getLineSubtotalMinor],
  );

  const effectiveSaleDiscountMinor = Math.min(Math.max(0, saleDiscountMinor), maxSaleDiscountMinor);

  const totals = useMemo(() => {
    if (clampedCart.length === 0 || !activeShop) {
      return {
        netSubtotalMinor: 0,
        taxTotalMinor: 0,
        lineDiscountTotalMinor: 0,
        saleDiscountMinor: 0,
        grandTotalMinor: 0,
      };
    }
    try {
      return calculateSaleTotals({
        lines: clampedCart.map((c) => ({
          unitPriceMinor: c.unitPriceMinor,
          quantity: c.quantity,
          quantityMilli: c.quantityMilli,
          lineDiscountMinor: c.lineDiscountMinor,
          taxRateBps: activeShop.allowPerProductTaxRates
            ? (c.product.taxRateBps ?? activeShop.defaultTaxRateBps)
            : activeShop.defaultTaxRateBps,
        })),
        saleDiscountMinor: effectiveSaleDiscountMinor,
        taxMode: activeShop.taxMode,
        defaultTaxRateBps: activeShop.defaultTaxRateBps,
      });
    } catch {
      return {
        netSubtotalMinor: 0,
        taxTotalMinor: 0,
        lineDiscountTotalMinor: 0,
        saleDiscountMinor: 0,
        grandTotalMinor: 0,
      };
    }
  }, [clampedCart, effectiveSaleDiscountMinor, activeShop]);

  const itemCount = useMemo(() => cart.reduce((acc, c) => acc + c.quantity, 0), [cart]);

  function handleTileClick(product: ProductDto) {
    if (product.variants.length > 0) {
      setVariantProduct(product);
    } else if (product.unit === 'kg' || product.unit === 'litre') {
      setWeightInput('0.500');
      setWeightProduct(product);
    } else {
      addItemToCart(product);
    }
  }

  function handleHoldCart() {
    if (cart.length === 0) return;
    setHeldCarts((prev) => [
      {
        id: crypto.randomUUID(),
        label: `Cart #${prev.length + 1} (${itemCount} items)`,
        savedAt: new Date().toLocaleTimeString(),
        items: cart,
        saleDiscountMinor,
        notes: saleNotes,
        customerId: selectedCustomerId,
      },
      ...prev,
    ]);
    setCart([]);
    setSaleDiscountMinor(0);
    setSaleNotes('');
    setSelectedCustomerId('');
    setCartSheetOpen(false);
    setNotice('Cart placed on hold.');
  }

  function handleResumeCart(held: HeldCart) {
    setCart(held.items);
    setSaleDiscountMinor(held.saleDiscountMinor);
    setSaleNotes(held.notes);
    setSelectedCustomerId(held.customerId);
    setHeldCarts((prev) => prev.filter((h) => h.id !== held.id));
    setHeldModalOpen(false);
    setNotice(`Resumed ${held.label}`);
  }

  async function handleCompleteSale(payments: PaymentLegDraft[]) {
    if (!activeShop || !user || cart.length === 0) return;
    setSubmittingSale(true);
    setCheckoutError(null);
    try {
      // NON-NEGOTIABLE PRINCIPLE #2:
      // Commit sale + stock movements + outbox entry in ONE IndexedDB transaction
      // BEFORE clearing the cart or showing the receipt/success UI.
      const { sale } = await commitLocalSale(posDb, {
        shop: activeShop,
        userId: user.id,
        cashierName: user.fullName,
        deviceId: registeredDevice?.deviceId ?? null,
        deviceCode: registeredDevice?.deviceCode ?? 'POS',
        shiftId: activeShiftId,
        customerId: selectedCustomerId || null,
        items: clampedCart.map((c) => ({
          product: c.product,
          variantLabel: c.variantLabel,
          unitPriceMinor: c.unitPriceMinor,
          quantity: c.quantity,
          quantityMilli: c.quantityMilli,
          lineDiscountMinor: c.lineDiscountMinor,
          note: c.note || null,
        })),
        saleDiscountMinor: effectiveSaleDiscountMinor,
        payments: payments.map((p) => ({
          id: p.id,
          method: p.method,
          amountMinor: p.amountMinor,
          reference: p.reference,
        })),
        notes: saleNotes || null,
      });

      setCheckoutOpen(false);
      setCartSheetOpen(false);
      setCart([]);
      setSaleDiscountMinor(0);
      setSaleNotes('');
      setSelectedCustomerId('');
      setCompletedSale(sale);
      setNotice(`Sale ${sale.receiptNumber} saved to device storage (queued for sync).`);

      const refreshed = await getLocalProductsWithStock(posDb, activeShop.id);
      setProducts(refreshed.products);
    } catch (err) {
      setCheckoutError(err instanceof Error ? err.message : 'Failed to save sale locally');
    } finally {
      setSubmittingSale(false);
    }
  }

  const cartLinesNode =
    cart.length === 0 ? (
      <EmptyState
        mode="empty"
        title="Cart is empty"
        description="Scan a barcode or tap any product tile to begin a sale."
      />
    ) : (
      cart.map((entry) => (
        <div key={entry.key}>
          <CartLine
            name={
              entry.variantLabel
                ? `${entry.product.name} (${entry.variantLabel})`
                : entry.product.name
            }
            unitPrice={entry.unitPriceMinor}
            quantity={entry.quantity}
            currency={currency}
            note={
              [
                entry.quantityMilli !== undefined
                  ? `Weight/Vol: ${formatQuantity(entry.quantityMilli, entry.product.unit)}`
                  : '',
                entry.lineDiscountMinor > 0
                  ? `Discount -${formatMoney(entry.lineDiscountMinor, currency)}`
                  : '',
                entry.note,
              ]
                .filter(Boolean)
                .join(' · ') || undefined
            }
            onQuantityChange={(next) =>
              setCart((prev) =>
                prev.map((c) => {
                  if (c.key !== entry.key) return c;
                  const updated = { ...c, quantity: next };
                  const maxDisc = getLineSubtotalMinor(updated);
                  return c.lineDiscountMinor > maxDisc
                    ? { ...updated, lineDiscountMinor: maxDisc }
                    : updated;
                }),
              )
            }
            onRemove={() => setCart((prev) => prev.filter((c) => c.key !== entry.key))}
          />
          <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 4 }}>
            <Button
              variant="ghost"
              onClick={() => {
                setEditingLine(entry);
                setLineDiscInput(formatMinorForInput(entry.lineDiscountMinor));
                setLineDiscError(null);
                setLineNoteInput(entry.note);
                setError(null);
              }}
              style={{ minHeight: '2.25rem', fontSize: 'var(--text-xs)' }}
            >
              Line Discount / Note
            </Button>
          </div>
        </div>
      ))
    );

  const cartTotalsFooter = (
    <>
      <Select
        label="Customer (Optional · Loyalty)"
        value={selectedCustomerId}
        onChange={(e) => setSelectedCustomerId(e.target.value)}
        options={[
          { value: '', label: 'Walk-in customer' },
          ...customers.map((c) => ({
            value: c.id,
            label: `${c.fullName}${c.phone ? ` · ${c.phone}` : ''} (${c.loyaltyPoints} pts)`,
          })),
        ]}
      />
      <div className="sell-cart-summary">
        <div className="sell-summary-line">
          <span>Subtotal</span>
          <span className="tabular-nums">{formatMoney(totals.netSubtotalMinor, currency)}</span>
        </div>
        {totals.lineDiscountTotalMinor > 0 && (
          <div className="sell-summary-line">
            <span>Line Discounts</span>
            <span className="tabular-nums">
              -{formatMoney(totals.lineDiscountTotalMinor, currency)}
            </span>
          </div>
        )}
        {effectiveSaleDiscountMinor > 0 && (
          <div className="sell-summary-line">
            <span>Whole-Sale Discount</span>
            <span className="tabular-nums">
              -{formatMoney(effectiveSaleDiscountMinor, currency)}
            </span>
          </div>
        )}
        <div className="sell-summary-line">
          <span>Tax ({activeShop?.taxMode ?? 'exclusive'})</span>
          <span className="tabular-nums">{formatMoney(totals.taxTotalMinor, currency)}</span>
        </div>
        <div className="sell-summary-line sell-summary-line--total">
          <span>Total</span>
          <span className="tabular-nums">{formatMoney(totals.grandTotalMinor, currency)}</span>
        </div>
      </div>

      <div className="app-actions-row">
        {canWholeSaleDiscount && cart.length > 0 && (
          <Button
            variant="secondary"
            leftIcon={<Tag size={16} />}
            onClick={() => {
              setSaleDiscInput(formatMinorForInput(effectiveSaleDiscountMinor));
              setSaleDiscError(null);
              setDiscountModalOpen(true);
              setError(null);
            }}
          >
            Discount
          </Button>
        )}
        {cart.length > 0 && (
          <Button variant="secondary" leftIcon={<PauseCircle size={16} />} onClick={handleHoldCart}>
            Hold
          </Button>
        )}
        {heldCarts.length > 0 && (
          <Button
            variant="secondary"
            leftIcon={<PlayCircle size={16} />}
            onClick={() => setHeldModalOpen(true)}
          >
            Resume ({heldCarts.length})
          </Button>
        )}
      </div>

      <Button
        variant="accent"
        size="lg"
        fullWidth
        disabled={cart.length === 0}
        leftIcon={<CreditCard size={20} />}
        onClick={() => {
          setCheckoutError(null);
          setCheckoutOpen(true);
        }}
      >
        Charge {formatMoney(totals.grandTotalMinor, currency)}
      </Button>
    </>
  );

  return (
    <div className="sell-layout">
      {/* Left: Search, Category Chips, Product Grid */}
      <div className="sell-catalog">
        {notice && (
          <Toast
            tone="success"
            title="Counter"
            description={notice}
            onDismiss={() => setNotice(null)}
          />
        )}
        {error && (
          <Toast
            tone="error"
            title="Counter error"
            description={error}
            onDismiss={() => setError(null)}
          />
        )}

        <SearchField
          value={search}
          onChange={setSearch}
          placeholder="Search products or scan barcode..."
          trailingAction={
            <Button
              variant="ghost"
              size="icon"
              aria-label="Scan barcode with camera"
              onClick={() => setScannerOpen(true)}
            >
              <Barcode size={20} aria-hidden="true" />
            </Button>
          }
        />

        <div className="sell-chips" role="tablist" aria-label="Filter by category">
          <button
            type="button"
            className={`sell-chip ${selectedCategoryId === '' ? 'sell-chip--active' : ''}`}
            onClick={() => setSelectedCategoryId('')}
          >
            All ({products.length})
          </button>
          {categories.map((cat) => (
            <button
              key={cat.id}
              type="button"
              className={`sell-chip ${selectedCategoryId === cat.id ? 'sell-chip--active' : ''}`}
              onClick={() => setSelectedCategoryId(cat.id)}
            >
              {cat.name}
            </button>
          ))}
        </div>

        {loading ? (
          <SkeletonLoader variant="tile" count={4} label="Loading products" />
        ) : filteredProducts.length === 0 ? (
          <EmptyState
            mode="empty"
            title="No products to sell"
            description={
              products.length === 0
                ? 'Go to Catalogue to add or seed 40 demo products first.'
                : 'No products match your search or category filter.'
            }
          />
        ) : (
          <div className="sell-grid">
            {filteredProducts.map((prod) => (
              <ProductTile
                key={prod.id}
                name={prod.name}
                category={prod.categoryName ?? 'General'}
                categoryTone={prod.categoryTone}
                sku={prod.sku}
                price={prod.priceMinor}
                currency={currency}
                stockCount={prod.currentStock}
                stockLevel={
                  prod.stockStatus === 'negative_stock' ? 'out_of_stock' : prod.stockStatus
                }
                onSelect={() => handleTileClick(prod)}
              />
            ))}
          </div>
        )}
      </div>

      {/* Right: Persistent Cart Panel (Tablet / Desktop) */}
      <aside className="sell-cart-panel" aria-label="Current cart">
        <div className="sell-cart-panel__head">
          <div>
            <h2 className="font-display" style={{ fontSize: 'var(--text-xl)' }}>
              Current Sale
            </h2>
            <p className="pos-cart-line__sub tabular-nums">{itemCount} items</p>
          </div>
          <ShoppingBag size={20} aria-hidden="true" />
        </div>
        <div className="sell-cart-panel__body">{cartLinesNode}</div>
        <div className="sell-cart-panel__foot">{cartTotalsFooter}</div>
      </aside>

      {/* Mobile Sticky Pay Bar (375px) */}
      <div className="sell-mobile-paybar">
        <button
          type="button"
          onClick={() => setCartSheetOpen(true)}
          style={{
            background: 'none',
            border: 0,
            textAlign: 'left',
            padding: 0,
            minHeight: '48px',
          }}
        >
          <div className="pos-data-row__cell-label tabular-nums">{itemCount} items · Tap cart</div>
          <div
            className="font-display tabular-nums"
            style={{ fontSize: 'var(--text-xl)', fontWeight: 800 }}
          >
            {formatMoney(totals.grandTotalMinor, currency)}
          </div>
        </button>

        <Button
          variant="accent"
          disabled={cart.length === 0}
          onClick={() => {
            setCheckoutError(null);
            setCheckoutOpen(true);
          }}
        >
          Charge
        </Button>
      </div>

      {/* Mobile Cart Bottom Sheet */}
      <BottomSheet
        open={cartSheetOpen}
        onClose={() => setCartSheetOpen(false)}
        title={`Current Sale (${itemCount})`}
        footer={cartTotalsFooter}
      >
        <div className="pos-data-list">{cartLinesNode}</div>
      </BottomSheet>

      {/* Weighted / Volume Quantity Modal (kg / litre) */}
      <Modal
        open={Boolean(weightProduct)}
        onClose={() => setWeightProduct(null)}
        title={weightProduct ? `Enter ${weightProduct.unit} · ${weightProduct.name}` : 'Quantity'}
        footer={
          <>
            <Button variant="secondary" onClick={() => setWeightProduct(null)}>
              Cancel
            </Button>
            <Button
              variant="accent"
              onClick={() => {
                if (!weightProduct) return;
                try {
                  const milli = parseQuantityToMilli(weightInput);
                  addItemToCart(weightProduct, null, 0, milli);
                  setWeightProduct(null);
                } catch {
                  setError('Enter a valid positive weight/volume (up to 3 decimals).');
                }
              }}
            >
              Add to Cart
            </Button>
          </>
        }
      >
        {weightProduct && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-3)' }}>
            <div className="app-actions-row">
              {['0.25', '0.5', '1', '2'].map((preset) => (
                <Button key={preset} variant="secondary" onClick={() => setWeightInput(preset)}>
                  {preset} {weightProduct.unit}
                </Button>
              ))}
            </div>
            <Input
              label={`Quantity (${weightProduct.unit}, up to 3 decimals)`}
              inputMode="decimal"
              tabular
              value={weightInput}
              onChange={(e) => setWeightInput(e.target.value)}
            />
          </div>
        )}
      </Modal>

      {/* Variant Picker Modal */}
      <Modal
        open={Boolean(variantProduct)}
        onClose={() => setVariantProduct(null)}
        title={variantProduct ? `Choose Option · ${variantProduct.name}` : 'Choose Option'}
      >
        {variantProduct && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-2)' }}>
            {variantProduct.variants.map((v) => (
              <Button
                key={v.id}
                variant="secondary"
                fullWidth
                onClick={() => {
                  addItemToCart(variantProduct, v.label, v.priceDeltaMinor);
                  setVariantProduct(null);
                }}
              >
                {v.label} · {formatMoney(variantProduct.priceMinor + v.priceDeltaMinor, currency)}
              </Button>
            ))}
          </div>
        )}
      </Modal>

      {/* Line Discount & Note Modal */}
      <Modal
        open={Boolean(editingLine)}
        onClose={() => setEditingLine(null)}
        title="Line Discount & Note"
        footer={
          <>
            <Button variant="secondary" onClick={() => setEditingLine(null)}>
              Cancel
            </Button>
            <Button
              variant="accent"
              onClick={() => {
                if (!editingLine) return;
                try {
                  const maxDisc = getLineSubtotalMinor(editingLine);
                  const discMinor = lineDiscInput.trim()
                    ? parseMajorToMinor(lineDiscInput, currency)
                    : 0;
                  if (discMinor < 0) {
                    setLineDiscError('Line discount cannot be negative.');
                    return;
                  }
                  if (discMinor > maxDisc) {
                    setLineDiscError(
                      `Line discount cannot exceed this item's subtotal (${formatMoney(maxDisc, currency)}).`,
                    );
                    return;
                  }
                  setCart((prev) =>
                    prev.map((c) =>
                      c.key === editingLine.key
                        ? { ...c, lineDiscountMinor: discMinor, note: lineNoteInput }
                        : c,
                    ),
                  );
                  setLineDiscError(null);
                  setError(null);
                  setEditingLine(null);
                } catch {
                  setLineDiscError('Enter a valid non-negative discount amount.');
                }
              }}
            >
              Apply
            </Button>
          </>
        }
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-4)' }}>
          <Input
            label={`Line Discount (${currency})`}
            inputMode="decimal"
            tabular
            value={lineDiscInput}
            onChange={(e) => {
              setLineDiscInput(e.target.value);
              if (lineDiscError) setLineDiscError(null);
            }}
            error={lineDiscError ?? undefined}
            helperText={
              editingLine
                ? `Item subtotal: ${formatMoney(getLineSubtotalMinor(editingLine), currency)} (max allowed discount).`
                : undefined
            }
          />
          <Input
            label="Line Note (Optional)"
            value={lineNoteInput}
            onChange={(e) => setLineNoteInput(e.target.value)}
            placeholder="e.g. Ground for filter, gift wrapped"
          />
        </div>
      </Modal>

      {/* Whole-Sale Discount Modal (Manager/Owner only) */}
      <Modal
        open={discountModalOpen}
        onClose={() => setDiscountModalOpen(false)}
        title="Whole-Sale Discount"
        footer={
          <>
            <Button variant="secondary" onClick={() => setDiscountModalOpen(false)}>
              Cancel
            </Button>
            <Button
              variant="accent"
              onClick={() => {
                try {
                  const minor = saleDiscInput.trim()
                    ? parseMajorToMinor(saleDiscInput, currency)
                    : 0;
                  if (minor < 0) {
                    setSaleDiscError('Whole-sale discount cannot be negative.');
                    return;
                  }
                  if (minor > maxSaleDiscountMinor) {
                    setSaleDiscError(
                      `Whole-sale discount cannot exceed remaining subtotal (${formatMoney(maxSaleDiscountMinor, currency)}).`,
                    );
                    return;
                  }
                  setSaleDiscountMinor(minor);
                  setSaleDiscError(null);
                  setError(null);
                  setDiscountModalOpen(false);
                } catch {
                  setSaleDiscError('Enter a valid non-negative discount amount.');
                }
              }}
            >
              Apply Discount
            </Button>
          </>
        }
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-4)' }}>
          <Input
            label={`Whole-Sale Discount (${currency})`}
            inputMode="decimal"
            tabular
            value={saleDiscInput}
            onChange={(e) => {
              setSaleDiscInput(e.target.value);
              if (saleDiscError) setSaleDiscError(null);
            }}
            error={saleDiscError ?? undefined}
            helperText={`Max allowed discount: ${formatMoney(maxSaleDiscountMinor, currency)}.`}
          />
          <Input
            label="Sale Note (Optional)"
            value={saleNotes}
            onChange={(e) => setSaleNotes(e.target.value)}
          />
        </div>
      </Modal>

      {/* Resume Held Carts Modal */}
      <Modal open={heldModalOpen} onClose={() => setHeldModalOpen(false)} title="Held Carts">
        <div className="pos-data-list">
          {heldCarts.map((h) => (
            <div
              key={h.id}
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                padding: 'var(--space-3)',
                borderRadius: 'var(--radius-md)',
                border: '1.5px solid var(--color-border)',
                backgroundColor: 'var(--color-surface)',
              }}
            >
              <div>
                <strong>{h.label}</strong>
                <div className="pos-cart-line__sub">Held at {h.savedAt}</div>
              </div>
              <Button variant="brand" onClick={() => handleResumeCart(h)}>
                Resume
              </Button>
            </div>
          ))}
        </div>
      </Modal>

      <BarcodeScannerModal
        open={scannerOpen}
        onClose={() => setScannerOpen(false)}
        onDetected={handleBarcodeScan}
      />

      <CheckoutModal
        open={checkoutOpen}
        onClose={() => setCheckoutOpen(false)}
        grandTotalMinor={totals.grandTotalMinor}
        currency={currency}
        submitting={submittingSale}
        error={checkoutError}
        onComplete={handleCompleteSale}
      />

      <ReceiptModal
        open={Boolean(completedSale)}
        onClose={() => setCompletedSale(null)}
        sale={completedSale}
        shop={activeShop}
        accessToken={accessToken}
      />
    </div>
  );
}
