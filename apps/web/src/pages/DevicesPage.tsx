import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Tablet } from 'lucide-react';
import type { RegisteredDeviceDto } from '@pos/shared';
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
import { useAuth } from '../context/AuthContext';
import { api } from '../lib/api';

export function DevicesPage() {
  const { activeShop, accessToken, connectionStatus, registeredDevice, setLocalRegisteredDevice } =
    useAuth();
  const [devices, setDevices] = useState<RegisteredDeviceDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [modalOpen, setModalOpen] = useState(false);

  const [name, setName] = useState('Counter Terminal 1');
  const [deviceCode, setDeviceCode] = useState('D1');
  const [submitting, setSubmitting] = useState(false);

  const loadDevices = useCallback(async () => {
    if (!activeShop || !accessToken) return;
    setLoading(true);
    setError(null);
    try {
      const res = await api.listDevices(accessToken, activeShop.id);
      setDevices(res.devices);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load devices');
    } finally {
      setLoading(false);
    }
  }, [activeShop, accessToken]);

  useEffect(() => {
    void loadDevices();
  }, [loadDevices]);

  async function handleRegister(e: FormEvent) {
    e.preventDefault();
    if (!activeShop || !accessToken) return;
    setSubmitting(true);
    setError(null);
    try {
      const { device, deviceSecret } = await api.registerDevice(accessToken, activeShop.id, {
        name,
        deviceCode,
      });
      await setLocalRegisteredDevice({
        deviceId: device.id,
        deviceSecret,
        deviceCode: device.deviceCode,
        deviceName: device.name,
        shopId: device.shopId,
      });
      setModalOpen(false);
      await loadDevices();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to register device');
    } finally {
      setSubmitting(false);
    }
  }

  async function revokeDevice(dev: RegisteredDeviceDto) {
    if (!activeShop || !accessToken) return;
    setError(null);
    try {
      await api.updateDevice(accessToken, activeShop.id, dev.id, { status: 'revoked' });
      if (registeredDevice?.deviceId === dev.id) {
        await setLocalRegisteredDevice(null);
      }
      await loadDevices();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to revoke device');
    }
  }

  async function restoreDevice(dev: RegisteredDeviceDto) {
    if (!activeShop || !accessToken) return;
    setError(null);
    try {
      const { device, deviceSecret } = await api.updateDevice(accessToken, activeShop.id, dev.id, {
        status: 'active',
      });
      if (deviceSecret) {
        await setLocalRegisteredDevice({
          deviceId: device.id,
          deviceSecret,
          deviceCode: device.deviceCode,
          deviceName: device.name,
          shopId: device.shopId,
        });
      }
      await loadDevices();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to restore device');
    }
  }

  function openRegisterModal() {
    const usedCodes = new Set(devices.map((d) => d.deviceCode.toUpperCase()));
    let n = 1;
    while (usedCodes.has(`D${n}`)) n += 1;
    setDeviceCode(`D${n}`);
    setName(`Counter Terminal ${n}`);
    setError(null);
    setModalOpen(true);
  }

  if (connectionStatus === 'offline') {
    return (
      <EmptyState
        mode="offline"
        title="Offline — Device registration unavailable"
        description="Connect to the shop server to register or revoke counter terminals."
      />
    );
  }

  return (
    <>
      <div className="app-page-head">
        <div>
          <h1 className="app-page-title">Registered Devices</h1>
          <p className="app-page-sub">
            Cashier PIN login only works on active devices registered by a manager or owner.
          </p>
        </div>
        <Button variant="accent" leftIcon={<Tablet size={18} />} onClick={openRegisterModal}>
          Register This Device
        </Button>
      </div>

      {registeredDevice && (
        <Toast
          tone="info"
          title={`This browser is registered as ${registeredDevice.deviceCode}`}
          description={`Device "${registeredDevice.deviceName}" has cached hashed cashier PINs ready for offline unlock.`}
        />
      )}

      {error && (
        <Toast
          tone="error"
          title="Device error"
          description={error}
          onDismiss={() => setError(null)}
        />
      )}

      {loading ? (
        <SkeletonLoader variant="row" count={2} label="Loading registered devices" />
      ) : devices.length === 0 ? (
        <EmptyState
          mode="empty"
          title="No devices registered yet"
          description="Register this counter phone or tablet so cashiers can sign in with their PIN."
          action={
            <Button variant="brand" onClick={openRegisterModal}>
              Register This Device
            </Button>
          }
        />
      ) : (
        <div className="pos-data-list">
          {devices.map((dev) => (
            <DataRow
              key={dev.id}
              title={`${dev.name} (${dev.deviceCode})`}
              subtitle={
                dev.lastSeenAt
                  ? `Last active ${new Date(dev.lastSeenAt).toLocaleString()}`
                  : 'Never used yet'
              }
              cells={[
                { label: 'Code', value: dev.deviceCode, tabular: true },
                {
                  label: 'This Browser',
                  value: registeredDevice?.deviceId === dev.id ? 'Yes' : 'No',
                },
                {
                  label: 'Status',
                  value: (
                    <StatusBadge
                      tone={dev.status === 'active' ? 'success' : 'danger'}
                      label={dev.status.toUpperCase()}
                    />
                  ),
                },
              ]}
              trailing={
                dev.status === 'active' ? (
                  <Button variant="danger" onClick={() => revokeDevice(dev)}>
                    Revoke
                  </Button>
                ) : (
                  <Button variant="brand" onClick={() => restoreDevice(dev)}>
                    Restore
                  </Button>
                )
              }
            />
          ))}
        </div>
      )}

      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title="Register This Device"
        footer={
          <>
            <Button variant="secondary" onClick={() => setModalOpen(false)}>
              Cancel
            </Button>
            <Button variant="accent" loading={submitting} form="register-device-form" type="submit">
              Register Terminal
            </Button>
          </>
        }
      >
        <form
          id="register-device-form"
          onSubmit={handleRegister}
          style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-4)' }}
        >
          <Input
            label="Device Name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            required
          />
          <Input
            label="Short Device Code"
            value={deviceCode}
            onChange={(e) => setDeviceCode(e.target.value.toUpperCase())}
            helperText="Used on receipt numbers (e.g. D1, D2, COUNTER1)."
            required
          />
        </form>
      </Modal>
    </>
  );
}
