import type { ReactNode } from 'react';
import { MapContainer, TileLayer } from 'react-leaflet';

import { RouteMapBounds } from '../PathRouteMap';

interface NetworkMapFrameProps {
  points: [number, number][];
  label: string;
  children: ReactNode;
}

/** Map surface shared by the route map and the replay; fits to the points once. */
export function NetworkMapFrame({ points, label, children }: NetworkMapFrameProps) {
  if (points.length === 0) {
    return (
      <div className="flex h-14 items-center justify-center rounded border border-border bg-muted/30 px-3 text-center text-sm text-muted-foreground">
        No nodes on these routes have a known location
      </div>
    );
  }
  return (
    <div
      className="isolate h-[45dvh] min-h-64 overflow-hidden rounded border border-border"
      role="region"
      aria-label={label}
    >
      <MapContainer
        center={points[0]}
        zoom={10}
        preferCanvas
        className="h-full w-full"
        style={{ background: '#1a1a2e' }}
      >
        <TileLayer
          attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
          url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
        />
        <RouteMapBounds points={points} />
        {children}
      </MapContainer>
    </div>
  );
}
