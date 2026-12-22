import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { RefreshCw, UserPlus } from 'lucide-react';
import type { StaffMemberDto } from '@pos/shared';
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

export function StaffPage() {
  const { activeShop, accessToken, user, connectionStatus, syncOfflineCashierBundle } = useAuth();
  const [staff, setStaff] = useState<StaffMemberDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [modalOpen, setModalOpen] = useState(false);

  // Add staff form
  const [fullName, setFullName] = useState('');
  const [role, setRole] = useState<'cashier' | 'manager'>('cashier');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [pin, setPin] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const loadStaff = useCallback(async () => {
    if (!activeShop || !accessToken) return;
    setLoading(true);
    setError(null);
    try {
      const res = await api.listStaff(accessToken, activeShop.id);
      setStaff(res.staff);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load staff');
    } finally {
      setLoading(false);
    }
  }, [activeShop, accessToken]);

  useEffect(() => {
    void loadStaff();
  }, [loadStaff]);

  async function handleCreate(e: FormEvent) {
    e.preventDefault();
    if (!activeShop || !accessToken) return;
    setSubmitting(true);
    setError(null);
    try {
      await api.createStaff(accessToken, activeShop.id, {
        fullName,
        role,
        ...(role === 'manager' ? { email, password } : { pin }),
      });
      setModalOpen(false);
      setFullName('');
      setEmail('');
      setPassword('');
      setPin('');
      await loadStaff();
      await syncOfflineCashierBundle();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not add staff member');
    } finally {
      setSubmitting(false);
    }
  }

  async function toggleStatus(member: StaffMemberDto) {
    if (!activeShop || !accessToken) return;
    const nextStatus = member.status === 'active' ? 'inactive' : 'active';
    try {
      await api.updateStaff(accessToken, activeShop.id, member.id, { status: nextStatus });
      await loadStaff();
      await syncOfflineCashierBundle();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update staff status');
    }
  }

  if (connectionStatus === 'offline') {
    return (
      <EmptyState
        mode="offline"
        title="Offline — Staff management unavailable"
        description="Connect to the shop server to view or modify staff accounts and PINs."
      />
    );
  }

  return (
    <>
      <div className="app-page-head">
        <div>
          <h1 className="app-page-title">Staff &amp; Roles</h1>
          <p className="app-page-sub">
            Cashiers sign in with a 4–6 digit PIN on registered devices. Accounts are deactivated,
            never hard-deleted.
          </p>
        </div>
        <Button
          variant="accent"
          leftIcon={<UserPlus size={18} />}
          onClick={() => setModalOpen(true)}
        >
          Add Staff Member
        </Button>
      </div>

      {error && (
        <Toast
          tone="error"
          title="Staff error"
          description={error}
          onDismiss={() => setError(null)}
        />
      )}

      {loading ? (
        <SkeletonLoader variant="row" count={3} label="Loading staff list" />
      ) : staff.length === 0 ? (
        <EmptyState
          mode="empty"
          title="No staff yet"
          description="Add a cashier with a PIN or a shop manager."
          action={
            <Button variant="brand" onClick={() => setModalOpen(true)}>
              Add Staff Member
            </Button>
          }
        />
      ) : (
        <div className="pos-data-list">
          {staff.map((member) => (
            <DataRow
              key={member.id}
              title={member.fullName}
              subtitle={member.email ?? 'PIN Counter Login'}
              cells={[
                { label: 'Role', value: member.role.toUpperCase() },
                {
                  label: 'Auth',
                  value:
                    member.role === 'cashier'
                      ? member.hasPin
                        ? 'PIN Set'
                        : 'No PIN'
                      : 'Email + Password',
                },
                {
                  label: 'Status',
                  value: (
                    <StatusBadge
                      tone={member.status === 'active' ? 'success' : 'neutral'}
                      label={member.status.toUpperCase()}
                    />
                  ),
                },
              ]}
              trailing={
                member.role !== 'owner' && (user?.role === 'owner' || member.role === 'cashier') ? (
                  <Button
                    variant={member.status === 'active' ? 'danger' : 'secondary'}
                    onClick={() => toggleStatus(member)}
                  >
                    {member.status === 'active' ? 'Deactivate' : 'Reactivate'}
                  </Button>
                ) : null
              }
            />
          ))}
        </div>
      )}

      {!loading && error && (
        <Button variant="secondary" leftIcon={<RefreshCw size={16} />} onClick={() => loadStaff()}>
          Retry
        </Button>
      )}

      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title="Add Staff Member"
        footer={
          <>
            <Button variant="secondary" onClick={() => setModalOpen(false)}>
              Cancel
            </Button>
            <Button variant="accent" loading={submitting} form="add-staff-form" type="submit">
              Create Account
            </Button>
          </>
        }
      >
        <form
          id="add-staff-form"
          onSubmit={handleCreate}
          style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-4)' }}
        >
          <Input
            label="Full Name"
            value={fullName}
            onChange={(e) => setFullName(e.target.value)}
            required
          />
          <Select
            label="Role"
            value={role}
            onChange={(e) => setRole(e.target.value as 'cashier' | 'manager')}
            options={[
              { value: 'cashier', label: 'Cashier (4–6 digit PIN)' },
              ...(user?.role === 'owner'
                ? [{ value: 'manager', label: 'Manager (Email + Password)' }]
                : []),
            ]}
          />
          {role === 'cashier' ? (
            <Input
              label="Cashier PIN (4–6 digits)"
              inputMode="numeric"
              tabular
              value={pin}
              onChange={(e) => setPin(e.target.value.replace(/\D/g, '').slice(0, 6))}
              minLength={4}
              maxLength={6}
              required
            />
          ) : (
            <>
              <Input
                label="Manager Email"
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
              />
              <Input
                label="Temporary Password"
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                minLength={8}
                required
              />
            </>
          )}
        </form>
      </Modal>
    </>
  );
}
