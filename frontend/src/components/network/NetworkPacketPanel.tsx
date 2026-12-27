import { useEffect, useState } from 'react';
import { ExternalLink, RefreshCw } from 'lucide-react';

import { api } from '../../api';
import type { NetworkNode, NetworkObservation, NetworkPacket } from '../../types';
import { cn } from '@/lib/utils';
import { formatDelay, nodeLabel, observerLabel } from '../../utils/networkPaths';
import { Button } from '../ui/button';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '../ui/tabs';
import { HopGraph } from './HopGraph';
import { NetworkReplay } from './NetworkReplay';
import { NetworkRoutesMap } from './NetworkRoutesMap';

export interface NetworkPacketSource {
  /** Wins over packetId when both are given */
  messageId?: number;
  packetId?: number;
}

const SOURCE_LABEL = { analyzer: 'Analyzer', mqtt: 'MQTT' };

function plural(count: number, word: string): string {
  return `${count} ${word}${count === 1 ? '' : 's'}`;
}

export function NetworkPacketPanel({ messageId, packetId }: NetworkPacketSource) {
  const [packet, setPacket] = useState<NetworkPacket | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      if (messageId !== undefined) return api.getNetworkForMessage(messageId);
      if (packetId !== undefined) return api.getNetworkForRawPacket(packetId);
      throw new Error('No packet to look up');
    };
    setLoading(true);
    load()
      .then((next) => {
        if (cancelled) return;
        setPacket(next);
        setLoadError(null);
      })
      .catch((error: unknown) => {
        // A failed refresh keeps showing what was already loaded
        if (!cancelled) setLoadError(error instanceof Error ? error.message : 'Unknown error');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [messageId, packetId, reload]);

  const problem = loadError ?? packet?.error;

  return (
    <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-4">
      <div className="flex flex-wrap items-center gap-2">
        <div className="mr-auto text-sm font-medium" aria-live="polite">
          {packet?.found
            ? `${plural(packet.observer_count, 'observer')}, max ${plural(packet.max_hops, 'hop')}`
            : loading
              ? 'Looking up what the network heard...'
              : ''}
        </div>
        {packet?.found && packet.analyzer_url && (
          <AnalyzerLink href={packet.analyzer_url}>Open in Analyzer</AnalyzerLink>
        )}
        {packet?.found && packet.analyzer_map_url && (
          <AnalyzerLink href={packet.analyzer_map_url}>Open map in Analyzer</AnalyzerLink>
        )}
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => setReload((count) => count + 1)}
          disabled={loading}
          aria-label="Refresh"
          title="Refresh"
        >
          <RefreshCw className={cn('h-4 w-4', loading && 'animate-spin')} />
        </Button>
      </div>

      {problem && (
        <div
          role="alert"
          className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive"
        >
          {loadError ? 'Could not load network data: ' : 'The analyzer lookup failed: '}
          {problem}
        </div>
      )}

      {packet?.unavailable_reason ? (
        <p className="py-6 text-center text-sm text-muted-foreground">
          {packet.unavailable_reason}
        </p>
      ) : packet && !packet.found && !packet.error ? (
        <p className="py-6 text-center text-sm text-muted-foreground">
          No observer has reported this packet. Reports can take a few seconds to arrive, so try
          refreshing if it was just sent.
        </p>
      ) : packet?.found ? (
        <Tabs defaultValue="observers">
          <TabsList className="max-w-full justify-start overflow-x-auto">
            <TabsTrigger value="observers">Observers</TabsTrigger>
            <TabsTrigger value="map">Map</TabsTrigger>
            <TabsTrigger value="replay">Replay</TabsTrigger>
            <TabsTrigger value="graph">Hop graph</TabsTrigger>
          </TabsList>
          <TabsContent value="observers">
            <ObserverList observations={packet.observations} />
          </TabsContent>
          <TabsContent value="map">
            <NetworkRoutesMap packet={packet} />
          </TabsContent>
          <TabsContent value="replay">
            <NetworkReplay packet={packet} />
          </TabsContent>
          <TabsContent value="graph">
            <HopGraph packet={packet} />
          </TabsContent>
        </Tabs>
      ) : null}
    </div>
  );
}

function AnalyzerLink({ href, children }: { href: string; children: string }) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noreferrer"
      className="inline-flex items-center gap-1 text-sm text-primary hover:underline"
    >
      {children}
      <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
    </a>
  );
}

function ObserverList({ observations }: { observations: NetworkObservation[] }) {
  return (
    <ul className="space-y-1.5" aria-label="Observers">
      {observations.map((observation, index) => {
        const signal = [
          observation.snr !== null ? `${observation.snr.toFixed(1)} dB SNR` : null,
          observation.rssi !== null ? `${observation.rssi} dBm RSSI` : null,
        ].filter(Boolean);
        return (
          <li key={index} className="rounded-md border border-border bg-card/70 px-3 py-2 text-sm">
            <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
              <span className="min-w-0 break-words font-medium">{observerLabel(observation)}</span>
              {observation.iata && (
                <span className="text-xs text-muted-foreground">{observation.iata}</span>
              )}
              <span
                className="font-mono text-xs text-muted-foreground"
                title={new Date(observation.heard_at * 1000).toLocaleString()}
              >
                {formatDelay(observation.delay)}
              </span>
              <span className="text-xs text-muted-foreground">
                {observation.hops.length === 0 ? 'direct' : plural(observation.hops.length, 'hop')}
              </span>
              <span className="ml-auto rounded bg-muted px-1.5 py-0.5 text-[0.625rem] uppercase tracking-wider text-muted-foreground">
                {SOURCE_LABEL[observation.source]}
              </span>
            </div>
            {observation.hops.length > 0 && (
              <div className="mt-1 break-words text-xs text-foreground/80">
                {observation.hops.map((hop, hopIndex) => (
                  <span key={hopIndex}>
                    {hopIndex > 0 && <span className="text-muted-foreground"> → </span>}
                    <HopName hop={hop} />
                  </span>
                ))}
              </div>
            )}
            {signal.length > 0 && (
              <div className="mt-1 text-xs text-muted-foreground">{signal.join(' · ')}</div>
            )}
          </li>
        );
      })}
    </ul>
  );
}

function HopName({ hop }: { hop: NetworkNode }) {
  return (
    <span className={cn(!hop.name && 'font-mono')} title={hop.prefix || undefined}>
      {nodeLabel(hop)}
      {hop.ambiguous && (
        <span className="font-sans text-warning" title="Several nodes share this prefix">
          {' '}
          (ambiguous)
        </span>
      )}
    </span>
  );
}
