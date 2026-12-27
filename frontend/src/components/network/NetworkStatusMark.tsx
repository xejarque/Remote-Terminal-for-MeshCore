import type { ReactNode } from 'react';

import { isNetworkAvailable, useNetworkStatus } from '../../stores/networkStore';
import { handleKeyboardActivate } from '../../utils/a11y';

interface NetworkStatusMarkProps {
  title?: string;
  onOpen: () => void;
  children: ReactNode;
}

/**
 * Delivery mark of an outgoing message that has no echo paths to show. It is
 * plain text unless the network view can add something, then it opens the
 * message status.
 */
export function NetworkStatusMark({ title, onOpen, children }: NetworkStatusMarkProps) {
  const available = isNetworkAvailable(useNetworkStatus());
  if (!available) {
    return (
      <span className="text-muted-foreground" title={title}>
        {children}
      </span>
    );
  }
  return (
    <span
      className="cursor-pointer text-muted-foreground hover:text-primary"
      role="button"
      tabIndex={0}
      onKeyDown={handleKeyboardActivate}
      onClick={(event) => {
        event.stopPropagation();
        onOpen();
      }}
      title={title ?? 'Message status'}
      aria-label="View message status"
    >
      {children}
    </span>
  );
}
