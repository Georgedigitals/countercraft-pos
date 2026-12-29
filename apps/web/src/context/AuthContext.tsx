import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import {
  getPermissionsForRole,
  type AuthUserDto,
  type BillingStatusDto,
  type ConnectionStatus,
  type ShopSettingsDto,
} from '@pos/shared';
import { api, ApiError, setApiTokenRefresher } from '../lib/api';
import {
  clearRegisteredDevice,
  loadCachedShop,
  loadOfflineBundle,
  loadRegisteredDevice,
  matchOfflineCashierPin,
  saveOfflineBundle,
  saveRegisteredDevice,
  type LocalRegisteredDevice,
} from '../lib/offline-auth';
import { applyBrandTheme } from '../lib/theme';
import { useConnectivity } from '../lib/useConnectivity';
import { posDb } from '../db/posDb';

const REFRESH_TOKEN_KEY = 'pos.refreshToken.v1';
const OFFLINE_SESSION_KEY = 'pos.offlineCashierSession.v1';

interface OfflineSessionMarker {
  deviceId: string;
  cashierUserId: string;
}

function saveOfflineSession(deviceId: string, cashierUserId: string): void {
  try {
    sessionStorage.setItem(OFFLINE_SESSION_KEY, JSON.stringify({ deviceId, cashierUserId }));
  } catch {
    // Keep the current login if session storage is unavailable.
  }
}

function clearOfflineSession(): void {
  try {
    sessionStorage.removeItem(OFFLINE_SESSION_KEY);
  } catch {
    // Ignore unavailable session storage.
  }
}

function loadOfflineSession(
  bundle: ReturnType<typeof loadOfflineBundle>,
): OfflineSessionMarker | null {
  if (!bundle || new Date(bundle.expiresAt).getTime() <= Date.now()) return null;
  const device = loadRegisteredDevice();
  if (!device || device.shopId !== bundle.shopId) return null;
  try {
    const raw = sessionStorage.getItem(OFFLINE_SESSION_KEY);
    if (!raw) return null;
    const marker = JSON.parse(raw) as OfflineSessionMarker;
    if (marker.deviceId !== device.deviceId) return null;
    if (!bundle.cashiers.some((cashier) => cashier.userId === marker.cashierUserId)) return null;
    return marker;
  } catch {
    return null;
  }
}

interface AuthContextValue {
  loading: boolean;
  initialized: boolean | null;
  connectionStatus: ConnectionStatus;
  isReachable: boolean;
  accessToken: string | null;
  user: AuthUserDto | null;
  shops: ShopSettingsDto[];
  activeShop: ShopSettingsDto | null;
  billing: BillingStatusDto | null;
  isOfflineSession: boolean;
  registeredDevice: LocalRegisteredDevice | null;
  setSyncOverride: (override: 'syncing' | 'sync_error' | null) => void;
  setActiveShopId: (shopId: string) => void;
  setup: (payload: Record<string, unknown>) => Promise<void>;
  registerTrial: (payload: Record<string, unknown>) => Promise<void>;
  loginWithEmail: (email: string, password: string) => Promise<void>;
  loginWithPin: (pin: string) => Promise<void>;
  logout: () => Promise<void>;
  updateLocalShop: (updated: ShopSettingsDto) => void;
  addLocalShop: (created: ShopSettingsDto) => void;
  setBilling: (next: BillingStatusDto | null) => void;
  refreshBilling: () => Promise<void>;
  setLocalRegisteredDevice: (device: LocalRegisteredDevice | null) => Promise<void>;
  syncOfflineCashierBundle: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [loading, setLoading] = useState(true);
  const [initialized, setInitialized] = useState<boolean | null>(null);
  const {
    status: connectionStatus,
    isReachable,
    setOverrideStatus: setSyncOverride,
  } = useConnectivity();
  const [accessToken, setAccessToken] = useState<string | null>(null);
  const [user, setUser] = useState<AuthUserDto | null>(null);
  const [shops, setShops] = useState<ShopSettingsDto[]>([]);
  const [activeShopId, setActiveShopId] = useState<string | null>(null);
  const [billing, setBilling] = useState<BillingStatusDto | null>(null);
  const [isOfflineSession, setIsOfflineSession] = useState(false);
  const [registeredDevice, setRegisteredDeviceState] = useState<LocalRegisteredDevice | null>(() =>
    loadRegisteredDevice(),
  );

  const activeShop = useMemo(() => {
    if (shops.length === 0) return null;
    return shops.find((s) => s.id === activeShopId) ?? shops[0] ?? null;
  }, [shops, activeShopId]);

