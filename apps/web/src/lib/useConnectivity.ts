import { useCallback, useEffect, useState } from 'react';
import type { ConnectionStatus } from '@pos/shared';

const API_BASE =
  (import.meta.env.VITE_API_BASE_URL as string | undefined)?.replace(/\/$/, '') ??
  (import.meta.env.PROD ? '' : 'http://localhost:3001');

const PING_INTERVAL_MS = 15_000;
const PING_TIMEOUT_MS = 3_000;

/**
 * Derives real server reachability via periodic lightweight /health pings
 * combined with browser online/offline events — never trusting navigator.onLine alone.
 */
export function useConnectivity(): {
  status: ConnectionStatus;
  isReachable: boolean;
  setOverrideStatus: (override: 'syncing' | 'sync_error' | null) => void;
  checkNow: () => Promise<boolean>;
} {
  const [reachable, setReachable] = useState<boolean>(navigator.onLine);
  const [override, setOverrideStatus] = useState<'syncing' | 'sync_error' | null>(null);

  const checkNow = useCallback(async (): Promise<boolean> => {
    if (!navigator.onLine) {
      setReachable(false);
      return false;
    }

    const controller = new AbortController();
    const timeoutId = window.setTimeout(() => controller.abort(), PING_TIMEOUT_MS);
    try {
      const res = await fetch(`${API_BASE}/health`, {
        method: 'GET',
        cache: 'no-store',
        signal: controller.signal,
      });
      const ok = res.ok;
      setReachable(ok);
      return ok;
    } catch {
      setReachable(false);
      return false;
    } finally {
      window.clearTimeout(timeoutId);
    }
  }, []);

  useEffect(() => {
    void checkNow();
    const intervalId = window.setInterval(() => void checkNow(), PING_INTERVAL_MS);

    const onOnline = () => void checkNow();
    const onOffline = () => setReachable(false);
    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        void checkNow();
      }
    };

    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    document.addEventListener('visibilitychange', onVisibility);

    return () => {
      window.clearInterval(intervalId);
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [checkNow]);

  const status: ConnectionStatus = override ?? (reachable ? 'online' : 'offline');
  return { status, isReachable: reachable, setOverrideStatus, checkNow };
}
