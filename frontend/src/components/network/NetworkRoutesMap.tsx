import { useMemo, useState } from 'react';
import { CircleMarker, Marker, Polyline, Tooltip } from 'react-leaflet';

import type { NetworkPacket } from '../../types';
import { cn } from '@/lib/utils';
import { buildRoutes, formatDelay, nodeLabel, type NetworkRoute } from '../../utils/networkPaths';
import { getHopColor, makeIcon, RECEIVER_COLOR, SENDER_COLOR } from '../PathRouteMap';
import { NetworkMapFrame } from './NetworkMapFrame';

const HOP_COLOR = '#64748b';

/** One marker per node, however many routes go through it. */
function uniqueStops(routes: NetworkRoute[]) {
  const stops = new Map<string, NetworkRoute['located'][number]>();
  for (const route of routes) {
    for (const located of route.located) {
      const key = located.point.join(',');
      if (!stops.has(key) || located.stop.kind === 'origin') stops.set(key, located);
    }
  }
  return [...stops.entries()];
}

export function NetworkRoutesMap({ packet }: { packet: NetworkPacket }) {
  const routes = useMemo(() => buildRoutes(packet), [packet]);
  const stops = useMemo(() => uniqueStops(routes), [routes]);
  const points = useMemo(() => stops.map(([, { point }]) => point), [stops]);
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const selected = routes.find((route) => route.key === selectedKey) ?? null;
  const toggle = (key: string) => setSelectedKey((current) => (current === key ? null : key));

  // Drawn last so shared stretches do not cover the highlighted route
  const drawn = selected ? [...routes.filter((route) => route !== selected), selected] : routes;
  const someUnlocated = routes.some((route) => route.located.length < route.stops.length);

  return (
    <div className="grid gap-3 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
      <div className="min-w-0">
        <NetworkMapFrame points={points} label="Map of all routes this packet took">
          {drawn
            .filter((route) => route.located.length > 1)
            .map((route) => (
              <Polyline
                // Leaflet stacks by insertion, so the highlight change remounts the line on top
                key={`${route.key}-${route === selected}`}
                positions={route.located.map(({ point }) => point)}
                pathOptions={{
                  color: route.color,
                  weight: route === selected ? 5 : 3,
                  opacity: selected ? (route === selected ? 1 : 0.15) : 0.75,
                }}
                eventHandlers={{ click: () => toggle(route.key) }}
              />
            ))}
          {!selected &&
            stops.map(([key, { stop, point }]) =>
              stop.kind === 'origin' ? (
                <Marker key={key} position={point} icon={makeIcon('S', SENDER_COLOR)}>
                  <Tooltip direction="top" offset={[0, -14]}>
                    {nodeLabel(stop.node)} · Sender
                  </Tooltip>
                </Marker>
              ) : (
                <CircleMarker
                  key={key}
                  center={point}
                  radius={stop.kind === 'observer' ? 7 : 5}
                  pathOptions={{
                    color: '#fff',
                    weight: 1.5,
                    fillColor: stop.kind === 'observer' ? RECEIVER_COLOR : HOP_COLOR,
                    fillOpacity: 1,
                  }}
                >
                  <Tooltip direction="top">
                    {nodeLabel(stop.node)} · {stop.kind === 'observer' ? 'Observer' : 'Repeater'}
                  </Tooltip>
                </CircleMarker>
              )
            )}
          {selected?.stops.map((stop, index) => {
            const located = selected.located.find((entry) => entry.stop === stop);
            if (!located) return null;
            const hopNumber = selected.stops
              .slice(0, index + 1)
              .filter((entry) => entry.kind === 'hop').length;
            const icon =
              stop.kind === 'origin'
                ? makeIcon('S', SENDER_COLOR)
                : stop.kind === 'observer'
                  ? makeIcon('R', RECEIVER_COLOR)
                  : makeIcon(String(hopNumber), getHopColor(hopNumber - 1));
            return (
              <Marker key={`selected-${index}`} position={located.point} icon={icon}>
                <Tooltip direction="top" offset={[0, -14]}>
                  {nodeLabel(stop.node)}
                </Tooltip>
              </Marker>
            );
          })}
        </NetworkMapFrame>
        {someUnlocated && points.length > 0 && (
          <p className="mt-1 text-xs text-muted-foreground">
            Nodes without a known location are skipped, so some lines jump over hops.
          </p>
        )}
      </div>

      <div className="min-w-0">
        <div className="mb-1 flex h-6 items-center justify-between text-xs text-muted-foreground">
          <span>
            {routes.length} route{routes.length === 1 ? '' : 's'}
          </span>
          {selected && (
            <button
              type="button"
              className="text-primary hover:underline"
              onClick={() => setSelectedKey(null)}
            >
              Show all
            </button>
          )}
        </div>
        <ul className="max-h-[45dvh] space-y-1 overflow-y-auto">
          {routes.map((route) => (
            <li key={route.key}>
              <button
                type="button"
                aria-pressed={route === selected}
                onClick={() => toggle(route.key)}
                className={cn(
                  'flex w-full items-start gap-2 rounded border px-2 py-1.5 text-left text-xs hover:bg-accent',
                  route === selected ? 'border-primary bg-accent' : 'border-border'
                )}
              >
                <span
                  className="mt-0.5 h-3 w-3 shrink-0 rounded-full"
                  style={{ backgroundColor: route.color }}
                  aria-hidden="true"
                />
                <span className="min-w-0">
                  <span className="block break-words font-medium text-foreground">
                    {nodeLabel(route.stops[route.stops.length - 1].node)}
                  </span>
                  <span className="block text-muted-foreground">
                    {formatDelay(route.delay)} ·{' '}
                    {route.hopCount === 0
                      ? 'direct'
                      : `${route.hopCount} hop${route.hopCount === 1 ? '' : 's'}`}
                    {route.located.length < 2 && ' · not enough locations to draw'}
                  </span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