  useEffect(() => {
    applyBrandTheme(activeShop?.brandPrimaryColor);
    if (activeShop) {
      void posDb.settings.put(activeShop).catch(() => undefined);
    }
  }, [activeShop]);

  const syncOfflineCashierBundle = useCallback(async () => {
    const dev = loadRegisteredDevice();
    if (!dev) return;
    try {
      const bundle = await api.offlineCacheBundle(dev.deviceId, dev.deviceSecret);
      const matchingShop = shops.find((s) => s.id === dev.shopId) ?? loadCachedShop() ?? undefined;
      saveOfflineBundle(bundle, matchingShop);
      await posDb.usersCache.put({ ...bundle, id: dev.shopId }).catch(() => undefined);
    } catch {
      // Keep existing cached bundle if offline
    }
  }, [shops]);

  const applySession = useCallback(
    (session: {
      accessToken: string;
      refreshToken: string;
      user: AuthUserDto;
      shops: ShopSettingsDto[];
      billing?: BillingStatusDto;
    }) => {
      clearOfflineSession();
      const device = loadRegisteredDevice();
      const bundle = loadOfflineBundle();
      if (
        session.user.role === 'cashier' &&
        device &&
        bundle &&
        device.shopId === session.user.shopId &&
        bundle.shopId === device.shopId &&
        new Date(bundle.expiresAt).getTime() > Date.now() &&
        bundle.cashiers.some((cashier) => cashier.userId === session.user.id)
      ) {
        saveOfflineSession(device.deviceId, session.user.id);
      }
      localStorage.setItem(REFRESH_TOKEN_KEY, session.refreshToken);
      setAccessToken(session.accessToken);
      setUser(session.user);
      setShops(session.shops);
      setActiveShopId((prev) => prev ?? session.user.shopId ?? session.shops[0]?.id ?? null);
      if (session.billing) {
        setBilling(session.billing);
      }
      setIsOfflineSession(false);
      setInitialized(true);
    },
    [],
  );

  useEffect(() => {
    let active = true;
    async function bootstrap() {
      try {
        const status = await api.bootstrapStatus();
        if (!active) return;
        setInitialized(status.initialized);

        const savedRefresh = localStorage.getItem(REFRESH_TOKEN_KEY);
        if (savedRefresh && status.initialized) {
          try {
            const refreshed = await api.refresh(savedRefresh);
            if (!active) return;
            applySession(refreshed);
          } catch {
            localStorage.removeItem(REFRESH_TOKEN_KEY);
          }
        }
      } catch (err) {
        if (!active) return;
        if (err instanceof ApiError && err.code === 'network') {
          // If a registered device + offline cache exists, allow offline PIN screen
          const bundle = loadOfflineBundle();
          setInitialized(bundle ? true : null);
          const offlineSession = loadOfflineSession(bundle);
          const cashier = bundle?.cashiers.find(
            (entry) => entry.userId === offlineSession?.cashierUserId,
          );
          if (bundle && offlineSession && cashier) {
            const cachedShop = loadCachedShop();
            setUser({
              id: cashier.userId,
              organisationId: cachedShop?.organisationId ?? 'offline',
              shopId: bundle.shopId,
              role: 'cashier',
              fullName: cashier.fullName,
              email: null,
              status: 'active',
              permissions: getPermissionsForRole('cashier'),
            });
            setShops(cachedShop ? [cachedShop] : []);
            setActiveShopId(bundle.shopId);
            setAccessToken(null);
            setIsOfflineSession(true);
          }
        }
      } finally {
        if (active) setLoading(false);
      }
    }
    void bootstrap();
    return () => {
      active = false;
    };
  }, [applySession]);

  // Register automatic 401 single-flight token refresher & proactive 10-minute refresh timer
  useEffect(() => {
    const refreshNow = async (): Promise<string | null> => {
      const savedRefresh = localStorage.getItem(REFRESH_TOKEN_KEY);
      if (!savedRefresh) return null;
      try {
        const refreshed = await api.refresh(savedRefresh);
        applySession(refreshed);
        return refreshed.accessToken;
      } catch {
        return null;
      }
    };

    setApiTokenRefresher(refreshNow);

    if (!accessToken || isOfflineSession) {
      return () => setApiTokenRefresher(null);
    }

    const timer = window.setInterval(() => {
      if (isReachable) {
        void refreshNow();
      }
    }, 10 * 60 * 1000);

    return () => {
      window.clearInterval(timer);
      setApiTokenRefresher(null);
    };
  }, [accessToken, isOfflineSession, isReachable, applySession]);

  const setup = useCallback(
    async (payload: Record<string, unknown>) => {
      const session = await api.setup(payload);
      applySession(session);
    },
    [applySession],
  );

