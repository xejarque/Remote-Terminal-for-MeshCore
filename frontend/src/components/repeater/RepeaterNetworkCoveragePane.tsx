import { lazy, Suspense, useState } from 'react';

import { api } from '../../api';
import { useDistanceUnit } from '../../contexts/DistanceUnitContext';
import type { Contact, NodeCoverage, PaneState } from '../../types';
import { formatTime } from '../../utils/messageParser';
import { parseNetworkTime } from '../../utils/networkNodes';
import { nodeLabel } from '../../utils/networkPaths';
import { formatDistance, isValidLocation } from '../../utils/pathUtils';
import { Button } from '../ui/button';
import { KvRow, RepeaterPane } from './repeaterPaneShared';

const NeighborsMiniMap = lazy(() =>
  import('../NeighborsMiniMap').then((m) => ({ default: m.NeighborsMiniMap }))
);

const IDLE: PaneState = { loading: false, attempt: 0, error: null };

export function NetworkCoveragePane({
  publicKey,
  contact,
  className,
}: {
  publicKey: string;
  contact: Contact | null;
  className?: string;
}) {
  const { distanceUnit } = useDistanceUnit();
  const [data, setData] = useState<NodeCoverage | null>(null);
  const [state, setState] = useState<PaneState>(IDLE);

  const load = async () => {
    setState({ ...IDLE, loading: true, attempt: 1 });
    try {
      setData(await api.getNodeCoverage(publicKey));
      setState({ ...IDLE, fetched_at: Date.now() });
    } catch (err) {
      setState({ ...IDLE, error: err instanceof Error ? err.message : 'Failed to load coverage' });
    }
  };

  const stats: [label: string, value: number | null][] = data
    ? [
        ['Neighbors', data.neighbor_degree],
        ['Bidirectional links', data.bidirectional_links],
        ['Direct observers', data.direct_observers],
        ['Packets relayed (24h)', data.relay_count_24h],
      ]
    : [];
  const lastHeard = parseNetworkTime(data?.last_heard ?? null);
  const located = (data?.links ?? []).filter((link) =>
    isValidLocation(link.node.lat, link.node.lon)
  );
  const hasPosition = isValidLocation(contact?.lat ?? null, contact?.lon ?? null);

  return (
    <RepeaterPane
      title="Network Coverage"
      headerNote={
        data?.window_days
          ? `From the network analyzer, last ${data.window_days} day${data.window_days === 1 ? '' : 's'}`
          : 'From the network analyzer, no radio traffic needed'
      }
      state={state}
      onRefresh={data ? () => void load() : undefined}
      className={className}
    >
      {!data ? (
        <Button size="sm" variant="outline" onClick={() => void load()}>
          Load coverage
        </Button>
      ) : !data.found ? (
        <p className="text-sm text-muted-foreground">The analyzer does not know this node.</p>
      ) : (
        <div className="space-y-3">
          <div>
            {stats.map(
              ([label, value]) =>
                value !== null && <KvRow key={label} label={label} value={value.toLocaleString()} />
            )}
            {lastHeard !== null && <KvRow label="Last heard" value={formatTime(lastHeard)} />}
          </div>
          {data.links.length === 0 ? (
            <p className="text-sm text-muted-foreground">No links with other nodes were seen.</p>
          ) : (
            <div className="max-h-80 overflow-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-left text-xs text-muted-foreground">
                    <th className="pb-1 font-medium">Name</th>
                    <th
                      className="pb-1 pl-2 text-right font-medium"
                      title="Packets this node heard"
                    >
                      We hear
                    </th>
                    <th
                      className="pb-1 pl-2 text-right font-medium"
                      title="Packets of this node the other one heard"
                    >
                      They hear
                    </th>
                    <th className="pb-1 pl-2 text-center font-medium">Both ways</th>
                    <th className="pb-1 pl-2 text-right font-medium">SNR</th>
                    <th className="pb-1 pl-2 text-right font-medium">Distance</th>
                  </tr>
                </thead>
                <tbody>
                  {data.links.map((link, index) => (
                    <tr
                      key={link.node.public_key ?? index}
                      className="border-t border-border/50 [&>td:not(:first-child)]:pl-2"
                    >
                      <td className="py-1" title={link.node.public_key ?? undefined}>
                        {nodeLabel(link.node)}
                      </td>
                      <td className="py-1 text-right font-mono">{link.we_hear.toLocaleString()}</td>
                      <td className="py-1 text-right font-mono">
                        {link.they_hear.toLocaleString()}
                      </td>
                      <td className="py-1 text-center">{link.bidirectional ? 'Yes' : 'No'}</td>
                      <td className="py-1 text-right font-mono">
                        {link.avg_snr !== null ? `${link.avg_snr.toFixed(1)} dB` : '—'}
                      </td>
                      <td className="py-1 text-right font-mono">
                        {link.distance_km !== null
                          ? formatDistance(link.distance_km, distanceUnit)
                          : '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {located.length > 0 && (
            <div className="flex h-72 flex-col">
              <Suspense fallback={<p className="text-xs text-muted-foreground">Loading map...</p>}>
                <NeighborsMiniMap
                  key={state.fetched_at}
                  neighbors={located.map((link) => ({
                    lat: link.node.lat,
                    lon: link.node.lon,
                    name: link.node.name,
                    pubkey_prefix: nodeLabel(link.node),
                    snr: link.avg_snr,
                  }))}
                  radioLat={hasPosition ? contact?.lat : null}
                  radioLon={hasPosition ? contact?.lon : null}
                  radioName={contact?.name}
                />
              </Suspense>
            </div>
          )}
        </div>
      )}
    </RepeaterPane>
  );
}
