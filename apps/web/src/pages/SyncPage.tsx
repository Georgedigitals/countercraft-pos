import { useCallback, useEffect, useState } from 'react';
import { Download, RefreshCw, RotateCcw } from 'lucide-react';
import { formatMoney, hasPermission, type QuarantinedSaleDto } from '@pos/shared';
import { Button, DataRow, EmptyState, SkeletonLoader, StatusBadge, Toast } from '../components/ui';
import { useAuth } from '../context/AuthContext';
import { api } from '../lib/api';
import { posDb, type LocalSaleRecord, type OutboxRecord } from '../db/posDb';
import { buildLocalRecoveryBundle } from '../db/recovery';
import {
  createApiSyncTransport,
  getLastSyncedAt,
  retryFailedOutboxItem,
  runSyncCycle,
} from '../sync/syncEngine';
import { flushAdminQueue } from '../db/localAdminQueue';

interface OutboxViewItem {
  entry: OutboxRecord;
  sale: LocalSaleRecord | undefined;
}

export function SyncPage() {
  const { activeShop, accessToken, user, connectionStatus, registeredDevice, setSyncOverride } =
    useAuth();

  const canViewQuarantine = user ? hasPermission(user.role, 'reports:read') : false;
  const currency = activeShop?.currency ?? 'USD';

  const [items, setItems] = useState<OutboxViewItem[]>([]);
  const [quarantined, setQuarantined] = useState<QuarantinedSaleDto[]>([]);
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadState = useCallback(async () => {
    if (!activeShop) return;
    setLoading(true);
    try {
      const [outboxRows, saleRows, lastSync] = await Promise.all([
        posDb.outbox.where('shopId').equals(activeShop.id).toArray(),
        posDb.sales.where('shopId').equals(activeShop.id).toArray(),
        getLastSyncedAt(posDb, activeShop.id),
      ]);

      const saleMap = new Map(saleRows.map((s) => [s.id, s]));
      const merged: OutboxViewItem[] = outboxRows
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        .map((entry) => ({
          entry,
          sale: saleMap.get(String((entry.payload as { id?: string }).id ?? '')),
        }));
      setItems(merged);
      setLastSyncedAt(lastSync);

      if (canViewQuarantine && accessToken && connectionStatus === 'online') {
        try {
          const qRes = await api.listQuarantined(accessToken, activeShop.id);
          setQuarantined(qRes.quarantined);
        } catch {
          // Offline or unreachable
        }
      }
    } finally {
      setLoading(false);
    }
  }, [activeShop, accessToken, canViewQuarantine, connectionStatus]);

  useEffect(() => {
    void loadState();
  }, [loadState]);

  async function handleSyncNow() {
    if (!activeShop) return;
    if (!accessToken) {
      setError('Sign in online to synchronize pending transactions.');
      return;
    }
    setSyncing(true);
    setError(null);
    setNotice(null);
    setSyncOverride('syncing');

    try {
      const adminRes = await flushAdminQueue(posDb, activeShop.id, accessToken);
      const res = await runSyncCycle({
        db: posDb,
        shopId: activeShop.id,
        deviceId: registeredDevice?.deviceId ?? null,
        transport: createApiSyncTransport(accessToken),
      });

      if (res.skipped) {
        setNotice('Sync is already running in another tab or request.');
        setSyncOverride(null);
      } else if (res.failedBatchError) {
        setError(res.failedBatchError);
        setSyncOverride('sync_error');
      } else {
        setSyncOverride(null);
        const adminMsg =
          adminRes.syncedCount > 0 ? `, ${adminRes.syncedCount} queued edit(s) synced` : '';
        setNotice(
          `Sync complete: ${res.uploadedCount} uploaded, ${res.deduplicatedCount} deduplicated, ${res.quarantinedCount} quarantined${adminMsg}.`,
        );
      }
      await loadState();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sync failed');
      setSyncOverride('sync_error');
    } finally {
      setSyncing(false);
    }
  }

  async function handleRetry(outboxId: string) {
    await retryFailedOutboxItem(posDb, outboxId);
    await handleSyncNow();
  }

  async function handleEmergencyExport() {
    if (!activeShop) return;
    const bundle = await buildLocalRecoveryBundle(posDb, activeShop.id);
    if (bundle.items.length === 0) {
      setNotice('No unsynced local items to export.');
      return;
    }
    const blob = new Blob([JSON.stringify(bundle, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `pos-recovery-${activeShop.id.slice(0, 8)}-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    setNotice(`Exported ${bundle.items.length} unsynced local item(s) to JSON recovery file.`);
  }

  const pendingCount = items.filter(
    (i) => i.entry.status === 'pending' || i.entry.status === 'sending',
  ).length;
  const failedCount = items.filter((i) => i.entry.status === 'failed').length;

  return (
    <>
      <div className="app-page-head">
        <div>
          <h1 className="app-page-title">Pending Transactions &amp; Sync</h1>
          <p className="app-page-sub">
            Local outbox queue, idempotent batched upload, and server pull status.
          </p>
        </div>
        <div className="app-actions-row">
          <Button
            variant="secondary"
            leftIcon={<Download size={16} />}
            onClick={() => void handleEmergencyExport()}
          >
            Export Unsynced
          </Button>
          <Button
            variant="accent"
            size="lg"
            loading={syncing}
            disabled={connectionStatus === 'offline'}
            leftIcon={<RefreshCw size={18} />}
            onClick={() => void handleSyncNow()}
          >
            Sync Now
          </Button>
        </div>
      </div>

      {notice && (
        <Toast tone="success" title="Sync" description={notice} onDismiss={() => setNotice(null)} />
      )}
      {error && (
        <Toast
          tone="error"
          title="Sync error"
          description={error}
          onDismiss={() => setError(null)}
        />
      )}

      <section className="app-card">
        <div className="app-form-grid">
          <div>
            <div className="pos-data-row__cell-label">Connection</div>
            <div style={{ marginTop: 4 }}>
              <StatusBadge connectionStatus={connectionStatus} />
            </div>
          </div>
          <div>
            <div className="pos-data-row__cell-label">Last Synced</div>
            <div
              className="font-display tabular-nums"
              style={{ fontSize: 'var(--text-lg)', fontWeight: 700 }}
            >
              {lastSyncedAt ? new Date(lastSyncedAt).toLocaleString() : 'Not synced yet'}
            </div>
          </div>
          <div>
            <div className="pos-data-row__cell-label">Pending Upload</div>
            <div
              className="font-display tabular-nums"
              style={{ fontSize: 'var(--text-2xl)', fontWeight: 800 }}
            >
              {pendingCount}
            </div>
          </div>
          <div>
            <div className="pos-data-row__cell-label">Failed / Quarantined</div>
            <div
              className="font-display tabular-nums"
              style={{ fontSize: 'var(--text-2xl)', fontWeight: 800 }}
            >
              {failedCount}
            </div>
          </div>
        </div>
      </section>

      {loading ? (
        <SkeletonLoader variant="row" count={3} label="Loading outbox queue" />
      ) : items.length === 0 ? (
        <EmptyState
          mode="empty"
          title="Outbox is clear"
          description="Every local sale on this device has been recorded. New sales appear here automatically."
        />
      ) : (
        <div className="pos-data-list">
          {items.map(({ entry, sale }) => {
            const saleId = String((entry.payload as { id?: string }).id ?? entry.id);
            const receiptNum = sale?.receiptNumber ?? saleId.slice(0, 8);
            const amount = sale?.grandTotalMinor ?? 0;

            return (
              <DataRow
                key={entry.id}
                title={receiptNum}
                subtitle={`ID ${saleId.slice(0, 8)} · ${new Date(entry.createdAt).toLocaleString()}${entry.lastError ? ` · Error: ${entry.lastError}` : ''}`}
                cells={[
                  { label: 'Amount', value: formatMoney(amount, currency), tabular: true },
                  { label: 'Attempts', value: `${entry.attempts}`, tabular: true },
                  {
                    label: 'Status',
                    value:
                      entry.status === 'synced' ? (
                        <StatusBadge tone="success" label="SYNCED" />
                      ) : entry.status === 'failed' ? (
                        <StatusBadge tone="danger" label="FAILED" />
                      ) : entry.status === 'sending' ? (
                        <StatusBadge tone="neutral" label="SENDING" />
                      ) : (
                        <StatusBadge tone="warning" label="PENDING" />
                      ),
                  },
                ]}
                trailing={
                  entry.status === 'failed' ? (
                    <Button
                      variant="secondary"
                      leftIcon={<RotateCcw size={16} />}
                      disabled={syncing || connectionStatus === 'offline'}
                      onClick={() => void handleRetry(entry.id)}
                    >
                      Retry
                    </Button>
                  ) : null
                }
              />
            );
          })}
        </div>
      )}

      {canViewQuarantine && quarantined.length > 0 && (
        <section style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-3)' }}>
          <h2 className="font-display" style={{ fontSize: 'var(--text-xl)' }}>
            Server Quarantine Queue (Manager Review)
          </h2>
          <div className="pos-data-list">
            {quarantined.map((q) => (
              <DataRow
                key={q.id}
                title={`Sale ${q.saleId.slice(0, 8)} · ${q.userName}`}
                subtitle={`${q.reason} · Received ${new Date(q.serverReceivedAt).toLocaleString()}`}
                cells={[
                  {
                    label: 'Claimed',
                    value: formatMoney(q.claimedTotalMinor, currency),
                    tabular: true,
                  },
                  {
                    label: 'Expected',
                    value:
                      q.expectedTotalMinor !== null
                        ? formatMoney(q.expectedTotalMinor, currency)
                        : '—',
                    tabular: true,
                  },
                  { label: 'Status', value: <StatusBadge tone="danger" label="QUARANTINED" /> },
                ]}
              />
            ))}
          </div>
        </section>
      )}
    </>
  );
}