  const registerTrial = useCallback(
    async (payload: Record<string, unknown>) => {
      const session = await api.registerTrial(payload);
      applySession(session);
    },
    [applySession],
  );

  const refreshBilling = useCallback(async () => {
    if (!accessToken) return;
    try {
      const res = await api.getBillingStatus(accessToken);
      setBilling(res.billing);
    } catch {
      // Ignore if offline
    }
  }, [accessToken]);

  const loginWithEmail = useCallback(
    async (email: string, password: string) => {
      const session = await api.login({ email, password });
      applySession(session);
    },
    [applySession],
  );

  const loginWithPin = useCallback(
    async (pin: string) => {
      const dev = loadRegisteredDevice();
      if (!dev) {
        throw new Error('This device is not registered. Ask a manager to register it first.');
      }

      try {
        const session = await api.pinLogin({
          deviceId: dev.deviceId,
          deviceSecret: dev.deviceSecret,
          pin,
        });
        applySession(session);
        const shop = session.shops.find((s) => s.id === dev.shopId) ?? session.shops[0];
        const bundle = await api.offlineCacheBundle(dev.deviceId, dev.deviceSecret);
        saveOfflineBundle(bundle, shop);
        await posDb.usersCache.put({ ...bundle, id: dev.shopId }).catch(() => undefined);
      } catch (err) {
        if (err instanceof ApiError && err.code === 'network') {
          const bundle =
            loadOfflineBundle() ?? (await posDb.usersCache.get(dev.shopId).catch(() => undefined));
          if (!bundle) {
            throw new Error(
              'Offline login unavailable: no cached cashier credentials on this device yet.',
            );
          }
          const matched = await matchOfflineCashierPin(pin, bundle);
          if (!matched.ok) {
            if (matched.reason === 'expired') {
              throw new Error(
                'Offline session window has expired. Connect to the internet to refresh credentials.',
              );
            }
            throw new Error('Invalid PIN');
          }
          const cachedShop = loadCachedShop();
          setUser({
            id: matched.cashier.userId,
            organisationId: cachedShop?.organisationId ?? 'offline',
            shopId: bundle.shopId,
            role: 'cashier',
            fullName: matched.cashier.fullName,
            email: null,
            status: 'active',
            permissions: getPermissionsForRole('cashier'),
          });
          setShops(cachedShop ? [cachedShop] : []);
          setActiveShopId(bundle.shopId);
          setAccessToken(null);
          setIsOfflineSession(true);
          saveOfflineSession(dev.deviceId, matched.cashier.userId);
          return;
        }
        throw err;
      }
    },
    [applySession],
  );

  const logout = useCallback(async () => {
    clearOfflineSession();
    const savedRefresh = localStorage.getItem(REFRESH_TOKEN_KEY);
    localStorage.removeItem(REFRESH_TOKEN_KEY);
    setAccessToken(null);
    setUser(null);
    setShops([]);
    setBilling(null);
    setIsOfflineSession(false);
    if (savedRefresh) {
      try {
        await api.logout(savedRefresh);
      } catch {
        // Ignore network failure on logout
      }
    }
  }, []);

  const updateLocalShop = useCallback((updated: ShopSettingsDto) => {
    setShops((prev) => prev.map((s) => (s.id === updated.id ? updated : s)));
  }, []);

  const addLocalShop = useCallback((created: ShopSettingsDto) => {
    setShops((prev) => [...prev, created]);
    setActiveShopId(created.id);
  }, []);

  const setLocalRegisteredDevice = useCallback(
    async (device: LocalRegisteredDevice | null) => {
      if (!device) {
        clearRegisteredDevice();
        setRegisteredDeviceState(null);
        return;
      }
      saveRegisteredDevice(device);
      setRegisteredDeviceState(device);
      try {
        const bundle = await api.offlineCacheBundle(device.deviceId, device.deviceSecret);
        const shop = shops.find((s) => s.id === device.shopId);
        saveOfflineBundle(bundle, shop);
      } catch {
        // Ignore if offline
      }
    },
    [shops],
  );

  return (
    <AuthContext.Provider
      value={{
        loading,
        initialized,
        connectionStatus,
        isReachable,
        accessToken,
        user,
        shops,
        activeShop,
        billing,
        isOfflineSession,
        registeredDevice,
        setSyncOverride,
        setActiveShopId,
        setup,
        registerTrial,
        loginWithEmail,
        loginWithPin,
        logout,
        updateLocalShop,
        addLocalShop,
        setBilling,
        refreshBilling,
        setLocalRegisteredDevice,
        syncOfflineCashierBundle,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
