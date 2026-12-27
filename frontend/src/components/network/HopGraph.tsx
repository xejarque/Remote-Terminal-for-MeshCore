import { useMemo } from 'react';

import type { NetworkPacket } from '../../types';
import { cn } from '@/lib/utils';
import {
  buildHopTree,
  formatDelay,
  layoutHopTree,
  type PlacedHopNode,
} from '../../utils/networkPaths';

const NODE_WIDTH = 136;
const NODE_HEIGHT = 26;
const COLUMN_WIDTH = 176;
const ROW_HEIGHT = 34;
const PADDING = 12;
const MAX_LABEL = 18;

const NODE_CLASS = {
  origin: 'fill-primary stroke-primary',
  hop: 'fill-card stroke-border',
  observer: 'fill-muted stroke-primary',
};

const x = (placed: PlacedHopNode) => PADDING + placed.column * COLUMN_WIDTH;
const y = (placed: PlacedHopNode) => PADDING + placed.row * ROW_HEIGHT + NODE_HEIGHT / 2;

function shorten(label: string, max: number): string {
  const characters = [...label];
  return characters.length > max ? `${characters.slice(0, max - 1).join('')}…` : label;
}

export function HopGraph({ packet }: { packet: NetworkPacket }) {
  const { nodes, columns, rows } = useMemo(() => layoutHopTree(buildHopTree(packet)), [packet]);
  const byId = useMemo(() => new Map(nodes.map((placed) => [placed.node.id, placed])), [nodes]);

  return (
    <div className="space-y-2">
      <div
        className="max-h-[60dvh] overflow-auto rounded border border-border bg-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        tabIndex={0}
        role="region"
        aria-label="Hop graph"
      >
        <svg
          width={PADDING * 2 + (columns - 1) * COLUMN_WIDTH + NODE_WIDTH}
          height={PADDING * 2 + (rows - 1) * ROW_HEIGHT + NODE_HEIGHT}
          className="block"
        >
          {nodes.map((placed) => {
            const parent = placed.parentId ? byId.get(placed.parentId) : undefined;
            if (!parent) return null;
            const startX = x(parent) + NODE_WIDTH;
            const middle = (startX + x(placed)) / 2;
            return (
              <path
                key={placed.node.id}
                d={`M${startX},${y(parent)} C${middle},${y(parent)} ${middle},${y(placed)} ${x(placed)},${y(placed)}`}
                className="fill-none stroke-muted-foreground"
                strokeOpacity={0.6}
                strokeWidth={1.5}
              />
            );
          })}
          {nodes.map((placed) => {
            const { node } = placed;
            const delay = node.kind === 'observer' ? formatDelay(node.delay) : '';
            const text = node.ambiguous ? `${node.label} ?` : node.label;
            return (
              <g
                key={node.id}
                transform={`translate(${x(placed)},${y(placed) - NODE_HEIGHT / 2})`}
                data-kind={node.kind}
              >
                <title>
                  {[
                    node.label,
                    node.prefix !== node.label ? node.prefix : '',
                    node.ambiguous ? 'several nodes share this prefix' : '',
                    delay,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </title>
                <rect
                  width={NODE_WIDTH}
                  height={NODE_HEIGHT}
                  rx={node.kind === 'observer' ? NODE_HEIGHT / 2 : 4}
                  className={NODE_CLASS[node.kind]}
                  strokeWidth={1.5}
                  strokeDasharray={node.ambiguous ? '4 3' : undefined}
                />
                <text
                  x={10}
                  y={NODE_HEIGHT / 2}
                  dominantBaseline="central"
                  fontSize={11}
                  className={cn(
                    node.kind === 'origin' ? 'fill-primary-foreground' : 'fill-foreground'
                  )}
                >
                  {shorten(text, delay ? MAX_LABEL - delay.length : MAX_LABEL)}
                </text>
                {delay && (
                  <text
                    x={NODE_WIDTH - 10}
                    y={NODE_HEIGHT / 2}
                    textAnchor="end"
                    dominantBaseline="central"
                    fontSize={10}
                    className="fill-muted-foreground"
                  >
                    {delay}
                  </text>
                )}
              </g>
            );
          })}
        </svg>
      </div>
      <p className="text-xs text-muted-foreground">
        Sender on the left, observers as rounded boxes. A dashed box is a prefix shared by several
        nodes.
      </p>
    </div>
  );
}
