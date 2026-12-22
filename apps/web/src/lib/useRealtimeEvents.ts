import { useEffect } from 'react';
import type { ShopRealtimeEvent } from '@pos/shared';
import { api } from './api';

const POLL_FALLBACK_MS = 20_000;

/**
 * Subscribes to live shop SSE events when online, automatically falling back
 * to periodic polling if EventSource disconnects or is unavailable.
 */
export function useRealtimeEvents(params: {
  shopId: string | null;
  accessToken: string | null;
  enabled: boolean;
  onRefresh: (event?: ShopRealtimeEvent) => void;
}): void {
  const { shopId, accessToken, enabled, onRefresh } = params;

  useEffect(() => {
    if (!enabled || !shopId || !accessToken) return;

    let pollTimer: number | undefined;
    let source: EventSource | null = null;

    const startPolling = () => {
      if (pollTimer !== undefined) return;
      pollTimer = window.setInterval(() => {
        onRefresh();
      }, POLL_FALLBACK_MS);
    };

    const stopPolling = () => {
      if (pollTimer !== undefined) {
        window.clearInterval(pollTimer);
        pollTimer = undefined;
      }
    };

    if (typeof EventSource !== 'undefined') {
      try {
        source = new EventSource(api.eventsStreamUrl(shopId, accessToken));
        source.onopen = () => {
          stopPolling();
        };
        source.onmessage = (msg) => {
          try {
            const evt = JSON.parse(msg.data) as ShopRealtimeEvent;
            onRefresh(evt);
          } catch {
            onRefresh();
          }
        };
        source.onerror = () => {
          startPolling();
        };
      } catch {
        startPolling();
      }
    } else {
      startPolling();
    }

    return () => {
      stopPolling();
      source?.close();
    };
  }, [shopId, accessToken, enabled, onRefresh]);
}
