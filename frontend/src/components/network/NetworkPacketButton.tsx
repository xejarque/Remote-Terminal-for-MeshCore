import { lazy, Suspense, useState } from 'react';
import { RadioTower } from 'lucide-react';

import { isNetworkAvailable, useNetworkStatus } from '../../stores/networkStore';
import { Button } from '../ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '../ui/dialog';
import type { NetworkPacketSource } from './NetworkPacketPanel';

const NetworkPacketPanel = lazy(() =>
  import('./NetworkPacketPanel').then((m) => ({ default: m.NetworkPacketPanel }))
);

interface NetworkPacketButtonProps extends NetworkPacketSource {
  className?: string;
  /** Portal target; see `DialogContent`. */
  container?: HTMLElement | null;
}

interface NetworkPacketDialogProps extends NetworkPacketSource {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  container?: HTMLElement | null;
  /** Something the caller knows about this message that the network does not */
  note?: string;
}

export function NetworkPacketDialog({
  open,
  onOpenChange,
  messageId,
  packetId,
  container,
  note,
}: NetworkPacketDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        container={container}
        className="flex h-[92dvh] max-w-[min(96vw,72rem)] flex-col gap-0 overflow-hidden p-0"
      >
        <DialogHeader className="border-b border-border px-5 py-3">
          <DialogTitle>Network View</DialogTitle>
          <DialogDescription>Who else on the mesh heard this packet, and how.</DialogDescription>
          {note && <p className="text-sm text-warning">{note}</p>}
        </DialogHeader>
        <Suspense
          fallback={<div className="p-6 text-center text-sm text-muted-foreground">Loading...</div>}
        >
          <NetworkPacketPanel
            key={`${messageId}-${packetId}`}
            messageId={messageId}
            packetId={packetId}
          />
        </Suspense>
      </DialogContent>
    </Dialog>
  );
}

/** Opens the network view of a message or stored packet. Renders nothing while the view is off. */
export function NetworkPacketButton({
  messageId,
  packetId,
  className,
  container,
}: NetworkPacketButtonProps) {
  const available = isNetworkAvailable(useNetworkStatus());
  const [open, setOpen] = useState(false);
  if (!available) return null;

  return (
    <>
      <Button type="button" variant="outline" className={className} onClick={() => setOpen(true)}>
        <RadioTower className="mr-2 h-4 w-4" aria-hidden="true" />
        Network View
      </Button>
      <NetworkPacketDialog
        open={open}
        onOpenChange={setOpen}
        messageId={messageId}
        packetId={packetId}
        container={container}
      />
    </>
  );
}
