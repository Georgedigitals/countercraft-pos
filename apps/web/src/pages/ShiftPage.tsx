import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Lock, MessageCircle, Printer, RotateCcw, Unlock } from 'lucide-react';
import {
  formatMoney,
  hasPermission,
  parseMajorToMinor,
  type SaleDto,
  type ShiftDto,
} from '@pos/shared';
import {
  Button,
  DataRow,
  EmptyState,
  Input,
  Modal,
  SkeletonLoader,
  StatusBadge,
  Toast,
} from '../components/ui';
import { ReceiptModal } from '../components/ReceiptModal';
import { useAuth } from '../context/AuthContext';
import { api } from '../lib/api';
import { posDb, type LocalSaleRecord, type LocalShiftRecord } from '../db/posDb';
import { getLocalSales } from '../db/localSales';
import { commitLocalRefund } from '../db/localCorrections';
import { commitLocalShiftClose, commitLocalShiftOpen, getLocalOpenShift } from '../db/localShifts';

export function ShiftPage() {
  const { activeShop, accessToken, user, connectionStatus, registeredDevice } = useAuth();
  const currency = activeShop?.currency ?? 'USD';
  const canRefundDirectly = user ? hasPermission(user.role, 'sales:refund') : false;

  const [currentShift, setCurrentShift] = useState<
    (ShiftDto & { syncStatus?: LocalShiftRecord['syncStatus'] }) | null
  >(null);
  const [shifts, setShifts] = useState<
    Array<ShiftDto & { syncStatus?: LocalShiftRecord['syncStatus'] }>
  >([]);
  const [recentSales, setRecentSales] = useState<
    Array<SaleDto & { syncStatus?: LocalSaleRecord['syncStatus'] }>
  >([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [openFloatInput, setOpenFloatInput] = useState('100.00');
  const [openNotes, setOpenNotes] = useState('');

  const [closeModalOpen, setCloseModalOpen] = useState(false);
  const [countedInput, setCountedInput] = useState('');
  const [closeNotes, setCloseNotes] = useState('');

  const [selectedReceipt, setSelectedReceipt] = useState<SaleDto | null>(null);
  const [refundingSale, setRefundingSale] = useState<SaleDto | null>(null);
  const [refundReason, setRefundReason] = useState('');
  const [returnToStock, setReturnToStock] = useState(true);
  const [managerPin, setManagerPin] = useState('');

  const loadData = useCallback(async () => {
    if (!activeShop) return;
    setLoading(true);
    setError(null);
    try {
      const [localSales, localShifts, localOpen] = await Promise.all([
        getLocalSales(posDb, activeShop.id),
        posDb.shifts.where('shopId').equals(activeShop.id).toArray(),
        user ? getLocalOpenShift(posDb, activeShop.id, user.id) : Promise.resolve(null),
      ]);

      const computeLocalShiftMetrics = (shift: LocalShiftRecord): LocalShiftRecord => {
        const linked = localSales.filter(
          (s) => s.shiftId === shift.id || (!s.shiftId && s.createdAt >= shift.openedAt),
        );
        let cashNet = 0;
        for (const s of linked) {
          const cashTendered = s.payments
            .filter((p) => p.method === 'cash')
            .reduce((acc, p) => acc + p.amountMinor, 0);
          cashNet += Math.max(0, cashTendered - s.changeDueMinor);
        }
        return {
          ...shift,
          salesCount: linked.length,
          cashSalesNetMinor: cashNet,
          expectedCashMinor: shift.openingFloatMinor + cashNet,
        };
      };

      if (connectionStatus === 'offline' || !accessToken) {
        setCurrentShift(localOpen ? computeLocalShiftMetrics(localOpen) : null);
        setShifts(
          localShifts
            .map((s) => (s.status === 'open' ? computeLocalShiftMetrics(s) : s))
            .sort((a, b) => b.openedAt.localeCompare(a.openedAt)),
        );
        setRecentSales(localSales);
        setLoading(false);
        return;
      }

      const [curRes, listRes, salesRes] = await Promise.all([
        api.currentShift(accessToken, activeShop.id),
        api.listShifts(accessToken, activeShop.id),
        api.listSales(accessToken, activeShop.id, 15),
      ]);

      // Prefer unsynced local open shift if server doesn't have it yet
      if (localOpen && localOpen.syncStatus === 'pending') {
        setCurrentShift(computeLocalShiftMetrics(localOpen));
      } else {
        setCurrentShift(curRes.shift ? { ...curRes.shift, syncStatus: 'synced' } : null);
      }

      const mergedShifts = new Map<
        string,
        ShiftDto & { syncStatus?: LocalShiftRecord['syncStatus'] }
      >();
      for (const sh of listRes.shifts) mergedShifts.set(sh.id, { ...sh, syncStatus: 'synced' });
      for (const ls of localShifts) {
        if (!mergedShifts.has(ls.id) || ls.syncStatus === 'pending') {
          mergedShifts.set(ls.id, ls.status === 'open' ? computeLocalShiftMetrics(ls) : ls);
        }
      }
      setShifts(
        Array.from(mergedShifts.values()).sort((a, b) => b.openedAt.localeCompare(a.openedAt)),
      );

      // Merge local unsynced sales with server sales by UUID
      const merged = new Map<string, SaleDto & { syncStatus?: LocalSaleRecord['syncStatus'] }>();
      for (const s of salesRes.sales) merged.set(s.id, { ...s, syncStatus: 'synced' });
      for (const ls of localSales) {
        if (!merged.has(ls.id)) merged.set(ls.id, ls);
      }
      setRecentSales(
        Array.from(merged.values()).sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load shift data');
    } finally {
      setLoading(false);
    }
  }, [activeShop, accessToken, connectionStatus, user]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  async function handleOpenShift(e: FormEvent) {
    e.preventDefault();
    if (!activeShop || !user) return;
    setBusy(true);
    setError(null);
    try {
      const openingFloatMinor = parseMajorToMinor(openFloatInput || '0', currency);
      if (connectionStatus === 'offline' || !accessToken) {
        await commitLocalShiftOpen(posDb, {
          shopId: activeShop.id,
          userId: user.id,
          userName: user.fullName,
          deviceId: registeredDevice?.deviceId ?? null,
          openingFloatMinor,
          notes: openNotes || null,
        });
        setOpenNotes('');
        setNotice('Shift opened locally (queued for sync when online).');
      } else {
        await api.openShift(accessToken, activeShop.id, {
          openingFloatMinor,
          notes: openNotes || undefined,
        });
        setOpenNotes('');
        setNotice('Shift opened with cash float.');
      }
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not open shift');
    } finally {
      setBusy(false);
    }
  }

  async function handleCloseShift(e: FormEvent) {
    e.preventDefault();
    if (!activeShop || !currentShift) return;
    setBusy(true);
    setError(null);
    try {
      const countedCashMinor = parseMajorToMinor(countedInput || '0', currency);
      if (connectionStatus === 'offline' || !accessToken || currentShift.syncStatus === 'pending') {
        const { shift } = await commitLocalShiftClose(posDb, {
          shift: {
            ...currentShift,
            syncStatus: currentShift.syncStatus ?? 'pending',
          },
          countedCashMinor,
          notes: closeNotes || null,
        });
        setCloseModalOpen(false);
        setCountedInput('');
        setCloseNotes('');
        setNotice(
          `Shift closed locally (queued for sync). Variance: ${formatMoney(shift.varianceMinor ?? 0, currency)}.`,
        );
      } else {
        const { shift } = await api.closeShift(accessToken, activeShop.id, currentShift.id, {
          countedCashMinor,
          notes: closeNotes || undefined,
        });
        setCloseModalOpen(false);
        setCountedInput('');
        setCloseNotes('');
        setNotice(`Shift closed. Variance: ${formatMoney(shift.varianceMinor ?? 0, currency)}.`);
      }
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not close shift');
    } finally {
      setBusy(false);
    }
  }

  async function handleSubmitRefund(e: FormEvent) {
    e.preventDefault();
    if (!activeShop || !user || !refundingSale) return;
    setBusy(true);
    setError(null);
    try {
      await commitLocalRefund(posDb, {
        shopId: activeShop.id,
        userId: user.id,
        deviceId: registeredDevice?.deviceId ?? null,
        sale: refundingSale,
        reason: refundReason,
        returnToStock,
        managerOverridePin: canRefundDirectly ? undefined : managerPin,
        items: refundingSale.items.map((item) => ({
          saleItemId: item.id,
          productId: item.productId,
          quantity: item.quantity,
          amountMinor: item.lineTotalMinor,
        })),
      });
      setRefundingSale(null);
      setRefundReason('');
      setManagerPin('');
      setNotice('Refund saved locally and queued for idempotent sync.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not record refund');
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <div className="app-page-head">
        <div>
          <h1 className="app-page-title">Shift &amp; Cash Drawer</h1>
          <p className="app-page-sub">
            Open with a cash float, track expected cash, close with counted cash variance, and
            reprint receipts (including offline sales saved on this device).
          </p>
        </div>
      </div>

      {connectionStatus === 'offline' && (
        <Toast
          tone="warning"
          title="Offline mode"
          description="You can open or close shifts, record refunds, and reprint receipts locally. All changes are saved to this device and will sync automatically when reconnected."
        />
      )}

      {notice && (
        <Toast
          tone="success"
          title="Shift"
          description={notice}
          onDismiss={() => setNotice(null)}
        />
      )}
      {error && (
        <Toast
          tone="error"
          title="Shift error"
          description={error}
          onDismiss={() => setError(null)}
        />
      )}

      {loading ? (
        <SkeletonLoader variant="row" count={3} label="Loading shift drawer" />
      ) : currentShift ? (
        <section className="app-card">
          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              flexWrap: 'wrap',
              gap: 'var(--space-2)',
            }}
          >
            <div>
              <h2 className="font-display" style={{ fontSize: 'var(--text-xl)' }}>
                Active Shift
              </h2>
              <p className="app-page-sub">
                Opened {new Date(currentShift.openedAt).toLocaleString()} ·{' '}
                {currentShift.salesCount} sales
              </p>
            </div>
            <div className="app-actions-row">
              {currentShift.syncStatus === 'pending' && (
                <StatusBadge tone="warning" label="SAVED LOCALLY" />
              )}
              <StatusBadge tone="success" label="OPEN SHIFT" />
            </div>
          </div>

          <div className="app-form-grid">
            <div>
              <div className="pos-data-row__cell-label">Opening Float</div>
              <div
                className="font-display tabular-nums"
                style={{ fontSize: 'var(--text-2xl)', fontWeight: 800 }}
              >
                {formatMoney(currentShift.openingFloatMinor, currency)}
              </div>
            </div>
            <div>
              <div className="pos-data-row__cell-label">Net Cash Sales</div>
              <div
                className="font-display tabular-nums"
                style={{ fontSize: 'var(--text-2xl)', fontWeight: 800 }}
              >
                {formatMoney(currentShift.cashSalesNetMinor, currency)}
              </div>
            </div>
            <div>
              <div className="pos-data-row__cell-label">Expected Cash in Drawer</div>
              <div
                className="font-display tabular-nums"
                style={{ fontSize: 'var(--text-2xl)', fontWeight: 800 }}
              >
                {formatMoney(currentShift.expectedCashMinor, currency)}
              </div>
            </div>
          </div>

          <div className="app-actions-row">
            <Button
              variant="accent"
              size="lg"
              leftIcon={<Lock size={18} />}
              onClick={() => {
                setCountedInput((currentShift.expectedCashMinor / 100).toFixed(2));
                setCloseModalOpen(true);
              }}
            >
              Close Shift &amp; Count Drawer
            </Button>
            <Button
              variant="secondary"
              leftIcon={<MessageCircle size={16} />}
              onClick={() => {
                const lines = [
                  `*${activeShop?.brandName ?? 'CounterCraft'} — Live Shift Report*`,
                  `Cashier: ${currentShift.userName}`,
                  `Opening Float: ${formatMoney(currentShift.openingFloatMinor, currency)}`,
                  `Net Cash Sales: ${formatMoney(currentShift.cashSalesNetMinor, currency)} (${currentShift.salesCount} sales)`,
                  `Expected Drawer Cash: ${formatMoney(currentShift.expectedCashMinor, currency)}`,
                ];
                window.open(
                  `https://wa.me/?text=${encodeURIComponent(lines.join('\n'))}`,
                  '_blank',
                  'noopener,noreferrer',
                );
              }}
            >
              WhatsApp Owner
            </Button>
          </div>
        </section>
      ) : (
        <form onSubmit={handleOpenShift} className="app-card">
          <h2 className="font-display" style={{ fontSize: 'var(--text-xl)' }}>
            Open New Shift
          </h2>
          <div className="app-form-grid">
            <Input
              label={`Opening Cash Float (${currency})`}
              inputMode="decimal"
              tabular
              value={openFloatInput}
              onChange={(e) => setOpenFloatInput(e.target.value)}
              required
            />
            <Input
              label="Opening Note (Optional)"
              value={openNotes}
              onChange={(e) => setOpenNotes(e.target.value)}
            />
          </div>
          <div>
            <Button
              type="submit"
              variant="accent"
              size="lg"
              loading={busy}
              leftIcon={<Unlock size={18} />}
            >
              Open Shift
            </Button>
          </div>
        </form>
      )}

      {/* Recent Sales with Reprint */}
      <section style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-3)' }}>
        <h2 className="font-display" style={{ fontSize: 'var(--text-xl)' }}>
          Recent Sales &amp; Receipts
        </h2>
        {recentSales.length === 0 ? (
          <EmptyState
            mode="empty"
            title="No sales yet"
            description="Completed sales will appear here for quick receipt viewing and logged reprints."
          />
        ) : (
          <div className="pos-data-list">
            {recentSales.map((s) => (
              <DataRow
                key={s.id}
                title={s.receiptNumber}
                subtitle={`${new Date(s.createdAt).toLocaleString()} · ${s.cashierName}`}
                cells={[
                  {
                    label: 'Items',
                    value: `${s.items.reduce((a, i) => a + i.quantity, 0)}`,
                    tabular: true,
                  },
                  {
                    label: 'Total',
                    value: formatMoney(s.grandTotalMinor, s.currency),
                    tabular: true,
                  },
                  {
                    label: 'Sync',
                    value:
                      s.syncStatus === 'pending' ? (
                        <StatusBadge tone="warning" label="SAVED LOCALLY" />
                      ) : (
                        <StatusBadge tone="success" label="SYNCED" />
                      ),
                  },
                ]}
                trailing={
                  <div className="app-actions-row">
                    <Button
                      variant="secondary"
                      leftIcon={<Printer size={16} />}
                      onClick={() => setSelectedReceipt(s)}
                    >
                      Receipt
                    </Button>
                    <Button
                      variant="danger"
                      leftIcon={<RotateCcw size={16} />}
                      onClick={() => setRefundingSale(s)}
                    >
                      Refund
                    </Button>
                  </div>
                }
              />
            ))}
          </div>
        )}
      </section>

      {/* Shift History */}
      {shifts.length > 0 && (
        <section style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-3)' }}>
          <h2 className="font-display" style={{ fontSize: 'var(--text-xl)' }}>
            Shift History
          </h2>
          <div className="pos-data-list">
            {shifts.map((sh) => (
              <DataRow
                key={sh.id}
                title={sh.userName}
                subtitle={`Opened ${new Date(sh.openedAt).toLocaleString()}`}
                cells={[
                  {
                    label: 'Expected',
                    value: formatMoney(sh.expectedCashMinor, currency),
                    tabular: true,
                  },
                  {
                    label: 'Counted',
                    value:
                      sh.countedCashMinor !== null
                        ? formatMoney(sh.countedCashMinor, currency)
                        : '—',
                    tabular: true,
                  },
                  {
                    label: 'Variance',
                    value:
                      sh.varianceMinor !== null ? (
                        <StatusBadge
                          tone={
                            sh.varianceMinor === 0
                              ? 'success'
                              : sh.varianceMinor < 0
                                ? 'danger'
                                : 'warning'
                          }
                          label={formatMoney(sh.varianceMinor, currency)}
                        />
                      ) : (
                        <StatusBadge tone="neutral" label="OPEN" />
                      ),
                  },
                ]}
              />
            ))}
          </div>
        </section>
      )}

      <Modal
        open={closeModalOpen}
        onClose={() => setCloseModalOpen(false)}
        title="Close Shift & Record Cash Count"
        footer={
          <>
            <Button variant="secondary" onClick={() => setCloseModalOpen(false)}>
              Cancel
            </Button>
            <Button variant="accent" loading={busy} form="close-shift-form" type="submit">
              Close Shift
            </Button>
          </>
        }
      >
        <form
          id="close-shift-form"
          onSubmit={handleCloseShift}
          style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-4)' }}
        >
          {currentShift && (
            <p className="app-page-sub">
              Expected drawer cash:{' '}
              <strong className="tabular-nums">
                {formatMoney(currentShift.expectedCashMinor, currency)}
              </strong>
            </p>
          )}
          <Input
            label={`Counted Cash in Drawer (${currency})`}
            inputMode="decimal"
            tabular
            value={countedInput}
            onChange={(e) => setCountedInput(e.target.value)}
            required
          />
          <Input
            label="Closing Note / Variance Explanation"
            value={closeNotes}
            onChange={(e) => setCloseNotes(e.target.value)}
          />
        </form>
      </Modal>

      <ReceiptModal
        open={Boolean(selectedReceipt)}
        onClose={() => setSelectedReceipt(null)}
        sale={selectedReceipt}
        shop={activeShop}
        accessToken={accessToken}
      />

      <Modal
        open={Boolean(refundingSale)}
        onClose={() => setRefundingSale(null)}
        title={`Refund ${refundingSale?.receiptNumber ?? ''}`}
        footer={
          <>
            <Button variant="secondary" onClick={() => setRefundingSale(null)}>
              Cancel
            </Button>
            <Button variant="danger" loading={busy} form="refund-form" type="submit">
              Confirm Refund
            </Button>
          </>
        }
      >
        <form
          id="refund-form"
          onSubmit={handleSubmitRefund}
          style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-4)' }}
        >
          <Input
            label="Refund Reason (Required)"
            name="refund-reason"
            autoComplete="off"
            placeholder="e.g. Wrong item rung up, damaged product"
            value={refundReason}
            onChange={(e) => setRefundReason(e.target.value)}
            minLength={3}
            required
          />
          <label className="app-checkbox-row">
            <input
              type="checkbox"
              checked={returnToStock}
              onChange={(e) => setReturnToStock(e.target.checked)}
            />
            <span>Return refunded items back into stock ledger</span>
          </label>
          {!canRefundDirectly && (
            <Input
              label="Manager PIN Override (4–6 digits)"
              name="manager-pin-override"
              type="password"
              autoComplete="new-password"
              inputMode="numeric"
              tabular
              value={managerPin}
              onChange={(e) => setManagerPin(e.target.value.replace(/\D/g, '').slice(0, 6))}
              minLength={4}
              maxLength={6}
              required
            />
          )}
        </form>
      </Modal>
    </>
  );
}
