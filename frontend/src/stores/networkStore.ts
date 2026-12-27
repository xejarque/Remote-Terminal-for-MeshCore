import { useEffect, useSyncExternalStore } from 'react';

import { api } from '../api';
import type { LiveNetworkPacket, NetworkStatus } from '../types';

/**
 * Shared state for the network view: whether there is any source of network
 * observations, and the live mesh-wide traffic pushed over the WebSocket.
 */

let status: NetworkStatus | null = null;
let loading: Promise<void> | null = null;
const statusListeners = new Set<() => void>();
const packetListeners = new Set<(packet: LiveNetworkPacket) => void>();

export function refreshNetworkStatus(): Promise<void> {
  loading ??= Promise.resolve()
    .then(() => api.getNetworkStatus())
    .then((next) => {
      status = next;
      statusListeners.forEach((listener) => listener());
    })
    // Older backends and tests have no endpoint: the view simply stays off
    .catch(() => undefined)
    .finally(() => {
      loading = null;
    });
  return loading;
}

function subscribeStatus(listener: () => void) {
  statusListeners.add(listener);
  return () => statusListeners.delete(listener);
}

/** Null until first loaded. */
export function useNetworkStatus(): NetworkStatus | null {
  const value = useSyncExternalStore(subscribeStatus, () => status);
  useEffect(() => {
    if (status === null) void refreshNetworkStatus();
  }, []);
  return value;
}

/** True when the analyzer is on or an MQTT subscription is feeding observations. */
export function isNetworkAvailable(value: NetworkStatus | null): boolean {
  return !!value && (value.enabled || value.mqtt_sources.length > 0);
}

export function publishNetworkPacket(packet: LiveNetworkPacket) {
  packetListeners.forEach((listener) => listener(packet));
}

export function subscribeNetworkPackets(listener: (packet: LiveNetworkPacket) => void) {
  packetListeners.add(listener);
  return () => {
    packetListeners.delete(listener);
  };
}
