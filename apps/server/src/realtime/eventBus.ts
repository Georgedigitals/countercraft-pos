import type { ShopRealtimeEvent } from '@pos/shared';

type Listener = (event: ShopRealtimeEvent) => void;

class ShopEventBus {
  private listeners = new Map<string, Set<Listener>>();

  subscribe(shopId: string, listener: Listener): () => void {
    let set = this.listeners.get(shopId);
    if (!set) {
      set = new Set();
      this.listeners.set(shopId, set);
    }
    set.add(listener);
    return () => {
      set?.delete(listener);
      if (set && set.size === 0) {
        this.listeners.delete(shopId);
      }
    };
  }

  publish(event: ShopRealtimeEvent): void {
    const set = this.listeners.get(event.shopId);
    if (!set) return;
    for (const listener of set) {
      try {
        listener(event);
      } catch {
        // Ignore disconnected listener errors
      }
    }
  }
}

export const shopEventBus = new ShopEventBus();
