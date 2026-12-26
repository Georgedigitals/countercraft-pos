import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { PackageCheck, Plus, Truck } from 'lucide-react';
import {
  formatMoney,
  formatQuantity,
  parseMajorToMinor,
  parseQuantityToMilli,
  type ProductDto,
  type PurchaseOrderDto,
  type SupplierDto,
} from '@pos/shared';
import {
  Button,
  DataRow,
  EmptyState,
  Input,
  Modal,
  Select,
  SkeletonLoader,
  StatusBadge,
  Toast,
} from '../components/ui';
import { useAuth } from '../context/AuthContext';
import { api } from '../lib/api';

export function PurchasingPage() {
  const { activeShop, accessToken, connectionStatus } = useAuth();
  const currency = activeShop?.currency ?? 'USD';

  const [section, setSection] = useState<'pos' | 'suppliers'>('pos');
  const [suppliers, setSuppliers] = useState<SupplierDto[]>([]);
  const [orders, setOrders] = useState<PurchaseOrderDto[]>([]);
  const [products, setProducts] = useState<ProductDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Create Supplier Modal
  const [supModalOpen, setSupModalOpen] = useState(false);
  const [supName, setSupName] = useState('');
  const [supContact, setSupContact] = useState('');
  const [supPhone, setSupPhone] = useState('');
  const [supEmail, setSupEmail] = useState('');

  // Create PO Modal
  const [poModalOpen, setPoModalOpen] = useState(false);
  const [poSupplierId, setPoSupplierId] = useState('');
  const [poProductId, setPoProductId] = useState('');
  const [poQtyInput, setPoQtyInput] = useState('10');
  const [poCostInput, setPoCostInput] = useState('2.00');
  const [poNotes, setPoNotes] = useState('');

  // Receive PO Modal
  const [receivingPo, setReceivingPo] = useState<PurchaseOrderDto | null>(null);
  const [receiveQtys, setReceiveQtys] = useState<Record<string, string>>({});
  const [receiveBatch, setReceiveBatch] = useState('');
  const [receiveExpiry, setReceiveExpiry] = useState('');
  const [receiveNote, setReceiveNote] = useState('');

  const load = useCallback(async () => {
    if (!activeShop) return;
    const cacheKey = `pos.purchasingCache.v1:${activeShop.id}`;
    const loadCache = () => {
      try {
        const raw = localStorage.getItem(cacheKey);
        if (!raw) return;
        const parsed = JSON.parse(raw) as {
          suppliers?: typeof suppliers;
          purchaseOrders?: typeof orders;
          products?: typeof products;
        };
        if (parsed.suppliers) setSuppliers(parsed.suppliers);
        if (parsed.purchaseOrders) setOrders(parsed.purchaseOrders);
        if (parsed.products) setProducts(parsed.products);
      } catch {
        // Ignore corrupt cache
      }
    };

    if (connectionStatus === 'offline' || !accessToken) {
      loadCache();
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const [supRes, poRes, prodRes] = await Promise.all([
        api.listSuppliers(accessToken, activeShop.id),
        api.listPurchaseOrders(accessToken, activeShop.id),
        api.listProducts(accessToken, activeShop.id, { includeInactive: false }),
      ]);
      setSuppliers(supRes.suppliers);
      setOrders(poRes.purchaseOrders);
      setProducts(prodRes.products);
      try {
        localStorage.setItem(
          cacheKey,
          JSON.stringify({
            suppliers: supRes.suppliers,
            purchaseOrders: poRes.purchaseOrders,
            products: prodRes.products,
          }),
        );
      } catch {
        // Ignore storage quota errors
      }
      if (supRes.suppliers.length > 0 && !poSupplierId) {
        setPoSupplierId(supRes.suppliers[0]!.id);
      }
      if (prodRes.products.length > 0 && !poProductId) {
        setPoProductId(prodRes.products[0]!.id);
      }
    } catch {
      loadCache();
    } finally {
      setLoading(false);
    }
  }, [activeShop, accessToken, connectionStatus, poSupplierId, poProductId]);

  useEffect(() => {
    void load();
  }, [load]);

  async function handleCreateSupplier(e: FormEvent) {
    e.preventDefault();
    if (!activeShop || !accessToken) return;
    setBusy(true);
    setError(null);
    try {
      await api.createSupplier(accessToken, activeShop.id, {
        name: supName,
        contactName: supContact,
        phone: supPhone,
        email: supEmail,
      });
      setSupName('');
      setSupContact('');
      setSupPhone('');
      setSupEmail('');
      setSupModalOpen(false);
      setNotice('Supplier added.');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not add supplier');
    } finally {
      setBusy(false);
    }
  }

  async function handleCreatePo(e: FormEvent) {
    e.preventDefault();
    if (!activeShop || !accessToken || !poSupplierId || !poProductId) return;
    setBusy(true);
    setError(null);
    try {
      const orderedQtyMilli = parseQuantityToMilli(poQtyInput);
      const unitCostMinor = parseMajorToMinor(poCostInput || '0', currency);
      await api.createPurchaseOrder(accessToken, activeShop.id, {
        supplierId: poSupplierId,
        notes: poNotes,
        items: [{ productId: poProductId, orderedQtyMilli, unitCostMinor }],
      });
      setPoNotes('');
      setPoModalOpen(false);
      setNotice('Purchase order created.');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create purchase order');
    } finally {
      setBusy(false);
    }
  }

  function openReceiveModal(po: PurchaseOrderDto) {
    const defaults: Record<string, string> = {};
    for (const item of po.items) {
      const remainingMilli = Math.max(0, item.orderedQtyMilli - item.receivedQtyMilli);
      defaults[item.id] =
        remainingMilli % 1000 === 0
          ? String(remainingMilli / 1000)
          : (remainingMilli / 1000).toFixed(3);
    }
    setReceiveQtys(defaults);
    setReceiveBatch('');
    setReceiveExpiry('');
    setReceiveNote('');
    setReceivingPo(po);
  }

  async function handleReceivePo(e: FormEvent) {
    e.preventDefault();
    if (!activeShop || !accessToken || !receivingPo) return;
    setBusy(true);
    setError(null);
    try {
      const items = receivingPo.items
        .map((line) => {
          const raw = (receiveQtys[line.id] ?? '').trim();
          if (!raw || raw === '0') return null;
          return {
            poItemId: line.id,
            receiveQtyMilli: parseQuantityToMilli(raw),
            batchCode: receiveBatch.trim() || undefined,
            expiresAt: receiveExpiry ? new Date(`${receiveExpiry}T23:59:59Z`).toISOString() : null,
          };
        })
        .filter((x): x is NonNullable<typeof x> => x !== null);

      if (items.length === 0) {
        setError('Enter at least one received quantity greater than 0.');
        setBusy(false);
        return;
      }

      await api.receivePurchaseOrder(accessToken, activeShop.id, receivingPo.id, {
        items,
        note: receiveNote || undefined,
      });
      setReceivingPo(null);
      setNotice('Stock received into append-only ledger.');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not receive purchase order');
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <div className="app-page-head">
        <div>
          <h1 className="app-page-title">Suppliers &amp; Purchase Orders</h1>
          <p className="app-page-sub">
            Manage suppliers, issue purchase orders, and receive partial or full deliveries directly
            into the stock ledger with optional batch &amp; expiry dates.
          </p>
        </div>
        <div className="app-actions-row">
          <Button
            variant={section === 'pos' ? 'brand' : 'secondary'}
            leftIcon={<Truck size={16} />}
            onClick={() => setSection('pos')}
          >
            Purchase Orders ({orders.length})
          </Button>
          <Button
            variant={section === 'suppliers' ? 'brand' : 'secondary'}
            onClick={() => setSection('suppliers')}
          >
            Suppliers ({suppliers.length})
          </Button>
          {section === 'pos' ? (
            <Button
              variant="accent"
              leftIcon={<Plus size={16} />}
              disabled={suppliers.length === 0 || products.length === 0}
              onClick={() => setPoModalOpen(true)}
            >
              New PO
            </Button>
          ) : (
            <Button
              variant="accent"
              leftIcon={<Plus size={16} />}
              onClick={() => setSupModalOpen(true)}
            >
              Add Supplier
            </Button>
          )}
        </div>
      </div>

      {notice && (
        <Toast
          tone="success"
          title="Purchasing"
          description={notice}
          onDismiss={() => setNotice(null)}
        />
      )}
      {error && (
        <Toast
          tone="error"
          title="Purchasing error"
          description={error}
          onDismiss={() => setError(null)}
        />
      )}

      {loading ? (
        <SkeletonLoader variant="row" count={3} label="Loading purchasing" />
      ) : section === 'pos' ? (
        orders.length === 0 ? (
          <EmptyState
            mode="empty"
            title="No purchase orders yet"
            description="Add a supplier first, then create a purchase order to receive stock."
          />
        ) : (
          <div className="pos-data-list">
            {orders.map((po) => (
              <DataRow
                key={po.id}
                title={`${po.poNumber} · ${po.supplierName}`}
                subtitle={`${po.items.length} line(s) · Created ${new Date(po.createdAt).toLocaleDateString()}`}
                cells={[
                  {
                    label: 'Est. Cost',
                    value: formatMoney(po.totalCostMinor, currency),
                    tabular: true,
                  },
                  {
                    label: 'Status',
                    value: (
                      <StatusBadge
                        tone={
                          po.status === 'received'
                            ? 'success'
                            : po.status === 'cancelled'
                              ? 'danger'
                              : po.status === 'partially_received'
                                ? 'warning'
                                : 'neutral'
                        }
                        label={po.status.replace('_', ' ').toUpperCase()}
                      />
                    ),
                  },
                ]}
                trailing={
                  po.status === 'ordered' || po.status === 'partially_received' ? (
                    <div className="app-actions-row">
                      <Button
                        variant="accent"
                        leftIcon={<PackageCheck size={16} />}
                        onClick={() => openReceiveModal(po)}
                      >
                        Receive
                      </Button>
                      <Button
                        variant="secondary"
                        onClick={async () => {
                          if (!activeShop || !accessToken) return;
                          await api.cancelPurchaseOrder(accessToken, activeShop.id, po.id);
                          setNotice(`Cancelled ${po.poNumber}`);
                          await load();
                        }}
                      >
                        Cancel
                      </Button>
                    </div>
                  ) : null
                }
              />
            ))}
          </div>
        )
      ) : suppliers.length === 0 ? (
        <EmptyState
          mode="empty"
          title="No suppliers yet"
          description="Add your wholesalers or farms to track purchase orders."
        />
      ) : (
        <div className="pos-data-list">
          {suppliers.map((sup) => (
            <DataRow
              key={sup.id}
              title={sup.name}
              subtitle={[sup.contactName, sup.phone, sup.email].filter(Boolean).join(' · ') || '—'}
              cells={[
                {
                  label: 'Status',
                  value: (
                    <StatusBadge
                      tone={sup.status === 'active' ? 'success' : 'neutral'}
                      label={sup.status.toUpperCase()}
                    />
                  ),
                },
              ]}
            />
          ))}
        </div>
      )}

      {/* Add Supplier Modal */}
      <Modal
        open={supModalOpen}
        onClose={() => setSupModalOpen(false)}
        title="Add Supplier"
        footer={
          <>
            <Button variant="secondary" onClick={() => setSupModalOpen(false)}>
              Cancel
            </Button>
            <Button variant="accent" loading={busy} form="create-supplier-form" type="submit">
              Save Supplier
            </Button>
          </>
        }
      >
        <form
          id="create-supplier-form"
          onSubmit={handleCreateSupplier}
          style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-3)' }}
        >
          <Input
            label="Supplier Name"
            value={supName}
            onChange={(e) => setSupName(e.target.value)}
            required
          />
          <Input
            label="Contact Person"
            value={supContact}
            onChange={(e) => setSupContact(e.target.value)}
          />
          <Input label="Phone" value={supPhone} onChange={(e) => setSupPhone(e.target.value)} />
          <Input
            label="Email"
            type="email"
            value={supEmail}
            onChange={(e) => setSupEmail(e.target.value)}
          />
        </form>
      </Modal>

      {/* Create PO Modal */}
      <Modal
        open={poModalOpen}
        onClose={() => setPoModalOpen(false)}
        title="Create Purchase Order"
        footer={
          <>
            <Button variant="secondary" onClick={() => setPoModalOpen(false)}>
              Cancel
            </Button>
            <Button variant="accent" loading={busy} form="create-po-form" type="submit">
              Create PO
            </Button>
          </>
        }
      >
        <form
          id="create-po-form"
          onSubmit={handleCreatePo}
          style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-3)' }}
        >
          <Select
            label="Supplier"
            value={poSupplierId}
            onChange={(e) => setPoSupplierId(e.target.value)}
            options={suppliers
              .filter((s) => s.status === 'active')
              .map((s) => ({ value: s.id, label: s.name }))}
          />
          <Select
            label="Product"
            value={poProductId}
            onChange={(e) => setPoProductId(e.target.value)}
            options={products.map((p) => ({
              value: p.id,
              label: `${p.name} (${p.sku} · ${p.unit})`,
            }))}
          />
          <Input
            label="Quantity Ordered (supports decimals for kg/litre)"
            inputMode="decimal"
            tabular
            value={poQtyInput}
            onChange={(e) => setPoQtyInput(e.target.value)}
            required
          />
          <Input
            label={`Unit Cost (${currency})`}
            inputMode="decimal"
            tabular
            value={poCostInput}
            onChange={(e) => setPoCostInput(e.target.value)}
            required
          />
          <Input
            label="Notes (Optional)"
            value={poNotes}
            onChange={(e) => setPoNotes(e.target.value)}
          />
        </form>
      </Modal>

      {/* Receive PO Modal */}
      <Modal
        open={Boolean(receivingPo)}
        onClose={() => setReceivingPo(null)}
        title={`Receive ${receivingPo?.poNumber ?? ''}`}
        footer={
          <>
            <Button variant="secondary" onClick={() => setReceivingPo(null)}>
              Cancel
            </Button>
            <Button variant="accent" loading={busy} form="receive-po-form" type="submit">
              Record Delivery
            </Button>
          </>
        }
      >
        <form
          id="receive-po-form"
          onSubmit={handleReceivePo}
          style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-3)' }}
        >
          {receivingPo?.items.map((item) => (
            <Input
              key={item.id}
              label={`${item.productName} (Ordered ${formatQuantity(item.orderedQtyMilli, item.unit)}, Received ${formatQuantity(item.receivedQtyMilli, item.unit)})`}
              inputMode="decimal"
              tabular
              value={receiveQtys[item.id] ?? ''}
              onChange={(e) => setReceiveQtys((prev) => ({ ...prev, [item.id]: e.target.value }))}
            />
          ))}
          <Input
            label="Batch / Lot Code (Optional)"
            value={receiveBatch}
            onChange={(e) => setReceiveBatch(e.target.value)}
            placeholder="e.g. LOT-2026-A"
          />
          <Input
            label="Expiry Date (Optional)"
            type="date"
            value={receiveExpiry}
            onChange={(e) => setReceiveExpiry(e.target.value)}
          />
          <Input
            label="Delivery Note (Optional)"
            value={receiveNote}
            onChange={(e) => setReceiveNote(e.target.value)}
          />
        </form>
      </Modal>
    </>
  );
}
