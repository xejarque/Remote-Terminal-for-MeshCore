import { useSyncExternalStore } from 'react';

/** Which of the two meshes a conversation belongs to. */
export type Network = 'mc' | 'mt';
export type NetworkFilter = Network | 'all';

const MT_PREFIX = '#mt-';
const STORAGE_KEY = 'remoteterm-network-filter';

export function channelNetwork(name: string): Network {
  return name.toLowerCase().startsWith(MT_PREFIX) ? 'mt' : 'mc';
}

export function contactNetwork(contact: { is_meshtastic?: boolean }): Network {
  return contact.is_meshtastic ? 'mt' : 'mc';
}

/** `#mt-sfnarrow` is how the firmware names the slot; people call it `sfnarrow`. */
export function channelDisplayName(name: string): string {
  return channelNetwork(name) === 'mt' ? name.slice(MT_PREFIX.length) : name;
}

const listeners = new Set<() => void>();
let current: NetworkFilter = readStored();

function readStored(): NetworkFilter {
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    return stored === 'mc' || stored === 'mt' ? stored : 'all';
  } catch {
    return 'all';
  }
}

export function setNetworkFilter(filter: NetworkFilter) {
  current = filter;
  try {
    localStorage.setItem(STORAGE_KEY, filter);
  } catch {
    // Kept for this session only.
  }
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/**
 * The filter shared by the sidebar and the map. It only applies while there is
 * something Meshtastic to tell apart, so a MeshCore-only setup never hides
 * anything because of a stored choice.
 */
export function useNetworkFilter(available: boolean) {
  const stored = useSyncExternalStore(subscribe, () => current);
  const filter: NetworkFilter = available ? stored : 'all';
  const shows = (network: Network) => filter === 'all' || filter === network;
  return { filter, shows };
}
