import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { AlertTriangle, ArrowLeftRight, ClipboardCheck, PackagePlus, Sliders } from 'lucide-react';
import {
  formatQuantity,
  type ExpiringBatchDto,
  type NegativeStockReviewDto,
  type ProductDto,
  type StockMovementDto,
  type StockTransferDto,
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
import { posDb } from '../db/posDb';
import { getLocalProductsWithStock } from '../db/localSales';
import { queueOfflineStockAdjust, queueOfflineStockReceive } from '../db/localAdminQueue';
import { useRealtimeEvents } from '../lib/useRealtimeEvents';

type StockTab = 'receive' | 'adjust' | 'stocktake' | 'review' | 'transfers' | 'expiring' | 'ledger';

export function InventoryPage() {
  const { activeShop, shops, accessToken, connectionStatus, user } = useAuth();
  const [subTab, setSubTab] = useState<StockTab>('receive');
  const [products, setProducts] = useState<ProductDto[]>([]);
  const [movements, setMovements] = useState<StockMovementDto[]>([]);
  const [reviews, setReviews] = useState<NegativeStockReviewDto[]>([]);
  const [transfers, setTransfers] = useState<StockTransferDto[]>([]);
  const [expiringBatches, setExpiringBatches] = useState<ExpiringBatchDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Resolve negative stock modal
  const [resolvingReview, setResolvingReview] = useState<NegativeStockReviewDto | null>(null);
  const [resolutionNote, setResolutionNote] = useState('');

  // Inter-shop transfer form
  const [transferToShopId, setTransferToShopId] = useState('');
  const [transferProductId, setTransferProductId] = useState('');
  const [transferQty, setTransferQty] = useState('5');
  const [transferNotes, setTransferNotes] = useState('');

  // Receive stock form
  const [receiveProductId, setReceiveProductId] = useState('');
  const [receiveQty, setReceiveQty] = useState('10');
  const [receiveBatchCode, setReceiveBatchCode] = useState('');
  const [receiveExpiresAt, setReceiveExpiresAt] = useState('');
  const [receiveReason, setReceiveReason] = useState('Supplier delivery received');

  // Adjust stock form
  const [adjustProductId, setAdjustProductId] = useState('');
  const [adjustDelta, setAdjustDelta] = useState('-1');
  const [adjustReason, setAdjustReason] = useState('');

  // Stocktake counts map
  const [counts, setCounts] = useState<Record<string, string>>({});
  const [stocktakeReason, setStocktakeReason] = useState('Cycle count');

  const loadAll = useCallback(async () => {
    if (!activeShop) return;
    setLoading(true);
    setError(null);
    const loadLocal = async () => {
      const local = await getLocalProductsWithStock(posDb, activeShop.id);
      const localMovs = await posDb.stockMovements.where('shopId').equals(activeShop.id).toArray();
      setProducts(local.products);
      const pMap = new Map(local.products.map((p) => [p.id, p]));
      setMovements(
        localMovs
          .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
          .slice(0, 60)
          .map((m) => ({
            id: m.id,
            shopId: m.shopId,
            productId: m.productId,
            productName: pMap.get(m.productId)?.name ?? 'Product',
            productSku: pMap.get(m.productId)?.sku ?? '',
            type: m.type,
            quantityDelta: m.quantityDelta,
            reason: m.reason,
            userId: m.userId,
            deviceId: m.deviceId,
            userName: m.synced ? 'Synced' : 'Local (Pending Sync)',
            createdAt: m.createdAt,
          })),
      );
      if (local.products.length > 0) {
        setReceiveProductId((prev) => prev || local.products[0]!.id);
        setAdjustProductId((prev) => prev || local.products[0]!.id);
      }
    };

    if (connectionStatus === 'offline' || !accessToken) {
      await loadLocal();
      setLoading(false);
      return;
    }
    try {
      const [prodRes, movRes, revRes, trfRes, expRes] = await Promise.all([
        api.listProducts(accessToken, activeShop.id, { includeInactive: false }),
        api.listStockMovements(accessToken, activeShop.id),
        api.listNegativeStockReviews(accessToken, activeShop.id),
        api.listTransfers(accessToken),
        api.listExpiringBatches(accessToken, activeShop.id, 30),
      ]);
      setProducts(prodRes.products);
      setMovements(movRes.movements);
      setReviews(revRes.reviews);
      setTransfers(trfRes.transfers);
      setExpiringBatches(expRes.batches);
      if (prodRes.products.length > 0) {
        setReceiveProductId((prev) => prev || prodRes.products[0]!.id);
        setAdjustProductId((prev) => prev || prodRes.products[0]!.id);
        setTransferProductId((prev) => prev || prodRes.products[0]!.id);
      }
      const otherShop = shops.find((s) => s.id !== activeShop.id);
      if (otherShop) {
        setTransferToShopId((prev) => prev || otherShop.id);
      }
    } catch {
      await loadLocal();
    } finally {
      setLoading(false);
    }
  }, [activeShop, accessToken, connectionStatus, shops]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  useRealtimeEvents({
    shopId: activeShop?.id ?? null,
    accessToken,
    enabled: connectionStatus === 'online',
    onRefresh: useCallback(() => {
      void loadAll();
    }, [loadAll]),
  });

  const negativeStockProducts = useMemo(
    () => products.filter((p) => p.flaggedNegativeStock),
    [products],
  );

  async function handleReceive(e: FormEvent) {
    e.preventDefault();
    if (!activeShop || !receiveProductId) return;
    setBusy(true);
    setError(null);
    try {
      const expiresAt = receiveExpiresAt
        ? new Date(`${receiveExpiresAt}T23:59:59Z`).toISOString()
        : null;
      if (connectionStatus === 'offline' || !accessToken) {
        await queueOfflineStockReceive(posDb, {
          shopId: activeShop.id,
          userId: user?.id ?? 'local',
          deviceId: null,
          productId: receiveProductId,
          quantity: Number(receiveQty),
          reason: receiveReason || 'Stock delivery received',
          batchCode: receiveBatchCode.trim() || undefined,
          expiresAt,
        });
        setNotice(`Recorded local delivery (+${receiveQty}) — queued to auto-sync when online.`);
      } else {
        await api.receiveStock(accessToken, activeShop.id, {
          reason: receiveReason || 'Stock delivery received',
          items: [
            {
              movementId: crypto.randomUUID(),
              productId: receiveProductId,
              quantity: Number(receiveQty),
              batchCode: receiveBatchCode.trim() || undefined,
              expiresAt,
            },
          ],
        });
        setNotice(`Recorded purchase movement (+${receiveQty}).`);
      }
      setReceiveBatchCode('');
      setReceiveExpiresAt('');
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to receive stock');
    } finally {
      setBusy(false);
    }
  }

  async function handleAdjust(e: FormEvent) {
    e.preventDefault();
    if (!activeShop || !adjustProductId) return;
    setBusy(true);
    setError(null);
    try {
      if (connectionStatus === 'offline' || !accessToken) {
        await queueOfflineStockAdjust(posDb, {
          shopId: activeShop.id,
          userId: user?.id ?? 'local',
          deviceId: null,
          productId: adjustProductId,
          quantityDelta: Number(adjustDelta),
          reason: adjustReason,
        });
        setNotice('Adjustment saved locally — queued to auto-sync when online.');
      } else {
        const res = await api.adjustStock(accessToken, activeShop.id, {
          movementId: crypto.randomUUID(),
          productId: adjustProductId,
          quantityDelta: Number(adjustDelta),
          reason: adjustReason,
        });
        setNotice(
          res.flaggedNegativeStock
            ? `Adjustment saved. Stock is now ${res.currentStock} and flagged as NEGATIVE STOCK for review.`
            : `Adjustment saved. Current ledger stock is now ${res.currentStock}.`,
        );
      }
      setAdjustReason('');
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Adjustment failed');
    } finally {
      setBusy(false);
    }
  }

  async function handleStocktake(e: FormEvent) {
    e.preventDefault();
    if (!activeShop || !accessToken) return;
    const items = Object.entries(counts)
      .filter(([, val]) => val.trim() !== '')
      .map(([productId, val]) => ({
        productId,
        countedQuantity: Number(val),
      }));

    if (items.length === 0) {
      setError('Enter at least one counted quantity to record a stocktake.');
      return;
    }

    setBusy(true);
    setError(null);
    try {
      const res = await api.submitStocktake(accessToken, activeShop.id, {
        reason: stocktakeReason || 'Physical stocktake',
        items,
      });
      const changed = res.adjustments.filter((a) => a.delta !== 0).length;
      setCounts({});
      setNotice(`Stocktake recorded. ${changed} variance movement(s) appended to the ledger.`);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Stocktake failed');
    } finally {
      setBusy(false);
    }
  }

  async function handleResolveReview(e: FormEvent) {
    e.preventDefault();
    if (!activeShop || !accessToken || !resolvingReview) return;
    setBusy(true);
    setError(null);
    try {
      await api.resolveNegativeStockReview(
        accessToken,
        activeShop.id,
        resolvingReview.id,
        resolutionNote,
      );
      setResolvingReview(null);
      setResolutionNote('');
      setNotice('Negative-stock review item resolved.');
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to resolve review');
    } finally {
      setBusy(false);
    }
  }

  async function handleCreateTransfer(e: FormEvent) {
    e.preventDefault();
    if (!activeShop || !accessToken || !transferToShopId || !transferProductId) return;
    setBusy(true);
    setError(null);
    try {
      await api.createTransfer(accessToken, {
        fromShopId: activeShop.id,
        toShopId: transferToShopId,
        productId: transferProductId,
        quantity: Number(transferQty),
        notes: transferNotes,
      });
      setTransferNotes('');
      setNotice('Stock transfer dispatched (in transit).');
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to dispatch transfer');
    } finally {
      setBusy(false);
    }
  }

  async function handleReceiveTransfer(transferId: string) {
    if (!accessToken) return;
    setBusy(true);
    setError(null);
    try {
      await api.receiveTransfer(accessToken, transferId);
      setNotice('Incoming transfer received into stock ledger.');
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to receive transfer');
    } finally {
      setBusy(false);
    }
  }

  async function handleCancelTransfer(transferId: string) {
    if (!accessToken) return;
    setBusy(true);
    setError(null);
    try {
      await api.cancelTransfer(accessToken, transferId);
      setNotice('Transfer cancelled and stock returned to sending shop.');
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to cancel transfer');
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      {connectionStatus === 'offline' && (
        <Toast
          tone="info"
          title="Offline mode — local stock ledger active"
          description="Deliveries and adjustments save locally to IndexedDB right now and sync automatically when reconnected."
        />
      )}
      <div className="app-page-head">
        <div>
          <h1 className="app-page-title">Inventory &amp; Stock Ledger</h1>
          <p className="app-page-sub">
            Every stock change is an append-only ledger movement. Current stock is always the sum of
            movements.
          </p>
        </div>
      </div>

      {negativeStockProducts.length > 0 && (
        <Toast
          tone="error"
          title={`${negativeStockProducts.length} product(s) flagged NEGATIVE STOCK`}
          description={negativeStockProducts.map((p) => `${p.name} (${p.currentStock})`).join(', ')}
        />
      )}

      {notice && (
        <Toast
          tone="success"
          title="Stock Ledger"
          description={notice}
          onDismiss={() => setNotice(null)}
        />
      )}
      {error && (
        <Toast
          tone="error"
          title="Inventory error"
          description={error}
          onDismiss={() => setError(null)}
        />
      )}

      <div className="app-actions-row" role="tablist" aria-label="Stock operations">
        <Button
          variant={subTab === 'receive' ? 'brand' : 'secondary'}
          leftIcon={<PackagePlus size={16} />}
          onClick={() => setSubTab('receive')}
        >
          Receive Stock
        </Button>
        <Button
          variant={subTab === 'adjust' ? 'brand' : 'secondary'}
          leftIcon={<Sliders size={16} />}
          onClick={() => setSubTab('adjust')}
        >
          Adjust Stock
        </Button>
        <Button
          variant={subTab === 'stocktake' ? 'brand' : 'secondary'}
          leftIcon={<ClipboardCheck size={16} />}
          onClick={() => setSubTab('stocktake')}
        >
          Stocktake
        </Button>
        <Button
          variant={subTab === 'review' ? 'brand' : 'secondary'}
          leftIcon={<AlertTriangle size={16} />}
          onClick={() => setSubTab('review')}
        >
          Review Queue ({reviews.length})
        </Button>
        <Button
          variant={subTab === 'transfers' ? 'brand' : 'secondary'}
          leftIcon={<ArrowLeftRight size={16} />}
          onClick={() => setSubTab('transfers')}
        >
          Transfers ({transfers.filter((t) => t.status === 'in_transit').length})
        </Button>
        <Button
          variant={subTab === 'expiring' ? 'brand' : 'secondary'}
          onClick={() => setSubTab('expiring')}
        >
          Expiring ({expiringBatches.length})
        </Button>
        <Button
          variant={subTab === 'ledger' ? 'brand' : 'secondary'}
          onClick={() => setSubTab('ledger')}
        >
          Movement Ledger ({movements.length})
        </Button>
      </div>

      {loading ? (
        <SkeletonLoader variant="row" count={3} label="Loading inventory ledger" />
      ) : products.length === 0 ? (
        <EmptyState
          mode="empty"
          title="No products in catalogue"
          description="Add or seed products in the Catalogue screen before recording stock movements."
        />
      ) : subTab === 'receive' ? (
        <form onSubmit={handleReceive} className="app-card">
          <h2 className="font-display" style={{ fontSize: 'var(--text-xl)' }}>
            Receive Stock (Purchase Movement)
          </h2>
          <div className="app-form-grid">
            <Select
              label="Product"
              value={receiveProductId}
              onChange={(e) => setReceiveProductId(e.target.value)}
              options={products.map((p) => ({
                value: p.id,
                label: `${p.name} (${p.sku}) · Current: ${p.currentStock}`,
              }))}
            />
            <Input
              label="Quantity Received"
              inputMode="numeric"
              tabular
              value={receiveQty}
              onChange={(e) => setReceiveQty(e.target.value.replace(/\D/g, ''))}
              required
            />
            <Input
              label="Batch / Lot Code (Optional)"
              value={receiveBatchCode}
              onChange={(e) => setReceiveBatchCode(e.target.value)}
              placeholder="e.g. LOT-2026-04"
            />
            <Input
              label="Expiry Date (Optional)"
              type="date"
              value={receiveExpiresAt}
              onChange={(e) => setReceiveExpiresAt(e.target.value)}
            />
          </div>
          <Input
            label="Delivery / Supplier Note"
            value={receiveReason}
            onChange={(e) => setReceiveReason(e.target.value)}
            required
          />
          <div>
            <Button type="submit" variant="accent" size="lg" loading={busy}>
              Record Purchase Movement
            </Button>
          </div>
        </form>
      ) : subTab === 'expiring' ? (
        expiringBatches.length === 0 ? (
          <EmptyState
            mode="empty"
            title="No expiring batches in the next 30 days"
            description="Record optional batch codes and expiry dates when receiving stock or purchase orders."
          />
        ) : (
          <div className="pos-data-list">
            {expiringBatches.map((b) => (
              <DataRow
                key={b.movementId}
                title={`${b.productName} · Batch ${b.batchCode}`}
                subtitle={`SKU ${b.sku} · Expires ${new Date(b.expiresAt).toLocaleDateString()}`}
                cells={[
                  {
                    label: 'Batch Qty',
                    value: formatQuantity(b.quantityReceivedMilli, b.unit),
                    tabular: true,
                  },
                  {
                    label: 'Status',
                    value: (
                      <StatusBadge
                        tone={b.isExpired ? 'danger' : 'warning'}
                        label={b.isExpired ? 'EXPIRED' : `IN ${b.daysUntilExpiry}D`}
                      />
                    ),
                  },
                ]}
              />
            ))}
          </div>
        )
      ) : subTab === 'adjust' ? (
        <form onSubmit={handleAdjust} className="app-card">
          <h2 className="font-display" style={{ fontSize: 'var(--text-xl)' }}>
            Stock Adjustment (Reason Required)
          </h2>
          <div className="app-form-grid">
            <Select
              label="Product"
              value={adjustProductId}
              onChange={(e) => setAdjustProductId(e.target.value)}
              options={products.map((p) => ({
                value: p.id,
                label: `${p.name} (${p.sku}) · Current: ${p.currentStock}`,
              }))}
            />
            <Input
              label="Quantity Delta (e.g. -2 or +5)"
              inputMode="numeric"
              tabular
              value={adjustDelta}
              onChange={(e) => setAdjustDelta(e.target.value)}
              required
            />
          </div>
          <Input
            label="Required Reason"
            value={adjustReason}
            onChange={(e) => setAdjustReason(e.target.value)}
            placeholder="e.g. Damaged on shelf, expired batch, supplier short-ship"
            minLength={3}
            required
          />
          <div>
            <Button type="submit" variant="accent" size="lg" loading={busy}>
              Append Adjustment Movement
            </Button>
          </div>
        </form>
      ) : subTab === 'stocktake' ? (
        <form
          onSubmit={handleStocktake}
          style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-4)' }}
        >
          <div className="app-card">
            <h2 className="font-display" style={{ fontSize: 'var(--text-xl)' }}>
              Physical Stocktake
            </h2>
            <p className="app-page-sub">
              Enter physical counts below. Only differences from expected ledger stock are appended
              as <code>stocktake</code> movements.
            </p>
            <Input
              label="Stocktake Note"
              value={stocktakeReason}
              onChange={(e) => setStocktakeReason(e.target.value)}
            />
          </div>

          <div className="pos-data-list">
            {products.slice(0, 20).map((prod) => {
              const rawCount = counts[prod.id] ?? '';
              const delta = rawCount.trim() !== '' ? Number(rawCount) - prod.currentStock : null;
              return (
                <DataRow
                  key={prod.id}
                  title={prod.name}
                  subtitle={`${prod.sku} · Expected: ${prod.currentStock} ${prod.unit}`}
                  cells={[
                    { label: 'Expected', value: `${prod.currentStock}`, tabular: true },
                    {
                      label: 'Variance',
                      value:
                        delta === null ? (
                          '—'
                        ) : delta === 0 ? (
                          <StatusBadge tone="success" label="MATCH" />
                        ) : (
                          <StatusBadge
                            tone={delta < 0 ? 'danger' : 'warning'}
                            label={`${delta > 0 ? '+' : ''}${delta}`}
                          />
                        ),
                    },
                  ]}
                  trailing={
                    <div style={{ width: '8.5rem' }}>
                      <Input
                        label="Counted"
                        inputMode="numeric"
                        tabular
                        value={rawCount}
                        placeholder={String(prod.currentStock)}
                        onChange={(e) =>
                          setCounts((prev) => ({
                            ...prev,
                            [prod.id]: e.target.value.replace(/\D/g, ''),
                          }))
                        }
                      />
                    </div>
                  }
                />
              );
            })}
          </div>

          <div>
            <Button type="submit" variant="accent" size="lg" loading={busy}>
              Commit Stocktake Variances
            </Button>
          </div>
        </form>
      ) : subTab === 'review' ? (
        <div className="pos-data-list">
          {reviews.length === 0 ? (
            <EmptyState
              mode="empty"
              title="Negative-stock review queue is clear"
              description="When offline multi-device sales merge below 0, affected products appear here for manager review."
            />
          ) : (
            reviews.map((rev) => (
              <DataRow
                key={rev.id}
                title={rev.productName}
                subtitle={`SKU ${rev.productSku} · Flagged ${new Date(rev.flaggedAt).toLocaleString()}`}
                cells={[
                  { label: 'Current Stock', value: `${rev.currentStock}`, tabular: true },
                  { label: 'Flag', value: <StatusBadge tone="danger" label="NEGATIVE STOCK" /> },
                ]}
                trailing={
                  <Button variant="brand" onClick={() => setResolvingReview(rev)}>
                    Resolve
                  </Button>
                }
              />
            ))
          )}
        </div>
      ) : subTab === 'transfers' ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-4)' }}>
          {shops.length > 1 && (
            <form onSubmit={handleCreateTransfer} className="app-card">
              <h2 className="font-display" style={{ fontSize: 'var(--text-xl)' }}>
                Dispatch Inter-Shop Stock Transfer
              </h2>
              <div className="app-form-grid">
                <Select
                  label="Destination Shop"
                  value={transferToShopId}
                  onChange={(e) => setTransferToShopId(e.target.value)}
                  options={shops
                    .filter((s) => s.id !== activeShop?.id)
                    .map((s) => ({ value: s.id, label: s.name }))}
                />
                <Select
                  label="Product"
                  value={transferProductId}
                  onChange={(e) => setTransferProductId(e.target.value)}
                  options={products.map((p) => ({
                    value: p.id,
                    label: `${p.name} (${p.sku}) · Avail: ${p.currentStock}`,
                  }))}
                />
                <Input
                  label="Quantity"
                  inputMode="numeric"
                  tabular
                  value={transferQty}
                  onChange={(e) => setTransferQty(e.target.value.replace(/\D/g, ''))}
                  required
                />
                <Input
                  label="Transfer Note"
                  value={transferNotes}
                  onChange={(e) => setTransferNotes(e.target.value)}
                  placeholder="e.g. Branch restock"
                />
              </div>
              <div>
                <Button type="submit" variant="accent" size="lg" loading={busy}>
                  Dispatch Transfer (In Transit)
                </Button>
              </div>
            </form>
          )}

          {transfers.length === 0 ? (
            <EmptyState
              mode="empty"
              title="No stock transfers yet"
              description="Owners with multiple shops can transfer stock between branches as linked out/in movements."
            />
          ) : (
            <div className="pos-data-list">
              {transfers.map((trf) => (
                <DataRow
                  key={trf.id}
                  title={`${trf.productName} (${trf.quantity})`}
                  subtitle={`${trf.fromShopName} → ${trf.toShopName}${trf.notes ? ` · ${trf.notes}` : ''}`}
                  cells={[
                    { label: 'SKU', value: trf.productSku, tabular: true },
                    {
                      label: 'Status',
                      value:
                        trf.status === 'received' ? (
                          <StatusBadge tone="success" label="RECEIVED" />
                        ) : trf.status === 'cancelled' ? (
                          <StatusBadge tone="neutral" label="CANCELLED" />
                        ) : (
                          <StatusBadge tone="warning" label="IN TRANSIT" />
                        ),
                    },
                  ]}
                  trailing={
                    trf.status === 'in_transit' ? (
                      <div className="app-actions-row">
                        <Button
                          variant="brand"
                          disabled={busy}
                          onClick={() => void handleReceiveTransfer(trf.id)}
                        >
                          Receive
                        </Button>
                        <Button
                          variant="danger"
                          disabled={busy}
                          onClick={() => void handleCancelTransfer(trf.id)}
                        >
                          Cancel
                        </Button>
                      </div>
                    ) : null
                  }
                />
              ))}
            </div>
          )}
        </div>
      ) : (
        <div className="pos-data-list">
          {movements.length === 0 ? (
            <EmptyState
              mode="empty"
              title="No stock movements yet"
              description="Receive stock or record an adjustment to start the ledger."
            />
          ) : (
            movements.map((mov) => (
              <DataRow
                key={mov.id}
                title={mov.productName}
                subtitle={`${mov.productSku} · ${mov.reason || '—'} · By ${mov.userName}`}
                cells={[
                  { label: 'Type', value: mov.type.toUpperCase() },
                  {
                    label: 'Delta',
                    value: `${mov.quantityDelta > 0 ? '+' : ''}${mov.quantityDelta}`,
                    tabular: true,
                  },
                  {
                    label: 'Recorded',
                    value: new Date(mov.createdAt).toLocaleString(),
                    tabular: true,
                  },
                ]}
              />
            ))
          )}
        </div>
      )}

      <Modal
        open={Boolean(resolvingReview)}
        onClose={() => setResolvingReview(null)}
        title={`Resolve Negative Stock · ${resolvingReview?.productName ?? ''}`}
        footer={
          <>
            <Button variant="secondary" onClick={() => setResolvingReview(null)}>
              Cancel
            </Button>
            <Button variant="accent" loading={busy} form="resolve-review-form" type="submit">
              Mark Resolved
            </Button>
          </>
        }
      >
        <form
          id="resolve-review-form"
          onSubmit={handleResolveReview}
          style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-4)' }}
        >
          <Input
            label="Resolution Note"
            value={resolutionNote}
            onChange={(e) => setResolutionNote(e.target.value)}
            placeholder="e.g. Unrecorded morning delivery entered via Receive Stock"
            minLength={2}
            required
          />
        </form>
      </Modal>
    </>
  );
}
