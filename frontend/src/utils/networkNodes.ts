import type { NetworkNode } from '../types';

/** The analyzer reports times as ISO strings; the app formats Unix seconds. */
export function parseNetworkTime(value: string | null): number | null {
  if (!value) return null;
  const ms = Date.parse(value);
  return Number.isNaN(ms) ? null : ms / 1000;
}

/**
 * Comma-separated hop IDs that lead to a node, in the routing override format,
 * or null when the observed path cannot be expressed as one.
 *
 * Observed paths pass *through* the node, so only the part before it leads
 * there. A path that starts at the node is walked backwards.
 */
export function routeToNode(hops: NetworkNode[], publicKey: string): string | null {
  const key = publicKey.toLowerCase();
  const at = hops.findIndex(
    (hop) =>
      hop.public_key?.toLowerCase() === key ||
      (!hop.public_key && !!hop.prefix && key.startsWith(hop.prefix.toLowerCase()))
  );
  const leading = at < 0 ? hops : at > 0 ? hops.slice(0, at) : hops.slice(1).reverse();
  const ids = leading.map((hop) => hop.prefix.toLowerCase());
  if (ids.length === 0) return null;
  const sameWidth = ids.every((id) => id.length === ids[0].length);
  return sameWidth && ids.every((id) => /^([0-9a-f]{2}){1,3}$/.test(id)) ? ids.join(',') : null;
}
