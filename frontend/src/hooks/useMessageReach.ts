import { useCallback, useEffect, useSyncExternalStore } from 'react';

import { api } from '../api';
import type { MessageReach } from '../types';

/** Seconds after sending at which the reach of a message is looked up again. */
const POLL_AGES = [10, 30, 90, 300];
const BATCH_DELAY_MS = 50;
const MAX_BATCH = 100;

// Shared by every mounted message so that lookups are batched and scrolling a
// message out of view and back does not repeat them.
const results = new Map<number, { reach: MessageReach; age: number }>();
const listeners = new Map<number, Set<() => void>>();
const queued = new Map<number, number>();
const inFlight = new Set<number>();
let batchTimer: ReturnType<typeof setTimeout> | null = null;

function ageOf(sentAt: number): number {
  return Date.now() / 1000 - sentAt;
}

async function fetchBatch(batch: [id: number, sentAt: number][]) {
  const ages = new Map(batch.map(([id, sentAt]) => [id, ageOf(sentAt)]));
  batch.forEach(([id]) => inFlight.add(id));
  try {
    const response = await api.getNetworkReach([...ages.keys()]);
    for (const reach of response.results) {
      // When the analyzer failed, zero observers means "unknown", not "none"
      if (response.error && reach.observer_count === 0) continue;
      results.set(reach.message_id, { reach, age: ages.get(reach.message_id) ?? 0 });
      listeners.get(reach.message_id)?.forEach((listener) => listener());
    }
  } catch (err) {
    console.debug('Network reach lookup failed:', err);
  } finally {
    batch.forEach(([id]) => inFlight.delete(id));
  }
}

function enqueue(messageId: number, sentAt: number) {
  if (inFlight.has(messageId)) return;
  queued.set(messageId, sentAt);
  batchTimer ??= setTimeout(() => {
    batchTimer = null;
    const batch = [...queued];
    queued.clear();
    for (let i = 0; i < batch.length; i += MAX_BATCH) {
      void fetchBatch(batch.slice(i, i + MAX_BATCH));
    }
  }, BATCH_DELAY_MS);
}

/**
 * How far a sent message got, according to the network. Recent messages are
 * looked up again at POLL_AGES; older ones only once.
 */
export function useMessageReach(
  messageId: number,
  sentAt: number,
  enabled: boolean
): MessageReach | null {
  const subscribe = useCallback(
    (listener: () => void) => {
      const own = listeners.get(messageId) ?? new Set();
      listeners.set(messageId, own.add(listener));
      return () => {
        own.delete(listener);
        if (own.size === 0 && listeners.get(messageId) === own) listeners.delete(messageId);
      };
    },
    [messageId]
  );
  const reach = useSyncExternalStore(subscribe, () => results.get(messageId)?.reach ?? null);

  useEffect(() => {
    if (!enabled) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const check = () => {
      const age = ageOf(sentAt);
      const lastAge = results.get(messageId)?.age ?? 0;
      if (POLL_AGES.some((poll) => poll > lastAge && poll <= age)) enqueue(messageId, sentAt);
      const next = POLL_AGES.find((poll) => poll > age);
      if (next !== undefined) timer = setTimeout(check, (next - age) * 1000 + 100);
    };
    check();
    return () => {
      clearTimeout(timer);
      queued.delete(messageId);
    };
  }, [messageId, sentAt, enabled]);

  return enabled ? reach : null;
}
