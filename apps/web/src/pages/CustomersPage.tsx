import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { UserPlus } from 'lucide-react';
import { formatMoney, hasPermission, type CustomerDto, type CustomerHistoryDto } from '@pos/shared';
import { Button, DataRow, EmptyState, Input, Modal, SkeletonLoader, Toast } from '../components/ui';
import { useAuth } from '../context/AuthContext';
import { api } from '../lib/api';

export function CustomersPage() {
  const { activeShop, accessToken, user, connectionStatus } = useAuth();
  const canRedact = user ? hasPermission(user.role, 'staff:manage') : false;
  const [customers, setCustomers] = useState<CustomerDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [addOpen, setAddOpen] = useState(false);
  const [fullName, setFullName] = useState('');
  const [phone, setPhone] = useState('');
  const [saving, setSaving] = useState(false);
  const [history, setHistory] = useState<CustomerHistoryDto | null>(null);

  const load = useCallback(async () => {
    if (!activeShop || !accessToken) return;
    setLoading(true);
    setError(null);
    try {
      const res = await api.listCustomers(accessToken, activeShop.id);
      setCustomers(res.customers);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load customers');
    } finally {
      setLoading(false);
    }
  }, [activeShop, accessToken]);

  useEffect(() => {
    void load();
  }, [load]);

  async function handleAdd(e: FormEvent) {
    e.preventDefault();
    if (!activeShop || !accessToken) return;
    setSaving(true);
    try {
      await api.createCustomer(accessToken, activeShop.id, { fullName, phone });
      setFullName('');
      setPhone('');
      setAddOpen(false);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to add customer');
    } finally {
      setSaving(false);
    }
  }

  async function openHistory(customerId: string) {
    if (!activeShop || !accessToken) return;
    try {
      const h = await api.getCustomerHistory(accessToken, activeShop.id, customerId);
      setHistory(h);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load history');
    }
  }

  async function handleRedact(customerId: string) {
    if (!activeShop || !accessToken) return;
    try {
      await api.redactCustomer(accessToken, activeShop.id, customerId);
      setHistory(null);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to redact customer data');
    }
  }

  if (connectionStatus === 'offline') {
    return (
      <EmptyState
        mode="offline"
        title="Offline — Customer directory requires connection"
        description="Anonymous counter sales continue normally offline."
      />
    );
  }

  return (
    <>
      <div className="app-page-head">
        <div>
          <h1 className="app-page-title">Customers &amp; Loyalty</h1>
          <p className="app-page-sub">
            Optional customer profiles, purchase history, and simple loyalty points.
          </p>
        </div>
        <Button variant="accent" leftIcon={<UserPlus size={18} />} onClick={() => setAddOpen(true)}>
          Add Customer
        </Button>
      </div>

      {error && (
        <Toast
          tone="error"
          title="Customers error"
          description={error}
          onDismiss={() => setError(null)}
        />
      )}

      {loading ? (
        <SkeletonLoader variant="row" count={3} label="Loading customers" />
      ) : customers.length === 0 ? (
        <EmptyState
          mode="empty"
          title="No customers saved yet"
          description="Add optional customer profiles to track repeat purchases and loyalty points."
          action={
            <Button variant="brand" onClick={() => setAddOpen(true)}>
              Add Customer
            </Button>
          }
        />
      ) : (
        <div className="pos-data-list">
          {customers.map((c) => (
            <DataRow
              key={c.id}
              title={c.fullName}
              subtitle={c.phone || 'No phone recorded'}
              cells={[
                { label: 'Loyalty Points', value: `${c.loyaltyPoints} pts`, tabular: true },
                {
                  label: 'Joined',
                  value: new Date(c.createdAt).toLocaleDateString(),
                  tabular: true,
                },
              ]}
              trailing={
                <div className="app-actions-row">
                  <Button variant="secondary" onClick={() => void openHistory(c.id)}>
                    History
                  </Button>
                  {canRedact && (
                    <Button variant="danger" onClick={() => void handleRedact(c.id)}>
                      Delete PII
                    </Button>
                  )}
                </div>
              }
            />
          ))}
        </div>
      )}

      <Modal
        open={addOpen}
        onClose={() => setAddOpen(false)}
        title="Add Customer"
        footer={
          <>
            <Button variant="secondary" onClick={() => setAddOpen(false)}>
              Cancel
            </Button>
            <Button variant="accent" loading={saving} form="add-customer-form" type="submit">
              Save Customer
            </Button>
          </>
        }
      >
        <form
          id="add-customer-form"
          onSubmit={handleAdd}
          style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-4)' }}
        >
          <Input
            label="Full Name"
            value={fullName}
            onChange={(e) => setFullName(e.target.value)}
            required
          />
          <Input label="Phone Number" value={phone} onChange={(e) => setPhone(e.target.value)} />
        </form>
      </Modal>

      <Modal
        open={Boolean(history)}
        onClose={() => setHistory(null)}
        title={
          history
            ? `${history.customer.fullName} · ${history.customer.loyaltyPoints} pts`
            : 'History'
        }
      >
        {history && history.sales.length === 0 ? (
          <EmptyState
            mode="empty"
            title="No purchases yet"
            description="Linked sales will appear here."
          />
        ) : (
          <div className="pos-data-list">
            {history?.sales.map((s) => (
              <DataRow
                key={s.id}
                title={s.receiptNumber}
                subtitle={new Date(s.createdAt).toLocaleString()}
                cells={[
                  {
                    label: 'Total',
                    value: formatMoney(s.grandTotalMinor, s.currency),
                    tabular: true,
                  },
                ]}
              />
            ))}
          </div>
        )}
      </Modal>
    </>
  );
}
