/**
 * Other RemoteTerm servers, one per radio, to jump between. Kept in this browser.
 */
export interface Instance {
  name: string;
  url: string;
}

const STORAGE_KEY = 'remoteterm-instances';
export const INSTANCES_EVENT = 'remoteterm-instances-change';

/** Only http(s) addresses, without a trailing slash; null for anything else. */
export function normalizeUrl(raw: string): string | null {
  try {
    const url = new URL(raw.trim());
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    return `${url.origin}${url.pathname}`.replace(/\/+$/, '');
  } catch {
    return null;
  }
}

export function getInstances(): Instance[] {
  try {
    const stored = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '[]') as Instance[];
    return stored.filter((i) => typeof i?.name === 'string' && normalizeUrl(i.url));
  } catch {
    return [];
  }
}

export function saveInstances(instances: Instance[]) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(instances));
  } catch {
    // Nothing to keep them in.
  }
  window.dispatchEvent(new Event(INSTANCES_EVENT));
}

export type InstanceStatus = 'connected' | 'disconnected' | 'unknown';

/** Whether that server's radio is connected; unknown if it cannot be asked. */
export async function instanceStatus(url: string): Promise<InstanceStatus> {
  try {
    const res = await fetch(`${url}/api/health`, {
      credentials: 'omit',
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) return 'unknown';
    const health = (await res.json()) as { radio_connected?: boolean };
    return health.radio_connected ? 'connected' : 'disconnected';
  } catch {
    return 'unknown';
  }
}
