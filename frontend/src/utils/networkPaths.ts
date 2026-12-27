import type { NetworkNode, NetworkObservation, NetworkPacket } from '../types';
import { isValidLocation } from './pathUtils';

/**
 * Pure derivations of a NetworkPacket for the network view: distinct routes for
 * the map, a merged hop tree for the graph, and a compressed timeline for replay.
 */

export type StopKind = 'origin' | 'hop' | 'observer';

export interface RouteStop {
  kind: StopKind;
  node: NetworkNode;
}

export function nodeLabel(node: NetworkNode): string {
  return node.name || node.prefix || node.public_key?.slice(0, 12) || 'Unknown';
}

export function observerLabel(observation: NetworkObservation): string {
  return (
    observation.observer_name || observation.observer?.name || observation.observer_id.slice(0, 12)
  );
}

export function formatDelay(seconds: number): string {
  if (seconds < 60) return `+${seconds.toFixed(1)}s`;
  const whole = Math.round(seconds);
  return `+${Math.floor(whole / 60)}m ${String(whole % 60).padStart(2, '0')}s`;
}

/** An unresolved hop is only known by its prefix, so it never merges with a resolved one. */
function nodeKey(node: NetworkNode): string {
  return node.public_key?.toLowerCase() ?? `?${node.prefix.toLowerCase()}`;
}

function stopKey(stop: RouteStop): string {
  return `${stop.kind}:${nodeKey(stop.node)}`;
}

export function stopPoint(stop: RouteStop): [number, number] | null {
  const { lat, lon } = stop.node;
  return isValidLocation(lat, lon) ? [lat!, lon!] : null;
}

function observationStops(
  packet: NetworkPacket,
  observation: NetworkObservation,
  origin = packet.origin
): RouteStop[] {
  const observer: NetworkNode = {
    prefix: observation.observer_id.slice(0, 12),
    public_key: observation.observer_id,
    lat: observation.observer?.lat ?? null,
    lon: observation.observer?.lon ?? null,
    ambiguous: false,
    name: observerLabel(observation),
  };
  return [
    ...(origin ? [{ kind: 'origin' as const, node: origin }] : []),
    ...observation.hops.map((node) => ({ kind: 'hop' as const, node })),
    { kind: 'observer' as const, node: observer },
  ];
}

// --- Routes ---

export interface NetworkRoute {
  key: string;
  stops: RouteStop[];
  /** Stops with a known position, in travel order */
  located: { stop: RouteStop; point: [number, number] }[];
  hopCount: number;
  delay: number;
  color: string;
}

/** Golden-angle hues keep neighbouring routes apart however many there are. */
function routeColor(index: number): string {
  return `hsl(${Math.round((210 + index * 137.508) % 360)}, 75%, 40%)`;
}

/** Distinct routes, earliest first. */
export function buildRoutes(packet: NetworkPacket): NetworkRoute[] {
  const routes = new Map<string, NetworkRoute>();
  for (const observation of packet.observations) {
    const stops = observationStops(packet, observation);
    const key = stops.map(stopKey).join('>');
    if (routes.has(key)) continue;
    routes.set(key, {
      key,
      stops,
      located: locate(stops),
      hopCount: observation.hops.length,
      delay: observation.delay,
      color: routeColor(routes.size),
    });
  }
  return [...routes.values()];
}

function locate(stops: RouteStop[]) {
  return stops.flatMap((stop) => {
    const point = stopPoint(stop);
    return point ? [{ stop, point }] : [];
  });
}

// --- Hop tree ---

export interface HopTreeNode {
  id: string;
  kind: StopKind;
  label: string;
  prefix: string;
  ambiguous: boolean;
  /** Seconds after the first observation; the earliest one for shared hops */
  delay: number;
  children: HopTreeNode[];
}

/** Merge all hop paths by common prefix, with the origin as root and observers as leaves. */
export function buildHopTree(packet: NetworkPacket): HopTreeNode {
  const origin = packet.origin ?? {
    prefix: '',
    public_key: null,
    name: 'Unknown origin',
    lat: null,
    lon: null,
    ambiguous: false,
  };
  const byId = new Map<string, HopTreeNode>();
  let root: HopTreeNode | null = null;

  const makeNode = (id: string, stop: RouteStop, delay: number): HopTreeNode => {
    const node: HopTreeNode = {
      id,
      kind: stop.kind,
      label: nodeLabel(stop.node),
      prefix: stop.node.prefix,
      ambiguous: stop.node.ambiguous,
      delay,
      children: [],
    };
    byId.set(id, node);
    return node;
  };

  for (const observation of packet.observations) {
    let parent: HopTreeNode | null = null;
    let id = '';
    for (const stop of observationStops(packet, observation, origin)) {
      id += `>${stopKey(stop)}`;
      let node = byId.get(id);
      if (!node) {
        node = makeNode(id, stop, observation.delay);
        parent?.children.push(node);
      }
      node.delay = Math.min(node.delay, observation.delay);
      root ??= node;
      parent = node;
    }
  }
  return root ?? makeNode('origin', { kind: 'origin', node: origin }, 0);
}

