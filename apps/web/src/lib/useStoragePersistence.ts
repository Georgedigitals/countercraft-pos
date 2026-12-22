import { useEffect, useState } from 'react';

export interface StorageHealth {
  persisted: boolean | null;
  lowStorageWarning: string | null;
  usagePercent: number | null;
}

const FIFTY_MB = 50 * 1024 * 1024;

/**
 * Requests navigator.storage.persist() and monitors quota to warn cashiers
 * early if device storage is running low.
 */
export function useStoragePersistence(): StorageHealth {
  const [health, setHealth] = useState<StorageHealth>({
    persisted: null,
    lowStorageWarning: null,
    usagePercent: null,
  });

  useEffect(() => {
    let active = true;
    async function checkStorage() {
      if (!navigator.storage) return;

      let persisted: boolean | null = null;
      try {
        if (navigator.storage.persisted) {
          persisted = await navigator.storage.persisted();
        }
        if (!persisted && navigator.storage.persist) {
          persisted = await navigator.storage.persist();
        }
      } catch {
        persisted = null;
      }

      let usagePercent: number | null = null;
      let lowStorageWarning: string | null = null;

      try {
        if (navigator.storage.estimate) {
          const est = await navigator.storage.estimate();
          const usage = est.usage ?? 0;
          const quota = est.quota ?? 0;
          if (quota > 0) {
            usagePercent = Math.round((usage / quota) * 100);
            const remaining = quota - usage;
            if (usagePercent >= 85 || remaining < FIFTY_MB) {
              lowStorageWarning = `Device storage is nearly full (${usagePercent}% used). Free up space so offline sales continue saving safely.`;
            }
          }
        }
      } catch {
        // Ignore estimate errors
      }

      if (active) {
        setHealth({ persisted, lowStorageWarning, usagePercent });
      }
    }

    void checkStorage();
    return () => {
      active = false;
    };
  }, []);

  return health;
}
