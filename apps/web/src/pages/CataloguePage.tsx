import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  Barcode,
  Download,
  FolderPlus,
  LayoutGrid,
  List,
  Plus,
  Printer,
  Sparkles,
  Upload,
} from 'lucide-react';
import {
  CATEGORY_TONES,
  PRODUCT_UNITS,
  formatMoney,
  generateInternalBarcode,
  hasPermission,
  parseMajorToMinor,
  type CategoryDto,
  type CategoryToneDto,
  type CsvParseResult,
  type ProductDto,
  type ProductUnit,
  type ProductVariantDto,
} from '@pos/shared';
import {
  Button,
  DataRow,
  EmptyState,
  Input,
  Modal,
  ProductTile,
  SearchField,
  Select,
  SkeletonLoader,
  StatusBadge,
  Toast,
} from '../components/ui';
import { BarcodeScannerModal } from '../components/BarcodeScannerModal';
import { BarcodeLabelModal } from '../components/BarcodeLabelModal';
import { useAuth } from '../context/AuthContext';
import { api } from '../lib/api';
import { posDb } from '../db/posDb';
import { getLocalProductsWithStock } from '../db/localSales';
import { queueOfflineProductCreate, queueOfflineProductUpdate } from '../db/localAdminQueue';
import { useKeyboardWedgeScanner } from '../lib/useBarcodeScanner';

