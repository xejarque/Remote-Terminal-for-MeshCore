import { act, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { MessageReachBadge } from '../components/MessageReachBadge';
import { refreshNetworkStatus } from '../stores/networkStore';
import type { Message, MessageReach } from '../types';

const mocks = vi.hoisted(() => ({ getNetworkStatus: vi.fn(), getNetworkReach: vi.fn() }));
vi.mock('../api', () => ({ api: mocks }));

const NOW = new Date('2026-01-10T12:00:00Z');
const nowSec = NOW.getTime() / 1000;

let nextId = 1;
function message(overrides: Partial<Message> = {}): Message {
  return {
    id: nextId++,
    type: 'CHAN',
    conversation_key: 'AA',
    text: 'hi',
    received_at: nowSec - 3600,
    outgoing: true,
    acked: 0,
    ...overrides,
  } as Message;
}

function reach(overrides: Partial<MessageReach> = {}): Omit<MessageReach, 'message_id'> {
  return {
    available: true,
    reason: null,
    observer_count: 3,
    observation_count: 5,
    max_hops: 4,
    nearest_to_recipient_km: null,
    ...overrides,
  };
}

function answerWith(result: Omit<MessageReach, 'message_id'>, error: string | null = null) {
  mocks.getNetworkReach.mockImplementation(async (ids: number[]) => ({
    results: ids.map((message_id) => ({ message_id, ...result })),
    error,
  }));
}

async function setEnabled(enabled: boolean) {
  mocks.getNetworkStatus.mockResolvedValue({
    enabled,
    analyzer_url: '',
    analyzer_reachable: enabled || null,
    mqtt_sources: [],
  });
  await act(() => refreshNetworkStatus());
}

const advance = (seconds: number) => act(() => vi.advanceTimersByTimeAsync(seconds * 1000));

describe('MessageReachBadge', () => {
  beforeEach(async () => {
    vi.useFakeTimers({ now: NOW });
    vi.clearAllMocks();
    answerWith(reach());
    await setEnabled(true);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('looks up all rendered messages in one request and never polls old ones', async () => {
    const a = message();
    const b = message();
    render(
      <>
        <MessageReachBadge message={a} />
        <MessageReachBadge message={b} />
      </>
    );
    await advance(1);

    expect(screen.getAllByText('heard by 3 observers · 4 hops')).toHaveLength(2);
    await advance(1000);
    expect(mocks.getNetworkReach.mock.calls).toEqual([[[a.id, b.id]]]);
  });

  it('polls a just-sent message a bounded number of times', async () => {
    render(<MessageReachBadge message={message({ received_at: nowSec })} />);

    await advance(5);
    expect(mocks.getNetworkReach).not.toHaveBeenCalled();
    await advance(6);
    expect(mocks.getNetworkReach).toHaveBeenCalledTimes(1);
    await advance(20);
    expect(mocks.getNetworkReach).toHaveBeenCalledTimes(2);
    await advance(3600);
    expect(mocks.getNetworkReach).toHaveBeenCalledTimes(4);
  });

  it('splits lookups at the 100-message limit', async () => {
    const messages = Array.from({ length: 101 }, () => message());
    render(
      <>
        {messages.map((m) => (
          <MessageReachBadge key={m.id} message={m} />
        ))}
      </>
    );
    await advance(1);
    expect(mocks.getNetworkReach.mock.calls.map(([ids]) => ids.length)).toEqual([100, 1]);
  });

  it('stays quiet and makes no lookups when the network view is off', async () => {
    await setEnabled(false);
    const { container } = render(<MessageReachBadge message={message()} />);
    await advance(400);
    expect(container).toBeEmptyDOMElement();
    expect(mocks.getNetworkReach).not.toHaveBeenCalled();
  });

  it('tells how close an unacknowledged DM got to the recipient', async () => {
    answerWith(reach({ nearest_to_recipient_km: 2.5 }));
    render(<MessageReachBadge message={message({ type: 'PRIV' })} />);
    await advance(1);
    const title = screen.getByText(/heard by 3 observers/).title;
    expect(title).toContain('up to 4 hops');
    expect(title).toMatch(/2[.,]5km from the recipient/);
  });

  it('does not present missing observations as a failed delivery', async () => {
    answerWith(reach({ observer_count: 0, max_hops: 0 }));
    render(<MessageReachBadge message={message({ type: 'PRIV' })} />);
    await advance(1);
    const badge = screen.getByText('no observer reports');
    expect(badge.title).toContain('may still have arrived');
    expect(document.body.innerHTML).not.toMatch(/not delivered/i);
  });

  it('shows nothing when the analyzer failed', async () => {
    answerWith(reach({ observer_count: 0 }), 'timeout');
    const { container } = render(<MessageReachBadge message={message()} />);
    await advance(1);
    expect(mocks.getNetworkReach).toHaveBeenCalled();
    expect(container).toBeEmptyDOMElement();
  });
});
