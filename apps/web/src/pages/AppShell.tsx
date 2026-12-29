import { useEffect, useState, type FormEvent } from 'react';
import {
  BarChart3,
  Boxes,
  Clock,
  Contact,
  CreditCard,
  LayoutDashboard,
  LogOut,
  Package,
  Palette,
  Plus,
  RefreshCw,
  Settings,
  ShieldCheck,
  ShoppingBag,
  Store,
  Tablet,
  Truck,
  Users,
} from 'lucide-react';
import { hasPermission, SUPPORTED_CURRENCIES, type CurrencyCode } from '@pos/shared';
import { Button, Input, Modal, Select, StatusBadge, Toast } from '../components/ui';
import { useAuth } from '../context/AuthContext';
import { api } from '../lib/api';
import { ShopSettingsPage } from './ShopSettingsPage';
import { StaffPage } from './StaffPage';
import { DevicesPage } from './DevicesPage';
import { CataloguePage } from './CataloguePage';
import { InventoryPage } from './InventoryPage';
import { SellPage } from './SellPage';
import { ShiftPage } from './ShiftPage';
import { SyncPage } from './SyncPage';
import { DashboardPage } from './DashboardPage';
import { ReportsPage } from './ReportsPage';
import { CustomersPage } from './CustomersPage';
import { AuditSafetyPage } from './AuditSafetyPage';
import { PurchasingPage } from './PurchasingPage';
import { BillingPage } from './BillingPage';
import { useStoragePersistence } from '../lib/useStoragePersistence';
import { usePwaUpdate } from '../lib/usePwaUpdate';
import { posDb } from '../db/posDb';
import { createApiSyncTransport, runSyncCycle } from '../sync/syncEngine';
import { flushAdminQueue } from '../db/localAdminQueue';
import './AppShell.css';

type TabId =
  | 'dashboard'
  | 'sell'
  | 'catalogue'
  | 'inventory'
  | 'purchasing'
  | 'shift'
  | 'sync'
  | 'reports'
  | 'customers'
  | 'audit'
  | 'settings'
  | 'staff'
  | 'devices'
  | 'billing';

