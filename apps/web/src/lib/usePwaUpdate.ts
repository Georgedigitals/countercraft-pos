import { useEffect, useRef, useState } from 'react';
import { registerSW } from 'virtual:pwa-register';

/**
 * Registers the Workbox service worker safely using prompt mode so an incoming
 * app version never interrupts a cashier mid-sale or breaks existing IndexedDB queues.
 */
export function usePwaUpdate(): {
  updateAvailable: boolean;
  applyUpdate: () => Promise<void>;
} {
  const [updateAvailable, setUpdateAvailable] = useState(false);
  const updateSwRef = useRef<((reloadPage?: boolean) => Promise<void>) | null>(null);

  useEffect(() => {
    try {
      const updateSW = registerSW({
        onNeedRefresh() {
          setUpdateAvailable(true);
        },
        onOfflineReady() {
          // App shell precached and ready for cold-start airplane mode
        },
      });
      updateSwRef.current = updateSW;
    } catch {
      // Service worker unavailable in non-secure / unsupported test contexts
    }
  }, []);

  return {
    updateAvailable,
    applyUpdate: async () => {
      if (updateSwRef.current) {
        await updateSwRef.current(true);
      } else {
        window.location.reload();
      }
    },
  };
}
