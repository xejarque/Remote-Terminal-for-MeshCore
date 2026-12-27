import { useState } from 'react';

import { api } from '../api';
import type { BackfillResult } from '../types';
import { Button } from './ui/button';
import { toast } from './ui/sonner';

const HOUR_OPTIONS = [
  { hours: 6, label: 'Last 6 hours' },
  { hours: 24, label: 'Last 24 hours' },
  { hours: 72, label: 'Last 3 days' },
  { hours: 168, label: 'Last 7 days' },
];

export function ChannelBackfillSection({
  channelKey,
  onRecovered,
}: {
  channelKey: string;
  /** Called when messages were added, so open conversations can be refetched. */
  onRecovered?: () => void;
}) {
  const [hours, setHours] = useState(24);
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState<BackfillResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  const recover = async () => {
    setRunning(true);
    setResult(null);
    setError(null);
    try {
      const next = await api.backfillChannel(channelKey, hours);
      setResult(next);
      if (next.added > 0) {
        toast.success(`Recovered ${next.added} message${next.added === 1 ? '' : 's'}`);
        onRecovered?.();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to recover messages');
    } finally {
      setRunning(false);
    }
  };

  return (
    <div className="px-5 py-3 border-b border-border space-y-2">
      <h3 className="text-[0.625rem] uppercase tracking-wider text-muted-foreground font-medium">
        Recover Missed Messages
      </h3>
      <p className="text-[0.8125rem] text-muted-foreground">
        Look in the network analyzer for messages your radio did not hear. They are decrypted here;
        the channel key is never sent.
      </p>
      <div className="flex gap-2">
        <select
          aria-label="How far back to look"
          value={hours}
          onChange={(e) => setHours(Number(e.target.value))}
          disabled={running}
          className="flex-1 rounded-md border border-input bg-background px-3 py-1 text-sm"
        >
          {HOUR_OPTIONS.map((option) => (
            <option key={option.hours} value={option.hours}>
              {option.label}
            </option>
          ))}
        </select>
        <Button size="sm" variant="outline" onClick={() => void recover()} disabled={running}>
          {running ? 'Searching...' : 'Recover'}
        </Button>
      </div>
      {result && (
        <p className="text-xs text-muted-foreground" role="status">
          Scanned {result.scanned.toLocaleString()} packet{result.scanned === 1 ? '' : 's'}, added{' '}
          {result.added.toLocaleString()} message{result.added === 1 ? '' : 's'}.
          {result.truncated &&
            ' There was too much traffic to scan the whole period; try a shorter one.'}
        </p>
      )}
      {error && (
        <p className="text-xs text-destructive" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