export function AppShell({ onOpenStyleGuide }: { onOpenStyleGuide: () => void }) {
  const {
    user,
    shops,
    activeShop,
    billing,
    accessToken,
    connectionStatus,
    isReachable,
    isOfflineSession,
    registeredDevice,
    setSyncOverride,
    setActiveShopId,
    addLocalShop,
    logout,
  } = useAuth();

  const canManageSettings = user ? hasPermission(user.role, 'shop_settings:manage') : false;
  const canViewReports = user ? hasPermission(user.role, 'reports:read') : false;
  const canManageStock = user ? hasPermission(user.role, 'stock:manage') : false;
  const canManageStaff = user ? hasPermission(user.role, 'staff:manage') : false;
  const canManageDevices = user ? hasPermission(user.role, 'devices:manage') : false;
  const canManageShops = user ? hasPermission(user.role, 'shops:manage') : false;

  const allowedTabs = new Set<TabId>([
    'sell',
    'catalogue',
    'shift',
    'sync',
    'customers',
    ...(canViewReports ? (['dashboard', 'reports', 'audit'] as TabId[]) : []),
    ...(canManageStock ? (['inventory', 'purchasing'] as TabId[]) : []),
    ...(canManageSettings ? (['settings'] as TabId[]) : []),
    ...(canManageStaff ? (['staff'] as TabId[]) : []),
    ...(canManageDevices ? (['devices'] as TabId[]) : []),
    ...(user?.role === 'owner' ? (['billing'] as TabId[]) : []),
  ]);

  const tabStorageKey = `pos.activeTab.v1:${user?.id ?? 'anon'}`;

  const [tab, setTab] = useState<TabId>(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get('reference') || params.get('trxref')) return 'billing';
    try {
      const saved = localStorage.getItem(tabStorageKey) as TabId | null;
      if (saved && allowedTabs.has(saved)) return saved;
    } catch {
      // Ignore storage errors
    }
    return canViewReports ? 'dashboard' : 'sell';
  });

  useEffect(() => {
    if (!user) return;
    try {
      localStorage.setItem(tabStorageKey, tab);
    } catch {
      // Ignore storage errors
    }
  }, [tab, tabStorageKey, user]);
  const storageHealth = useStoragePersistence();
  const { updateAvailable, applyUpdate } = usePwaUpdate();

  // Auto-sync when server reachability transitions to online (independent of badge override)
  useEffect(() => {
    if (!isReachable || !accessToken || !activeShop) return;
    let active = true;
    const run = async () => {
      setSyncOverride('syncing');
      try {
        await flushAdminQueue(posDb, activeShop.id, accessToken);
        const res = await runSyncCycle({
          db: posDb,
          shopId: activeShop.id,
          deviceId: registeredDevice?.deviceId ?? null,
          transport: createApiSyncTransport(accessToken),
        });
        if (!active) return;
        setSyncOverride(res.failedBatchError ? 'sync_error' : null);
      } catch {
        if (active) setSyncOverride('sync_error');
      }
    };
    void run();
    return () => {
      active = false;
    };
  }, [isReachable, accessToken, activeShop, registeredDevice?.deviceId, setSyncOverride]);
  const [newShopOpen, setNewShopOpen] = useState(false);
  const [shopName, setShopName] = useState('');
  const [businessType, setBusinessType] = useState('General Retail');
  const [currency, setCurrency] = useState<CurrencyCode>('USD');
  const [creatingShop, setCreatingShop] = useState(false);
  const [shopError, setShopError] = useState<string | null>(null);

  if (!user) return null;

  const navItems: Array<{ id: TabId; label: string; icon: typeof ShoppingBag }> = [
    ...(canViewReports
      ? [{ id: 'dashboard' as const, label: 'Dashboard', icon: LayoutDashboard }]
      : []),
    { id: 'sell', label: 'Counter', icon: ShoppingBag },
    { id: 'catalogue', label: 'Catalogue', icon: Package },
    ...(canManageStock ? [{ id: 'inventory' as const, label: 'Stock', icon: Boxes }] : []),
    ...(canManageStock ? [{ id: 'purchasing' as const, label: 'Purchasing', icon: Truck }] : []),
    { id: 'shift', label: 'Shift', icon: Clock },
    { id: 'sync', label: 'Sync', icon: RefreshCw },
    ...(canViewReports ? [{ id: 'reports' as const, label: 'Reports', icon: BarChart3 }] : []),
    { id: 'customers', label: 'Customers', icon: Contact },
    ...(canViewReports
      ? [{ id: 'audit' as const, label: 'Audit & Safety', icon: ShieldCheck }]
      : []),
    ...(canManageSettings ? [{ id: 'settings' as const, label: 'Settings', icon: Settings }] : []),
    ...(canManageStaff ? [{ id: 'staff' as const, label: 'Staff', icon: Users }] : []),
    ...(canManageDevices ? [{ id: 'devices' as const, label: 'Devices', icon: Tablet }] : []),
    ...(user.role === 'owner'
      ? [{ id: 'billing' as const, label: 'Billing', icon: CreditCard }]
      : []),
  ];

  const isTrialExpired = billing?.subscriptionStatus === 'expired';
  const showTrialReminder =
    billing?.subscriptionStatus === 'trial' &&
    billing.daysRemaining !== null &&
    billing.daysRemaining <= 7;
  const expiredAllowedTab =
    tab === 'billing' || tab === 'reports' || tab === 'catalogue' || tab === 'sync';

  async function handleCreateShop(e: FormEvent) {
    e.preventDefault();
    if (!accessToken) return;
    setCreatingShop(true);
    setShopError(null);
    try {
      const { shop } = await api.createShop(accessToken, {
        name: shopName,
        businessType,
        currency,
      });
      addLocalShop(shop);
      setShopName('');
      setNewShopOpen(false);
    } catch (err) {
      setShopError(err instanceof Error ? err.message : 'Failed to create shop');
    } finally {
      setCreatingShop(false);
    }
  }

  return (
    <div className="app-shell">
      <header className="app-topbar">
        <div className="app-topbar__left">
          <div className="app-topbar__logo" aria-hidden="true">
            {activeShop?.logoUrl ? <img src={activeShop.logoUrl} alt="" /> : <Store size={22} />}
          </div>
          <div style={{ minWidth: 0 }}>
            <div className="app-topbar__title">{activeShop?.brandName ?? 'CounterCraft POS'}</div>
            <div className="app-topbar__sub">
              {user.fullName} · {user.role.toUpperCase()}
              {isOfflineSession ? ' (Offline Session)' : ''}
            </div>
          </div>
        </div>

        <div className="app-topbar__right">
          <StatusBadge connectionStatus={connectionStatus} />
          <Button
            variant="ghost"
            size="icon"
            onClick={() => void logout()}
            aria-label="Sign out"
            style={{ color: 'var(--color-brand-primary-ink)' }}
          >
            <LogOut size={20} aria-hidden="true" />
          </Button>
        </div>
      </header>

      <div className="app-body">
        <nav className="app-rail" aria-label="Main navigation">
          {canManageShops && shops.length > 0 && (
            <div
              style={{
                paddingBottom: 'var(--space-3)',
                borderBottom: '1.5px solid var(--color-border)',
              }}
            >
              <Select
                label="Active Shop"
                value={activeShop?.id ?? ''}
                onChange={(e) => setActiveShopId(e.target.value)}
                options={shops.map((s) => ({ value: s.id, label: s.name }))}
              />
              <Button
                variant="secondary"
                fullWidth
                leftIcon={<Plus size={16} />}
                onClick={() => setNewShopOpen(true)}
                style={{ marginTop: 'var(--space-2)' }}
              >
                Add Shop
              </Button>
            </div>
          )}

          {navItems.map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.id}
                type="button"
                className={`app-rail__btn ${tab === item.id ? 'app-rail__btn--active' : ''}`}
                onClick={() => setTab(item.id)}
              >
                <Icon size={18} aria-hidden="true" />
                {item.label}
              </button>
            );
          })}

          <div style={{ marginTop: 'auto', paddingTop: 'var(--space-4)' }}>
            <button type="button" className="app-rail__btn" onClick={onOpenStyleGuide}>
              <Palette size={18} aria-hidden="true" />
              Style Guide
            </button>
          </div>
        </nav>

        <main className="app-main">
          {updateAvailable && (
            <Toast
              tone="info"
              title="App update ready"
              description="A newer version is cached. Reload when convenient — your local sales and outbox remain safe."
              onDismiss={() => void applyUpdate()}
            />
          )}
          {storageHealth.lowStorageWarning && (
            <Toast
              tone="warning"
              title="Low device storage"
              description={storageHealth.lowStorageWarning}
            />
          )}
          {showTrialReminder && user.role === 'owner' && tab !== 'billing' && (
            <Toast
              tone="warning"
              title={`Free trial ends in ${billing!.daysRemaining} day(s)`}
              description="Upgrade with Paystack in Billing to keep your store running without interruption."
              onDismiss={() => setTab('billing')}
            />
          )}
          {isTrialExpired && !expiredAllowedTab ? (
            <div className="app-card" style={{ maxWidth: '38rem', margin: 'var(--space-6) auto' }}>
              <StatusBadge tone="danger" label="21-DAY FREE TRIAL ENDED" />
              <h2 className="font-display" style={{ fontSize: 'var(--text-2xl)', margin: 0 }}>
                Subscribe to unlock your store
              </h2>
              <p className="app-page-sub" style={{ margin: 0 }}>
                Your sales history, products, and reports are completely safe — nothing was deleted.
                Choose a plan and pay securely with Paystack to continue ringing up sales, or open
                Reports to export your CSV anytime.
              </p>
              <div className="app-actions-row">
                {user.role === 'owner' && (
                  <Button
                    variant="brand"
                    leftIcon={<CreditCard size={16} />}
                    onClick={() => setTab('billing')}
                  >
                    Open Billing &amp; Paystack
                  </Button>
                )}
                {canViewReports && (
                  <Button variant="secondary" onClick={() => setTab('reports')}>
                    Export Reports (CSV)
                  </Button>
                )}
              </div>
            </div>
          ) : (
            <>
              {tab === 'dashboard' && canViewReports && (
                <DashboardPage onNavigate={(next) => setTab(next)} />
              )}
              {tab === 'sell' && <SellPage />}
              {tab === 'shift' && <ShiftPage />}
              {tab === 'sync' && <SyncPage />}
              {tab === 'reports' && canViewReports && <ReportsPage />}
              {tab === 'customers' && <CustomersPage />}
              {tab === 'audit' && canViewReports && <AuditSafetyPage />}

              {tab === 'catalogue' && <CataloguePage />}
              {tab === 'inventory' && canManageStock && <InventoryPage />}
              {tab === 'purchasing' && canManageStock && <PurchasingPage />}
              {tab === 'settings' && canManageSettings && <ShopSettingsPage />}
              {tab === 'staff' && canManageStaff && <StaffPage />}
              {tab === 'devices' && canManageDevices && <DevicesPage />}
              {tab === 'billing' && user.role === 'owner' && <BillingPage />}
            </>
          )}
        </main>
      </div>

      <nav className="app-bottom-nav" aria-label="Mobile navigation">
        {navItems.map((item) => {
          const Icon = item.icon;
          return (
            <button
              key={item.id}
              type="button"
              className={`app-bottom-nav__btn ${tab === item.id ? 'app-bottom-nav__btn--active' : ''}`}
              onClick={() => setTab(item.id)}
            >
              <Icon size={20} aria-hidden="true" />
              {item.label}
            </button>
          );
        })}
      </nav>

      <Modal
        open={newShopOpen}
        onClose={() => setNewShopOpen(false)}
        title="Add New Shop"
        footer={
          <>
            <Button variant="secondary" onClick={() => setNewShopOpen(false)}>
              Cancel
            </Button>
            <Button variant="accent" loading={creatingShop} form="create-shop-form" type="submit">
              Create Shop
            </Button>
          </>
        }
      >
        <form
          id="create-shop-form"
          onSubmit={handleCreateShop}
          style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-4)' }}
        >
          {shopError && <Toast tone="error" title="Error" description={shopError} />}
          <Input
            label="Shop Name"
            value={shopName}
            onChange={(e) => setShopName(e.target.value)}
            required
          />
          <Input
            label="Business Type"
            value={businessType}
            onChange={(e) => setBusinessType(e.target.value)}
            required
          />
          <Select
            label="Currency"
            value={currency}
            onChange={(e) => setCurrency(e.target.value as CurrencyCode)}
            options={SUPPORTED_CURRENCIES.map((c) => ({
              value: c.code,
              label: `${c.code} (${c.symbol}) — ${c.name}`,
            }))}
          />
        </form>
      </Modal>
    </div>
  );
}
