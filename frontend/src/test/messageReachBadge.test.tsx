import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { MessageReachBadge } from '../components/MessageReachBadge';
import { refreshNetworkStatus } from '../stores/networkStore';
import type { Message, MessageReach } from '../types';

const mocks = vi.hoisted(() => ({ getNetworkStatus: vi.fn(), getNetworkReach: vi.fn() }));
vi.mock('../api', () => ({ api: mocks }));
vi.mock('../components/network/NetworkPacketButton', () => ({
  NetworkPacketDialog: ({ messageId, note }: { messageId: number; note?: string }) => (
    <div role="dialog">
      message {messageId}. {note}
    </div>
  ),
}));

const HEARD = /Heard by 3 network observers, up to 4 hops/;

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

    const marks = screen.getAllByRole('button', { name: HEARD });
    expect(marks.map((mark) => mark.textContent)).toEqual(['3', '3']);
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
    const { title } = screen.getByRole('button', { name: HEARD });
    expect(title).toContain('No ACK yet');
    expect(title).toMatch(/2[.,]5km from the recipient/);
  });

  it('opens the full information when pressed, with what only it knows', async () => {
    answerWith(reach({ nearest_to_recipient_km: 2.5 }));
    const dm = message({ type: 'PRIV' });
    render(<MessageReachBadge message={dm} />);
    await advance(1);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: HEARD }));
      await vi.dynamicImportSettled();
    });

    expect(screen.getByRole('dialog').textContent).toContain(`message ${dm.id}. No ACK yet`);
  });

  it('does not present missing observations as a failed delivery', async () => {
    answerWith(reach({ observer_count: 0, max_hops: 0 }));
    render(<MessageReachBadge message={message({ type: 'PRIV' })} />);
    await advance(1);
    const mark = screen.getByRole('button', { name: /No observer has reported/ });
    expect(mark.title).toContain('may still have arrived');
    expect(mark.textContent).toBe('');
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