export function CataloguePage() {
  const { activeShop, accessToken, user, connectionStatus } = useAuth();
  const canWrite = user ? hasPermission(user.role, 'products:write') : false;
  const currency = activeShop?.currency ?? 'USD';

  const [categories, setCategories] = useState<CategoryDto[]>([]);
  const [products, setProducts] = useState<ProductDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Filters
  const [search, setSearch] = useState('');
  const [selectedCategoryId, setSelectedCategoryId] = useState('');
  const [stockFilter, setStockFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState<'active' | 'inactive' | 'all'>('active');
  const [viewMode, setViewMode] = useState<'list' | 'tiles'>('list');
  const [scannerOpen, setScannerOpen] = useState(false);
  const [labelProduct, setLabelProduct] = useState<ProductDto | null>(null);

  // Product modal
  const [productModalOpen, setProductModalOpen] = useState(false);
  const [editingProduct, setEditingProduct] = useState<ProductDto | null>(null);
  const [pName, setPName] = useState('');
  const [pSku, setPSku] = useState('');
  const [pBarcode, setPBarcode] = useState('');
  const [pCategoryId, setPCategoryId] = useState('');
  const [pPrice, setPPrice] = useState('0.00');
  const [pCost, setPCost] = useState('0.00');
  const [pTax, setPTax] = useState('');
  const [pUnit, setPUnit] = useState<ProductUnit>('each');
  const [pLowStock, setPLowStock] = useState('');
  const [pStatus, setPStatus] = useState<'active' | 'inactive'>('active');
  const [pVariantsText, setPVariantsText] = useState('');
  const [savingProduct, setSavingProduct] = useState(false);

  // Category modal
  const [catModalOpen, setCatModalOpen] = useState(false);
  const [catName, setCatName] = useState('');
  const [catTone, setCatTone] = useState<CategoryToneDto>('clay');
  const [savingCat, setSavingCat] = useState(false);

  // CSV modal
  const [csvModalOpen, setCsvModalOpen] = useState(false);
  const [csvText, setCsvText] = useState('');
  const [csvPreview, setCsvPreview] = useState<CsvParseResult | null>(null);
  const [csvBusy, setCsvBusy] = useState(false);

  const loadData = useCallback(async () => {
    if (!activeShop) return;
    setLoading(true);
    setError(null);
    const loadFromLocal = async () => {
      const local = await getLocalProductsWithStock(posDb, activeShop.id);
      setCategories(local.categories);
      const q = search.trim().toLowerCase();
      const filtered = local.products.filter((p) => {
        if (statusFilter === 'active' && p.status !== 'active') return false;
        if (statusFilter === 'inactive' && p.status !== 'inactive') return false;
        if (selectedCategoryId && p.categoryId !== selectedCategoryId) return false;
        if (stockFilter === 'out' && p.currentStock > 0) return false;
        if (stockFilter === 'low' && (p.currentStock <= 0 || p.currentStock > (p.lowStockThreshold ?? activeShop.lowStockDefaultThreshold))) return false;
        if (q && !p.name.toLowerCase().includes(q) && !p.sku.toLowerCase().includes(q) && !(p.barcode ?? '').toLowerCase().includes(q)) return false;
        return true;
      });
      setProducts(filtered);
    };

    if (connectionStatus === 'offline' || !accessToken) {
      await loadFromLocal();
      setLoading(false);
      return;
    }
    try {
      const [catRes, prodRes] = await Promise.all([
        api.listCategories(accessToken, activeShop.id),
        api.listProducts(accessToken, activeShop.id, {
          search: search.trim() || undefined,
          categoryId: selectedCategoryId || undefined,
          stockStatus: stockFilter || undefined,
          includeInactive: statusFilter !== 'active',
        }),
      ]);
      setCategories(catRes.categories);
      setProducts(
        statusFilter === 'inactive'
          ? prodRes.products.filter((p) => p.status === 'inactive')
          : prodRes.products,
      );
    } catch {
      await loadFromLocal();
    } finally {
      setLoading(false);
    }
  }, [activeShop, accessToken, connectionStatus, search, selectedCategoryId, stockFilter, statusFilter]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  useKeyboardWedgeScanner(
    useCallback((code: string) => {
      setSearch(code);
      setNotice(`Scanned barcode: ${code}`);
    }, []),
    !productModalOpen && !catModalOpen && !csvModalOpen,
  );

  function openCreateProduct() {
    setEditingProduct(null);
    setPName('');
    setPSku('');
    setPBarcode('');
    setPCategoryId(categories[0]?.id ?? '');
    setPPrice('0.00');
    setPCost('0.00');
    setPTax('');
    setPUnit('each');
    setPLowStock('');
    setPStatus('active');
    setPVariantsText('');
    setProductModalOpen(true);
  }

  function openEditProduct(prod: ProductDto) {
    setEditingProduct(prod);
    setPName(prod.name);
    setPSku(prod.sku);
    setPBarcode(prod.barcode ?? '');
    setPCategoryId(prod.categoryId ?? '');
    setPPrice((prod.priceMinor / 100).toFixed(2));
    setPCost((prod.costPriceMinor / 100).toFixed(2));
    setPTax(prod.taxRateBps !== null ? String(prod.taxRateBps / 100) : '');
    setPUnit(prod.unit);
    setPLowStock(prod.lowStockThreshold !== null ? String(prod.lowStockThreshold) : '');
    setPStatus(prod.status);
    setPVariantsText(prod.variants.map((v) => v.label).join(', '));
    setProductModalOpen(true);
  }

  async function handleSaveProduct(e: FormEvent) {
    e.preventDefault();
    if (!activeShop || !accessToken) return;
    setSavingProduct(true);
    setError(null);
    try {
      const priceMinor = parseMajorToMinor(pPrice, currency);
      const costPriceMinor = parseMajorToMinor(pCost || '0', currency);
      const taxRateBps = pTax.trim() ? Math.round(Number(pTax) * 100) : null;
      const lowStockThreshold = pLowStock.trim() ? Number(pLowStock) : null;
      const variants: ProductVariantDto[] = pVariantsText
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
        .map((label) => ({
          id: crypto.randomUUID(),
          label,
          priceDeltaMinor: 0,
        }));

      const payload = {
        name: pName,
        sku: pSku,
        barcode: pBarcode.trim() || null,
        categoryId: pCategoryId || null,
        priceMinor,
        costPriceMinor,
        taxRateBps,
        unit: pUnit,
        lowStockThreshold,
        variants,
        status: pStatus,
      };

      if (connectionStatus === 'offline' || !accessToken) {
        if (editingProduct) {
          const updatedLocal: ProductDto = {
            ...editingProduct,
            name: pName,
            sku: pSku,
            barcode: pBarcode.trim() || null,
            categoryId: pCategoryId || null,
            priceMinor,
            costPriceMinor,
            taxRateBps,
            unit: pUnit,
            lowStockThreshold,
            variants,
            status: pStatus,
          };
          await queueOfflineProductUpdate(posDb, activeShop.id, editingProduct.id, payload, updatedLocal);
          setNotice(`Saved edits to "${pName}" locally — queued to auto-sync when online.`);
        } else {
          const matchedCat = categories.find((c) => c.id === pCategoryId) ?? null;
          const localProduct: ProductDto = {
            id: crypto.randomUUID(),
            shopId: activeShop.id,
            categoryId: pCategoryId || null,
            categoryName: matchedCat?.name ?? null,
            categoryTone: matchedCat?.colorTone ?? 'stone',
            name: pName,
            sku: pSku,
            barcode: pBarcode.trim() || null,
            priceMinor,
            costPriceMinor,
            taxRateBps,
            unit: pUnit,
            lowStockThreshold,
            effectiveLowStockThreshold: lowStockThreshold ?? activeShop.lowStockDefaultThreshold,
            variants,
            currentStock: 0,
            stockStatus: 'out_of_stock',
            flaggedNegativeStock: false,
            status: pStatus,
          };
          await queueOfflineProductCreate(posDb, activeShop.id, payload, localProduct);
          setNotice(`Added "${pName}" locally — queued to auto-sync when online.`);
        }
      } else if (editingProduct) {
        await api.updateProduct(accessToken, activeShop.id, editingProduct.id, payload);
        setNotice(`Updated "${pName}".`);
      } else {
        await api.createProduct(accessToken, activeShop.id, payload);
        setNotice(`Added "${pName}".`);
      }
      setProductModalOpen(false);
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save product');
    } finally {
      setSavingProduct(false);
    }
  }

  async function handleCreateCategory(e: FormEvent) {
    e.preventDefault();
    if (!activeShop || !accessToken) return;
    setSavingCat(true);
    try {
      await api.createCategory(accessToken, activeShop.id, { name: catName, colorTone: catTone });
      setCatName('');
      setCatModalOpen(false);
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create category');
    } finally {
      setSavingCat(false);
    }
  }

  async function handleSeed() {
    if (!activeShop || !accessToken) return;
    setLoading(true);
    try {
      const res = await api.seedCatalogue(accessToken, activeShop.id);
      setNotice(
        `Seeded ${res.productsCreated} products across ${res.categoriesCreated} categories (${res.movementsCreated} initial purchase movements).`,
      );
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Seed failed');
    } finally {
      setLoading(false);
    }
  }

  async function handlePreviewCsv() {
    if (!activeShop || !accessToken || !csvText.trim()) return;
    setCsvBusy(true);
    setError(null);
    try {
      const preview = await api.previewCsvImport(accessToken, activeShop.id, csvText);
      setCsvPreview(preview);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Preview failed');
    } finally {
      setCsvBusy(false);
    }
  }

  async function handleConfirmCsvImport() {
    if (!activeShop || !accessToken || !csvText.trim()) return;
    setCsvBusy(true);
    setError(null);
    try {
      const res = await api.confirmCsvImport(accessToken, activeShop.id, csvText);
      setCsvModalOpen(false);
      setCsvText('');
      setCsvPreview(null);
      setNotice(`Imported ${res.importedCount} products (${res.movementsCount} stock movements).`);
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'CSV import failed');
    } finally {
      setCsvBusy(false);
    }
  }

  async function handleExportCsv() {
    if (!activeShop || !accessToken) return;
    try {
      const res = await fetch(api.exportProductsCsvUrl(activeShop.id), {
        headers: { authorization: `Bearer ${accessToken}` },
      });
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${activeShop.name.toLowerCase().replace(/\s+/g, '-')}-products.csv`;
      a.click();
      URL.revokeObjectURL(url);
    } catch {
      setError('Failed to export CSV');
    }
  }

  return (
    <>
      <div className="app-page-head">
        <div>
          <h1 className="app-page-title">Catalogue</h1>
          <p className="app-page-sub">
            Products, category tile colours, variants, and ledger-derived stock levels.
          </p>
        </div>

        <div className="app-actions-row">
          <Button
            variant="secondary"
            size="icon"
            aria-label={viewMode === 'list' ? 'Switch to tile view' : 'Switch to list view'}
            onClick={() => setViewMode((m) => (m === 'list' ? 'tiles' : 'list'))}
          >
            {viewMode === 'list' ? <LayoutGrid size={18} /> : <List size={18} />}
          </Button>
          <Button variant="secondary" leftIcon={<Download size={16} />} onClick={handleExportCsv}>
            Export CSV
          </Button>
          {canWrite && (
            <>
              <Button
                variant="secondary"
                leftIcon={<Upload size={16} />}
                onClick={() => setCsvModalOpen(true)}
              >
                Import CSV
              </Button>
              <Button
                variant="secondary"
                leftIcon={<FolderPlus size={16} />}
                onClick={() => setCatModalOpen(true)}
              >
                Category
              </Button>
              <Button variant="accent" leftIcon={<Plus size={18} />} onClick={openCreateProduct}>
                Add Product
              </Button>
            </>
          )}
        </div>
      </div>

      {notice && (
        <Toast
          tone="success"
          title="Catalogue"
          description={notice}
          onDismiss={() => setNotice(null)}
        />
      )}
      {error && (
        <Toast
          tone="error"
          title="Catalogue error"
          description={error}
          onDismiss={() => setError(null)}
        />
      )}

      <div className="app-card">
        <SearchField
          value={search}
          onChange={setSearch}
          placeholder="Search name, SKU, or scan barcode (USB/Bluetooth ready)..."
          trailingAction={
            <Button
              variant="ghost"
              size="icon"
              aria-label="Open camera barcode scanner"
              onClick={() => setScannerOpen(true)}
            >
              <Barcode size={20} aria-hidden="true" />
            </Button>
          }
        />

        <div className="app-form-grid">
          <Select
            label="Category"
            value={selectedCategoryId}
            onChange={(e) => setSelectedCategoryId(e.target.value)}
            options={[
              { value: '', label: 'All Categories' },
              ...categories.map((c) => ({ value: c.id, label: `${c.name} (${c.colorTone})` })),
            ]}
          />
          <Select
            label="Stock Filter"
            value={stockFilter}
            onChange={(e) => setStockFilter(e.target.value)}
            options={[
              { value: '', label: 'All Stock Levels' },
              { value: 'low_stock', label: 'Low Stock' },
              { value: 'out_of_stock', label: 'Out of Stock' },
              { value: 'negative_stock', label: 'Negative Stock (Review)' },
            ]}
          />
          <Select
            label="Status"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as 'active' | 'inactive' | 'all')}
            options={[
              { value: 'active', label: 'Active Only' },
              { value: 'inactive', label: 'Inactive Only (Hidden)' },
              { value: 'all', label: 'All Statuses' },
            ]}
          />
        </div>
      </div>

      {loading ? (
        <SkeletonLoader variant="row" count={4} label="Loading products" />
      ) : products.length === 0 ? (
        <EmptyState
          mode="empty"
          title={statusFilter === 'inactive' ? 'No inactive products' : 'No products found'}
          description={
            statusFilter === 'inactive'
              ? 'There are currently no hidden/deactivated products in this shop.'
              : search || selectedCategoryId || stockFilter
                ? 'No items match your current filter.'
                : 'Add your first product, import a CSV, or seed 40 realistic retail products.'
          }
          action={
            canWrite &&
            statusFilter === 'active' &&
            !search &&
            !selectedCategoryId &&
            !stockFilter ? (
              <div className="app-actions-row">
                <Button variant="accent" leftIcon={<Sparkles size={16} />} onClick={handleSeed}>
                  Seed 40 Demo Products
                </Button>
                <Button variant="secondary" onClick={openCreateProduct}>
                  Add Manually
                </Button>
              </div>
            ) : undefined
          }
        />
      ) : viewMode === 'tiles' ? (
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fill, minmax(11.5rem, 1fr))',
            gap: 'var(--space-3)',
          }}
        >
          {products.map((prod) => (
            <ProductTile
              key={prod.id}
              name={prod.name}
              category={prod.categoryName ?? 'General'}
              categoryTone={prod.categoryTone}
              sku={prod.sku}
              price={prod.priceMinor}
              currency={currency}
              stockCount={prod.currentStock}
              stockLevel={prod.stockStatus === 'negative_stock' ? 'out_of_stock' : prod.stockStatus}
              inactive={prod.status === 'inactive'}
              onSelect={canWrite ? () => openEditProduct(prod) : undefined}
            />
          ))}
        </div>
      ) : (
        <div className="pos-data-list">
          {products.map((prod) => (
            <DataRow
              key={prod.id}
              title={prod.name}
              subtitle={`${prod.sku}${prod.barcode ? ` · ${prod.barcode}` : ''} · ${prod.categoryName ?? 'Uncategorised'}${prod.variants.length > 0 ? ` · ${prod.variants.length} variants` : ''}`}
              cells={[
                { label: 'Price', value: formatMoney(prod.priceMinor, currency), tabular: true },
                {
                  label: 'Stock (Ledger)',
                  value: `${prod.currentStock} ${prod.unit}`,
                  tabular: true,
                },
                {
                  label: 'Status',
                  value: prod.flaggedNegativeStock ? (
                    <StatusBadge tone="danger" label="NEGATIVE STOCK" />
                  ) : prod.stockStatus === 'out_of_stock' ? (
                    <StatusBadge tone="danger" label="OUT OF STOCK" />
                  ) : prod.stockStatus === 'low_stock' ? (
                    <StatusBadge tone="warning" label="LOW STOCK" />
                  ) : (
                    <StatusBadge tone="success" label="IN STOCK" />
                  ),
                },
              ]}
              trailing={
                <div className="app-actions-row">
                  <Button
                    variant="secondary"
                    leftIcon={<Printer size={15} />}
                    onClick={() => setLabelProduct(prod)}
                  >
                    Label
                  </Button>
                  {canWrite && (
                    <Button variant="secondary" onClick={() => openEditProduct(prod)}>
                      Edit
                    </Button>
                  )}
                </div>
              }
            />
          ))}
        </div>
      )}

      <BarcodeScannerModal
        open={scannerOpen}
        onClose={() => setScannerOpen(false)}
        onDetected={(code) => {
          setSearch(code);
          setNotice(`Scanned barcode: ${code}`);
        }}
      />

      <BarcodeLabelModal
        open={Boolean(labelProduct)}
        onClose={() => setLabelProduct(null)}
        product={labelProduct}
        currency={currency}
        shopName={activeShop?.brandName ?? 'CounterCraft'}
      />

      {/* Add/Edit Product Modal */}
      <Modal
        open={productModalOpen}
        onClose={() => setProductModalOpen(false)}
        title={editingProduct ? 'Edit Product' : 'Add Product'}
        footer={
          <>
            <Button variant="secondary" onClick={() => setProductModalOpen(false)}>
              Cancel
            </Button>
            <Button variant="accent" loading={savingProduct} form="product-form" type="submit">
              {editingProduct ? 'Save Changes' : 'Create Product'}
            </Button>
          </>
        }
      >
        <form
          id="product-form"
          onSubmit={handleSaveProduct}
          style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-3)' }}
        >
          <Input
            label="Product Name"
            value={pName}
            onChange={(e) => setPName(e.target.value)}
            required
          />
          <div className="app-form-grid">
            <Input label="SKU" value={pSku} onChange={(e) => setPSku(e.target.value)} required />
            <div style={{ display: 'flex', gap: 'var(--space-2)', alignItems: 'flex-end' }}>
              <div style={{ flex: 1 }}>
                <Input
                  label="Barcode (Optional)"
                  value={pBarcode}
                  onChange={(e) => setPBarcode(e.target.value)}
                  tabular
                />
              </div>
              <Button
                variant="secondary"
                onClick={() => setPBarcode(generateInternalBarcode())}
                style={{ flexShrink: 0 }}
              >
                Generate
              </Button>
            </div>
            <Input
              label={`Sell Price (${currency})`}
              inputMode="decimal"
              tabular
              value={pPrice}
              onChange={(e) => setPPrice(e.target.value)}
              required
            />
            <Input
              label={`Cost Price (${currency})`}
              inputMode="decimal"
              tabular
              value={pCost}
              onChange={(e) => setPCost(e.target.value)}
            />
            <Select
              label="Category"
              value={pCategoryId}
              onChange={(e) => setPCategoryId(e.target.value)}
              options={[
                { value: '', label: 'Uncategorised' },
                ...categories.map((c) => ({ value: c.id, label: c.name })),
              ]}
            />
            <Select
              label="Unit"
              value={pUnit}
              onChange={(e) => setPUnit(e.target.value as ProductUnit)}
              options={PRODUCT_UNITS.map((u) => ({ value: u, label: u }))}
            />
            <Input
              label="Tax Rate Override (%)"
              inputMode="decimal"
              tabular
              value={pTax}
              onChange={(e) => setPTax(e.target.value)}
              placeholder="Shop default"
            />
            <Input
              label="Low-Stock Threshold"
              inputMode="numeric"
              tabular
              value={pLowStock}
              onChange={(e) => setPLowStock(e.target.value)}
              placeholder={String(activeShop?.lowStockDefaultThreshold ?? 5)}
            />
          </div>
          <Input
            label="Variants (comma-separated, e.g. Small, Large)"
            value={pVariantsText}
            onChange={(e) => setPVariantsText(e.target.value)}
          />
          <Select
            label="Status"
            value={pStatus}
            onChange={(e) => setPStatus(e.target.value as 'active' | 'inactive')}
            options={[
              { value: 'active', label: 'Active' },
              { value: 'inactive', label: 'Inactive (hidden from counter)' },
            ]}
          />
        </form>
      </Modal>

      {/* Add Category Modal */}
      <Modal
        open={catModalOpen}
        onClose={() => setCatModalOpen(false)}
        title="Add Category"
        footer={
          <>
            <Button variant="secondary" onClick={() => setCatModalOpen(false)}>
              Cancel
            </Button>
            <Button variant="accent" loading={savingCat} form="category-form" type="submit">
              Create Category
            </Button>
          </>
        }
      >
        <form
          id="category-form"
          onSubmit={handleCreateCategory}
          style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-4)' }}
        >
          <Input
            label="Category Name"
            value={catName}
            onChange={(e) => setCatName(e.target.value)}
            required
          />
          <Select
            label="Product Tile Colour"
            value={catTone}
            onChange={(e) => setCatTone(e.target.value as CategoryToneDto)}
            options={CATEGORY_TONES.map((t) => ({ value: t, label: t.toUpperCase() }))}
          />
        </form>
      </Modal>

      {/* CSV Import with Preview Modal */}
      <Modal
        open={csvModalOpen}
        onClose={() => {
          setCsvModalOpen(false);
          setCsvPreview(null);
        }}
        title="Import Products from CSV"
        footer={
          <>
            <Button variant="secondary" onClick={() => setCsvModalOpen(false)}>
              Close
            </Button>
            <Button variant="brand" loading={csvBusy} onClick={handlePreviewCsv}>
              Validate &amp; Preview
            </Button>
            {csvPreview && csvPreview.errors.length === 0 && csvPreview.validRows.length > 0 && (
              <Button variant="accent" loading={csvBusy} onClick={handleConfirmCsvImport}>
                Import {csvPreview.validRows.length} Products
              </Button>
            )}
          </>
        }
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-4)' }}>
          <input
            type="file"
            accept=".csv,text/csv"
            aria-label="Upload CSV file"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (!file) return;
              void file.text().then((txt) => {
                setCsvText(txt);
                setCsvPreview(null);
              });
            }}
          />
          <textarea
            rows={6}
            value={csvText}
            onChange={(e) => {
              setCsvText(e.target.value);
              setCsvPreview(null);
            }}
            placeholder="name,sku,barcode,category,category_color,price,cost_price,tax_rate_percent,unit,low_stock_threshold,status,initial_stock"
            style={{
              width: '100%',
              padding: 'var(--space-3)',
              borderRadius: 'var(--radius-md)',
              border: '2px solid var(--color-border-strong)',
              fontFamily: 'monospace',
              fontSize: 'var(--text-xs)',
            }}
          />

          {csvPreview && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-2)' }}>
              {csvPreview.errors.length > 0 ? (
                <Toast
                  tone="error"
                  title={`${csvPreview.errors.length} row error(s) — fix before importing`}
                  description={csvPreview.errors
                    .slice(0, 5)
                    .map((e) => `Row ${e.rowNumber} (${e.field}): ${e.message}`)
                    .join(' | ')}
                />
              ) : (
                <Toast
                  tone="success"
                  title={`Ready to import ${csvPreview.validRows.length} valid product(s)`}
                  description="All rows passed validation with no SKU or barcode conflicts."
                />
              )}
            </div>
          )}
        </div>
      </Modal>
    </>
  );
}
