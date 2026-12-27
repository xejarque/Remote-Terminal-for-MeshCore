import { memo, useEffect, useMemo, useState } from 'react';
import { CircleMarker, Marker, Polyline, Tooltip } from 'react-leaflet';
import { Pause, Play, RotateCcw } from 'lucide-react';

import type { NetworkPacket } from '../../types';
import {
  buildReplay,
  formatDelay,
  nodeLabel,
  observerLabel,
  type ReplaySegment,
} from '../../utils/networkPaths';
import { makeIcon, RECEIVER_COLOR, SENDER_COLOR } from '../PathRouteMap';
import { Button } from '../ui/button';
import { NetworkMapFrame } from './NetworkMapFrame';

const SPEEDS = [0.25, 0.5, 1, 2, 4];
/** A backgrounded tab delivers one huge frame; do not jump to the end on return */
const MAX_FRAME_MS = 100;

function usePlayback(duration: number) {
  const [time, setTime] = useState(0);
  const [playing, setPlaying] = useState(
    () => !window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
  const [speed, setSpeed] = useState(1);
  const finished = time >= duration;
  const running = playing && !finished;

  useEffect(() => {
    if (!running) return;
    let last: number | null = null;
    let frame = requestAnimationFrame(function tick(now) {
      const elapsed = last === null ? 0 : Math.min(MAX_FRAME_MS, now - last);
      last = now;
      setTime((current) => Math.min(duration, current + elapsed * speed));
      frame = requestAnimationFrame(tick);
    });
    return () => cancelAnimationFrame(frame);
  }, [running, speed, duration]);

  return {
    time,
    running,
    speed,
    setSpeed,
    seek: (next: number) => {
      setPlaying(false);
      setTime(next);
    },
    restart: () => {
      setTime(0);
      setPlaying(true);
    },
    toggle: () => {
      if (finished) setTime(0);
      setPlaying(!running);
    },
  };
}

/** Memoized: only the few segments in flight re-render on each frame. */
const SegmentLine = memo(function SegmentLine({
  segment,
  progress,
}: {
  segment: ReplaySegment;
  progress: number;
}) {
  const { from, to } = segment;
  const head: [number, number] = [
    from[0] + (to[0] - from[0]) * progress,
    from[1] + (to[1] - from[1]) * progress,
  ];
  const moving = progress < 1;
  return (
    <>
      <Polyline
        positions={[from, head]}
        pathOptions={{ color: '#2563eb', weight: moving ? 4 : 3, opacity: moving ? 1 : 0.6 }}
      />
      {moving && (
        <CircleMarker
          center={head}
          radius={6}
          pathOptions={{ color: '#fff', weight: 2, fillColor: '#f97316', fillOpacity: 1 }}
        />
      )}
    </>
  );
});

const StopMarker = memo(function StopMarker({
  stop,
  point,
}: Pick<ReturnType<typeof buildReplay>['stops'][number], 'stop' | 'point'>) {
  if (stop.kind === 'origin') {
    return (
      <Marker position={point} icon={ORIGIN_ICON}>
        <Tooltip direction="top" offset={[0, -14]}>
          {nodeLabel(stop.node)} · Sender
        </Tooltip>
      </Marker>
    );
  }
  const isObserver = stop.kind === 'observer';
  return (
    <CircleMarker
      center={point}
      radius={isObserver ? 8 : 5}
      pathOptions={{
        color: '#fff',
        weight: 1.5,
        fillColor: isObserver ? RECEIVER_COLOR : '#64748b',
        fillOpacity: 1,
      }}
    >
      <Tooltip direction="top">{nodeLabel(stop.node)}</Tooltip>
    </CircleMarker>
  );
});

const ORIGIN_ICON = makeIcon('S', SENDER_COLOR);

export function NetworkReplay({ packet }: { packet: NetworkPacket }) {
  const replay = useMemo(() => buildReplay(packet), [packet]);
  const points = useMemo(() => replay.stops.map(({ point }) => point), [replay]);
  const { time, running, speed, setSpeed, seek, restart, toggle } = usePlayback(replay.duration);
  const heard = replay.arrivals.filter((arrival) => arrival.time <= time);

  return (
    <div className="grid gap-3 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
      <div className="min-w-0 space-y-2">
        <NetworkMapFrame points={points} label="Animated map of the packet spreading">
          {replay.segments.map((segment, index) =>
            time > segment.start || time >= segment.end ? (
              <SegmentLine
                key={index}
                segment={segment}
                progress={
                  time >= segment.end ? 1 : (time - segment.start) / (segment.end - segment.start)
                }
              />
            ) : null
          )}
          {replay.stops.map((entry, index) =>
            time >= entry.time ? (
              <StopMarker key={index} stop={entry.stop} point={entry.point} />
            ) : null
          )}
        </NetworkMapFrame>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={toggle}
            aria-label={running ? 'Pause' : 'Play'}
          >
            {running ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}
          </Button>
          <Button type="button" variant="outline" size="sm" onClick={restart} aria-label="Restart">
            <RotateCcw className="h-4 w-4" />
          </Button>
          <input
            type="range"
            min={0}
            max={replay.duration}
            step="any"
            value={time}
            onChange={(event) => seek(Number(event.target.value))}
            aria-label="Replay position"
            className="min-w-24 flex-1 accent-primary"
          />
          <select
            value={speed}
            onChange={(event) => setSpeed(Number(event.target.value))}
            aria-label="Replay speed"
            className="h-9 rounded-md border border-input bg-background px-2 text-sm"
          >
            {SPEEDS.map((value) => (
              <option key={value} value={value}>
                {value}x
              </option>
            ))}
          </select>
        </div>
        <p className="text-xs text-muted-foreground">
          Waits between observers are shortened. Times in the list are the real delays.
        </p>
      </div>

      <div className="min-w-0">
        <div className="mb-1 text-xs text-muted-foreground">
          Heard {heard.length} of {replay.arrivals.length}
        </div>
        <ol className="max-h-[45dvh] space-y-1 overflow-y-auto text-xs" aria-label="Heard so far">
          {/* Newest first, so the list does not need scrolling while it plays */}
          {[...heard].reverse().map(({ observation }, index) => (
            <li
              key={heard.length - index}
              className="flex items-baseline justify-between gap-2 rounded border border-border px-2 py-1"
            >
              <span className="min-w-0 break-words font-medium">{observerLabel(observation)}</span>
              <span className="shrink-0 font-mono text-muted-foreground">
                {formatDelay(observation.delay)}
              </span>
            </li>
          ))}
        </ol>
      </div>
    </div>
  );
}
