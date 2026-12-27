import { lazy, Suspense, useState } from 'react';
import { RadioTower } from 'lucide-react';

import { useDistanceUnit } from '../contexts/DistanceUnitContext';
import { useMessageReach } from '../hooks/useMessageReach';
import { isNetworkAvailable, useNetworkStatus } from '../stores/networkStore';
import type { Message } from '../types';
import { cn } from '@/lib/utils';
import { formatDistance } from '../utils/pathUtils';

// Analyzers forget old packets, so an empty answer about one means nothing
const EMPTY_RESULT_MAX_AGE_SECONDS = 24 * 60 * 60;

const plural = (count: number, noun: string) => `${count} ${noun}${count === 1 ? '' : 's'}`;

const NetworkPacketDialog = lazy(() =>
  import('./network/NetworkPacketButton').then((m) => ({ default: m.NetworkPacketDialog }))
);

/**
 * How far a message we sent got: a compact mark that opens the network view,
 * so the delivery line stays short.
 */
export function MessageReachBadge({ message }: { message: Message }) {
  const { distanceUnit } = useDistanceUnit();
  const available = isNetworkAvailable(useNetworkStatus());
  const reach = useMessageReach(message.id, message.received_at, available);
  const [open, setOpen] = useState(false);
  if (!reach?.available) return null;

  const heard = reach.observer_count > 0;
  if (!heard && Date.now() / 1000 - message.received_at > EMPTY_RESULT_MAX_AGE_SECONDS) {
    return null;
  }

  const summary = heard
    ? [
        `Heard by ${plural(reach.observer_count, 'network observer')}, up to ${plural(reach.max_hops, 'hop')}.`,
      ]
    : [
        'No observer has reported this packet. Observers cover only part of the mesh, so it may still have arrived.',
      ];
  // The network view does not know about ACKs or the recipient, so it is told
  let note: string | undefined;
  if (heard && message.type === 'PRIV' && message.acked === 0) {
    const parts = [`No ACK yet, but it travelled up to ${plural(reach.max_hops, 'hop')}.`];
    if (reach.nearest_to_recipient_km !== null) {
      parts.push(
        `The closest observer that heard it is ${formatDistance(reach.nearest_to_recipient_km, distanceUnit)} from the recipient.`
      );
    }
    note = parts.join(' ');
    summary.push(note);
  }

  return (
    <>
      <button
        type="button"
        // Set in the same type as the echo mark next to it; only the glyph differs
        className={cn(
          'ml-1.5 rounded text-muted-foreground hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
          !heard && 'opacity-50'
        )}
        title={summary.join(' ')}
        aria-label={`${summary.join(' ')} View details`}
        onClick={(event) => {
          event.stopPropagation();
          setOpen(true);
        }}
      >
        <RadioTower
          className={cn('inline h-[1em] w-[1em] align-[-0.14em]', heard && 'mr-0.5')}
          aria-hidden="true"
        />
        {heard && reach.observer_count}
      </button>
      {open && (
        <Suspense fallback={null}>
          <NetworkPacketDialog open onOpenChange={setOpen} messageId={message.id} note={note} />
        </Suspense>
      )}
    </>
  );
}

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