export interface PlacedHopNode {
  node: HopTreeNode;
  parentId: string | null;
  /** Hops from the origin */
  column: number;
  /** Fractional: a parent sits midway between its first and last child */
  row: number;
}

export function layoutHopTree(root: HopTreeNode): {
  nodes: PlacedHopNode[];
  columns: number;
  rows: number;
} {
  const nodes: PlacedHopNode[] = [];
  let rows = 0;
  let columns = 0;
  const place = (node: HopTreeNode, parentId: string | null, column: number): number => {
    columns = Math.max(columns, column + 1);
    const placed: PlacedHopNode = { node, parentId, column, row: 0 };
    nodes.push(placed);
    const childRows = node.children.map((child) => place(child, node.id, column + 1));
    placed.row = childRows.length ? (childRows[0] + childRows[childRows.length - 1]) / 2 : rows++;
    return placed.row;
  };
  place(root, null, 0);
  return { nodes, columns, rows };
}

// --- Replay ---

/** Time a packet takes to travel a route it has not been seen on yet */
const TRAVEL_MS = 1000;
const MAX_GAP_MS = 1200;
const MAX_ARRIVALS_MS = 20_000;

export interface ReplaySegment {
  from: [number, number];
  to: [number, number];
  start: number;
  end: number;
}

export interface Replay {
  /** Milliseconds of animation at 1x */
  duration: number;
  arrivals: { observation: NetworkObservation; time: number }[];
  segments: ReplaySegment[];
  stops: { stop: RouteStop; point: [number, number]; time: number }[];
}

/**
 * Animation timeline in heard_at order. Waits between observations are
 * compressed (long ones capped) but stay in proportion for short gaps. Each
 * observation's route finishes at its arrival, and hops shared with an earlier
 * route are not travelled again.
 */
export function buildReplay(packet: NetworkPacket): Replay {
  const observations = [...packet.observations].sort((a, b) => a.heard_at - b.heard_at);
  const offsets: number[] = [];
  observations.forEach((observation, index) => {
    if (index === 0) {
      offsets.push(0);
      return;
    }
    const gap = observation.heard_at - observations[index - 1].heard_at;
    offsets.push(offsets[index - 1] + (gap > 0 ? Math.min(MAX_GAP_MS, 100 + gap * 200) : 0));
  });
  const total = offsets[offsets.length - 1] ?? 0;
  const scale = total > MAX_ARRIVALS_MS ? MAX_ARRIVALS_MS / total : 1;

  const reached = new Map<string, number>();
  const segments: ReplaySegment[] = [];
  const stops: Replay['stops'] = [];
  const arrivals = observations.map((observation, index) => {
    const time = TRAVEL_MS + offsets[index] * scale;
    const located = locate(observationStops(packet, observation));
    let id = '';
    const ids = located.map(({ stop }) => (id += `>${stopKey(stop)}`));
    const reach = (i: number, at: number) => {
      reached.set(ids[i], at);
      stops.push({ ...located[i], time: at });
    };

    if (located.length > 0 && !reached.has(ids[0])) reach(0, time - TRAVEL_MS);
    let known = 0;
    while (known + 1 < ids.length && reached.has(ids[known + 1])) known++;
    const remaining = ids.length - 1 - known;
    if (remaining > 0) {
      const start = Math.max(reached.get(ids[known])!, time - TRAVEL_MS);
      const step = (time - start) / remaining;
      for (let i = 1; i <= remaining; i++) {
        segments.push({
          from: located[known + i - 1].point,
          to: located[known + i].point,
          start: start + step * (i - 1),
          end: start + step * i,
        });
        reach(known + i, start + step * i);
      }
    }
    return { observation, time };
  });

  return {
    duration: arrivals.length ? arrivals[arrivals.length - 1].time : 0,
    arrivals,
    segments,
    stops,
  };
}
