import { useState } from 'react';

import { api } from '../api';
import type { CommonRoutes, Contact } from '../types';
import { formatTime } from '../utils/messageParser';
import { parseNetworkTime, routeToNode } from '../utils/networkNodes';
import { nodeLabel } from '../utils/networkPaths';
import { ContactRoutingOverrideModal } from './ContactRoutingOverrideModal';
import { Button } from './ui/button';
import { toast } from './ui/sonner';

export function CommonRoutesSection({ contact }: { contact: Contact }) {
  const [data, setData] = useState<CommonRoutes | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [route, setRoute] = useState<string | null>(null);

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      setData(await api.getCommonRoutes(contact.public_key));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load routes');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="px-5 py-3 border-b border-border space-y-2">
      <h3 className="text-[0.625rem] uppercase tracking-wider text-muted-foreground font-medium">
        Common Routes in the Network
      </h3>
      {data && data.routes.length === 0 && (
        <p className="text-sm text-muted-foreground">
          The analyzer has no routes through this node.
        </p>
      )}
      {data && data.routes.length > 0 && (
        <>
          <p className="text-xs text-muted-foreground">
            Paths other packets took through this node. A route only works for you if its first hop
            is in range of your radio.
          </p>
          <ul className="space-y-2">
            {data.routes.map((item, index) => {
              const usable = routeToNode(item.hops, contact.public_key);
              const lastSeen = parseNetworkTime(item.last_seen);
              return (
                <li key={index} className="text-sm">
                  <div className="break-words">
                    {item.hops.map((hop, hopIndex) => (
                      <span key={hopIndex} title={hop.public_key ?? hop.prefix}>
                        {hopIndex > 0 && ' → '}
                        {nodeLabel(hop)}
                        {hop.ambiguous && '?'}
                      </span>
                    ))}
                  </div>
                  <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
                    <span>
                      {item.count.toLocaleString()}x
                      {lastSeen !== null && ` · ${formatTime(lastSeen)}`}
                    </span>
                    {usable && (
                      <button
                        type="button"
                        className="hover:text-primary hover:underline transition-colors"
                        title={`Review ${usable} in the routing editor`}
                        onClick={() => setRoute(usable)}
                      >
                        Use this route
                      </button>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        </>
      )}
      {error && (
        <p className="text-xs text-destructive" role="alert">
          {error}
        </p>
      )}
      <Button size="sm" variant="outline" onClick={() => void load()} disabled={loading}>
        {loading ? 'Loading...' : data ? 'Reload routes' : 'Load routes'}
      </Button>
      <ContactRoutingOverrideModal
        open={route !== null}
        onClose={() => setRoute(null)}
        contact={contact}
        initialRoute={route ?? undefined}
        onSaved={(message) => toast.success(message)}
        onError={(message) => toast.error(message)}
      />
    </div>
  );
}
