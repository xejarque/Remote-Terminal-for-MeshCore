import { describe, expect, it } from 'vitest';

import type { NetworkNode, NetworkObservation, NetworkPacket } from '../types';
import {
  buildHopTree,
  buildReplay,
  buildRoutes,
  formatDelay,
  layoutHopTree,
} from '../utils/networkPaths';

function node(prefix: string, overrides: Partial<NetworkNode> = {}): NetworkNode {
  return {
    prefix,
    public_key: prefix.repeat(32),
    name: `Node ${prefix}`,
    lat: 41 + parseInt(prefix, 16) / 1000,
    lon: 2,
    ambiguous: false,
    ...overrides,
  };
}

function observation(
  id: string,
  delay: number,
  hops: NetworkNode[],
  observer: NetworkNode | null = node(id)
): NetworkObservation {
  return {
    observer_id: id.repeat(32).toUpperCase(),
    observer_name: `Observer ${id}`,
    iata: null,
    snr: null,
    rssi: null,
    heard_at: 1000 + delay,
    delay,
    hops,
    observer,
    source: 'mqtt',
  };
}

function packet(
  observations: NetworkObservation[],
  origin: NetworkNode | null = node('01')
): NetworkPacket {
  return {
    hash: 'aa',
    found: true,
    observations,
    observer_count: observations.length,
    max_hops: 0,
    first_heard_at: 1000,
    origin,
    analyzer_url: null,
    analyzer_map_url: null,
    sources: ['mqtt'],
    error: null,
    unavailable_reason: null,
  };
}

const A = node('0a');
const B = node('0b');
const C = node('0c');

describe('buildRoutes', () => {
  it('keeps one entry per distinct route, with its own colour', () => {
    const routes = buildRoutes(
      packet([
        observation('e1', 0, [A]),
        observation('e1', 2, [A]),
        observation('e1', 3, [A, B]),
        observation('e2', 4, [A]),
      ])
    );
    expect(routes.map((route) => [route.hopCount, route.delay])).toEqual([
      [1, 0],
      [2, 3],
      [1, 4],
    ]);
    expect(new Set(routes.map((route) => route.color)).size).toBe(3);
  });

  it('skips nodes without a usable location', () => {
    const unlocated = node('0b', { lat: null, lon: null });
    const nullIsland = node('0c', { lat: 0, lon: 0 });
    const [route] = buildRoutes(packet([observation('e1', 0, [A, unlocated, nullIsland], null)]));
    expect(route.stops).toHaveLength(5);
    expect(route.located.map(({ stop }) => stop.node.prefix)).toEqual(['01', '0a']);
  });
});

describe('buildHopTree', () => {
  it('merges paths by common prefix and hangs observers as leaves', () => {
    const tree = buildHopTree(
      packet([
        observation('e1', 0, [A]),
        observation('e2', 1, [A, B]),
        observation('e3', 2, [A, C]),
        observation('e4', 3, []),
      ])
    );
    expect(tree.kind).toBe('origin');
    expect(tree.children.map((child) => child.label)).toEqual(['Node 0a', 'Observer e4']);
    expect(tree.children[0].children.map((child) => [child.kind, child.label])).toEqual([
      ['observer', 'Observer e1'],
      ['hop', 'Node 0b'],
      ['hop', 'Node 0c'],
    ]);
  });

  it('does not merge the same node reached through different hops', () => {
    const tree = buildHopTree(packet([observation('e1', 0, [A, C]), observation('e2', 1, [B, C])]));
    expect(tree.children).toHaveLength(2);
    expect(tree.children.every((child) => child.children[0].label === 'Node 0c')).toBe(true);
  });

  it('shows a repeated observation once, with the earliest delay', () => {
    const tree = buildHopTree(packet([observation('e1', 5, [A]), observation('e1', 2, [A])]));
    expect(tree.children[0].children).toHaveLength(1);
    expect(tree.children[0].children[0].delay).toBe(2);
  });

  it('still has a root when the origin is unknown or nothing was heard', () => {
    expect(buildHopTree(packet([observation('e1', 0, [A])], null)).label).toBe('Unknown origin');
    expect(buildHopTree(packet([], null)).children).toEqual([]);
  });
});

describe('layoutHopTree', () => {
  it('gives each leaf a row and centres parents on their children', () => {
    const { nodes, columns, rows } = layoutHopTree(
      buildHopTree(packet([observation('e1', 0, [A]), observation('e2', 1, [A, B])]))
    );
    expect({ columns, rows }).toEqual({ columns: 4, rows: 2 });
    const at = (label: string) => nodes.find((placed) => placed.node.label === label)!;
    expect(at('Observer e1')).toMatchObject({ column: 2, row: 0 });
    expect(at('Observer e2')).toMatchObject({ column: 3, row: 1 });
    expect(at('Node 0a')).toMatchObject({ column: 1, row: 0.5 });
  });
});

describe('buildReplay', () => {
  it('orders arrivals by heard_at and compresses long waits', () => {
    const replay = buildReplay(
      packet([
        observation('e3', 3600, [A]),
        observation('e1', 0, [A]),
        observation('e2', 1, [A, B]),
      ])
    );
    expect(replay.arrivals.map((arrival) => arrival.observation.delay)).toEqual([0, 1, 3600]);
    const times = replay.arrivals.map((arrival) => arrival.time);
    expect(times[1]).toBeGreaterThan(times[0]);
    expect(times[2]).toBeGreaterThan(times[1]);
    expect(replay.duration).toBe(times[2]);
    expect(replay.duration).toBeLessThan(5000);
  });

  it('caps the whole animation for packets with many observers', () => {
    const many = Array.from({ length: 80 }, (_, i) =>
      observation((i + 16).toString(16), i * 10, [A])
    );
    expect(buildReplay(packet(many)).duration).toBeLessThanOrEqual(21_001);
  });

  it('travels shared hops once and finishes each route at its arrival', () => {
    const replay = buildReplay(packet([observation('e1', 0, [A]), observation('e2', 2, [A, B])]));
    // 01>0a, 0a>e1, then only 0a>0b, 0b>e2
    expect(replay.segments).toHaveLength(4);
    expect(replay.segments[1].end).toBeCloseTo(replay.arrivals[0].time);
    expect(replay.segments[3].end).toBeCloseTo(replay.arrivals[1].time);
    for (const segment of replay.segments) {
      expect(segment.end).toBeGreaterThanOrEqual(segment.start);
    }
    expect(replay.segments[2].start).toBeGreaterThanOrEqual(replay.segments[0].end);
  });

  it('keeps arrivals even when nothing can be drawn', () => {
    const replay = buildReplay(packet([observation('e1', 0, [], null)], null));
    expect(replay.segments).toEqual([]);
    expect(replay.arrivals).toHaveLength(1);
  });
});

describe('formatDelay', () => {
  it('switches to minutes', () => {
    expect(formatDelay(0)).toBe('+0.0s');
    expect(formatDelay(3.21)).toBe('+3.2s');
    expect(formatDelay(125)).toBe('+2m 05s');
  });
});
