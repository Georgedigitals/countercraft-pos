import { useCallback, useEffect, useState } from 'react';
import { Download, ShieldCheck, Upload } from 'lucide-react';
import type { AuditLogEntryDto, RecoveryExportBundle } from '@pos/shared';
import {
  Button,
  DataRow,
  EmptyState,
  Input,
  SkeletonLoader,
  StatusBadge,
  Toast,
} from '../components/ui';
import { useAuth } from '../context/AuthContext';
import { api } from '../lib/api';

export function AuditSafetyPage() {
  const { activeShop, accessToken, connectionStatus } = useAuth();
  const [logs, setLogs] = useState<AuditLogEntryDto[]>([]);
  const [filter, setFilter] = useState('');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadLogs = useCallback(async () => {
    if (!activeShop || !accessToken) return;
    setLoading(true);
    setError(null);
    try {
      const res = await api.listAuditLogs(accessToken, activeShop.id);
      setLogs(res.auditLogs);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load audit log');
    } finally {
      setLoading(false);
    }
  }, [activeShop, accessToken]);

  useEffect(() => {
    void loadLogs();
  }, [loadLogs]);

  async function handleFullExport() {
    if (!activeShop || !accessToken) return;
    try {
      const res = await fetch(api.fullShopExportCsvUrl(activeShop.id), {
        headers: { authorization: `Bearer ${accessToken}` },
      });
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${activeShop.name.toLowerCase().replace(/\s+/g, '-')}-full-export.csv`;
      a.click();
      URL.revokeObjectURL(url);
      setNotice('Full shop CSV export downloaded.');
    } catch {
      setError('Failed to export shop data');
    }
  }

  async function handleRecoveryUpload(file: File) {
    if (!activeShop || !accessToken) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const text = await file.text();
      const bundle = JSON.parse(text) as RecoveryExportBundle;
      const res = await api.importRecoveryBundle(accessToken, activeShop.id, bundle);
      setNotice(`Recovery import processed ${res.importedItems} item(s) idempotently.`);
      await loadLogs();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Recovery import failed');
    } finally {
      setBusy(false);
    }
  }

  const filteredLogs = logs.filter((l) => {
    if (!filter.trim()) return true;
    const q = filter.toLowerCase();
    return (
      l.action.toLowerCase().includes(q) ||
      l.actorName.toLowerCase().includes(q) ||
      l.entityType.toLowerCase().includes(q) ||
      (l.fieldName ?? '').toLowerCase().includes(q)
    );
  });

  if (connectionStatus === 'offline') {
    return (
      <EmptyState
        mode="offline"
        title="Offline — Server audit log requires connection"
        description="To export unsynced local sales from this device right now, open the Sync tab."
      />
    );
  }

  return (
    <>
      <div className="app-page-head">
        <div>
          <h1 className="app-page-title">Audit Log &amp; Data Safety</h1>
          <p className="app-page-sub">
            Append-only audit trail for sensitive actions, full shop CSV export, and offline
            recovery import.
          </p>
        </div>
        <div className="app-actions-row">
          <Button
            variant="secondary"
            leftIcon={<Download size={16} />}
            onClick={() => void handleFullExport()}
          >
            Full Shop Export (CSV)
          </Button>
          <label className="pos-btn pos-btn--brand" style={{ cursor: 'pointer' }}>
            <Upload size={16} aria-hidden="true" />
            <span>{busy ? 'Importing...' : 'Import Recovery JSON'}</span>
            <input
              type="file"
              accept=".json,application/json"
              style={{ display: 'none' }}
              disabled={busy}
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) void handleRecoveryUpload(file);
                e.target.value = '';
              }}
            />
          </label>
        </div>
      </div>

      {notice && (
        <Toast
          tone="success"
          title="Data Safety"
          description={notice}
          onDismiss={() => setNotice(null)}
        />
      )}
      {error && (
        <Toast tone="error" title="Error" description={error} onDismiss={() => setError(null)} />
      )}

      <div className="app-card">
        <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-2)' }}>
          <ShieldCheck size={20} aria-hidden="true" />
          <span className="pos-field__label">
            Data Retention Policy: {activeShop?.dataRetentionDays ?? 365} days (configure in Shop
            Settings)
          </span>
        </div>
        <Input
          label="Filter Audit Log"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
          placeholder="Filter by action, user, entity, or field..."
        />
      </div>

      {loading ? (
        <SkeletonLoader variant="row" count={4} label="Loading audit log" />
      ) : filteredLogs.length === 0 ? (
        <EmptyState
          mode="empty"
          title="No audit entries found"
          description="Logins, price edits, stock adjustments, discounts, reprints, refunds, and redactions are recorded here automatically."
        />
      ) : (
        <div className="pos-data-list">
          {filteredLogs.map((entry) => (
            <DataRow
              key={entry.id}
              title={entry.action.replace(/_/g, ' ').toUpperCase()}
              subtitle={`${entry.actorName} · ${entry.entityType} (${entry.entityId.slice(0, 8)}) · ${new Date(entry.createdAt).toLocaleString()}`}
              cells={[
                { label: 'Field', value: entry.fieldName ?? '—' },
                {
                  label: 'Old → New',
                  value: `${entry.oldValue ?? '—'} → ${entry.newValue ?? '—'}`,
                },
                {
                  label: 'Entity',
                  value: <StatusBadge tone="neutral" label={entry.entityType.toUpperCase()} />,
                },
              ]}
            />
          ))}
        </div>
      )}
    </>
  );
}
