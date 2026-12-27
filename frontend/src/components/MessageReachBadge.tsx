import { lazy, Suspense, useState } from 'react';

import { useDistanceUnit } from '../contexts/DistanceUnitContext';
import { useMessageReach } from '../hooks/useMessageReach';
import { isNetworkAvailable, useNetworkStatus } from '../stores/networkStore';
import type { Message } from '../types';
import { formatDistance } from '../utils/pathUtils';

// Analyzers forget old packets, so an empty answer about one means nothing
const EMPTY_RESULT_MAX_AGE_SECONDS = 24 * 60 * 60;

const plural = (count: number, noun: string) => `${count} ${noun}${count === 1 ? '' : 's'}`;

/** "heard by N observers · H hops" for a message we sent. */
export function MessageReachBadge({ message }: { message: Message }) {
  const { distanceUnit } = useDistanceUnit();
  const available = isNetworkAvailable(useNetworkStatus());
  const reach = useMessageReach(message.id, message.received_at, available);
  if (!reach?.available) return null;

  const unackedDm = message.type === 'PRIV' && message.acked === 0;
  const className = 'ml-1.5 text-[0.625rem] text-muted-foreground';

  if (reach.observer_count === 0) {
    if (Date.now() / 1000 - message.received_at > EMPTY_RESULT_MAX_AGE_SECONDS) return null;
    return (
      <span
        className={className}
        title="No observer has reported this packet. Observers cover only part of the mesh, so it may still have arrived."
      >
        no observer reports
      </span>
    );
  }

  const title = [`Reported by ${plural(reach.observer_count, 'network observer')}.`];
  if (unackedDm) {
    title.push(`No ACK yet, but it travelled up to ${plural(reach.max_hops, 'hop')}.`);
    if (reach.nearest_to_recipient_km !== null) {
      title.push(
        `The closest observer that heard it is ${formatDistance(reach.nearest_to_recipient_km, distanceUnit)} from the recipient.`
      );
    }
  }

  return (
    <span className={className} title={title.join(' ')}>
      heard by {plural(reach.observer_count, 'observer')} · {plural(reach.max_hops, 'hop')}
    </span>
  );
}

const NetworkPacketDialog = lazy(() =>
  import('./network/NetworkPacketButton').then((m) => ({ default: m.NetworkPacketDialog }))
);

/** Marks a message our radio missed and the network supplied; opens its network view. */
export function FromNetworkBadge({ messageId }: { messageId: number }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        className="ml-1.5 align-middle text-[0.625rem] uppercase tracking-wider px-1.5 py-0.5 rounded bg-muted text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        title="Your radio did not hear this message. It was recovered from the network analyzer."
        onClick={() => setOpen(true)}
      >
        from network
      </button>
      {open && (
        <Suspense fallback={null}>
          <NetworkPacketDialog open onOpenChange={setOpen} messageId={messageId} />
        </Suspense>
      )}
    </>
  );
}
