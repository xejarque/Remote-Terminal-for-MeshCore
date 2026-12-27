import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { ChannelInfoPane } from '../components/ChannelInfoPane';
import { CommonRoutesSection } from '../components/CommonRoutesSection';
import { NetworkCoveragePane } from '../components/repeater/RepeaterNetworkCoveragePane';
import { refreshNetworkStatus } from '../stores/networkStore';
import type { Channel, Contact, NetworkNode } from '../types';
import { routeToNode } from '../utils/networkNodes';

const mocks = vi.hoisted(() => ({
  getNetworkStatus: vi.fn(),
  getChannelDetail: vi.fn(),
  backfillChannel: vi.fn(),
  getNodeCoverage: vi.fn(),
  getCommonRoutes: vi.fn(),
  setContactRoutingOverride: vi.fn(),
}));
vi.mock('../api', () => ({ api: mocks }));
vi.mock('../components/NeighborsMiniMap', () => ({ NeighborsMiniMap: () => null }));

const key = 'ab'.repeat(32);
const contact = {
  public_key: key,
  name: 'Hilltop',
  type: 2,
  lat: null,
  lon: null,
  direct_path: null,
  direct_path_len: -1,
  direct_path_hash_mode: -1,
} as Contact;

const node = (prefix: string, overrides: Partial<NetworkNode> = {}): NetworkNode => ({
  prefix,
  public_key: null,
  name: null,
  lat: null,
  lon: null,
  ambiguous: false,
  ...overrides,
});

async function setEnabled(enabled: boolean) {
  mocks.getNetworkStatus.mockResolvedValue({
    enabled,
    analyzer_url: '',
    analyzer_reachable: null,
    mqtt_sources: [],
  });
  await act(() => refreshNetworkStatus());
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('Recover missed messages', () => {
  const channel = { key: 'AA'.repeat(16), name: '#test', is_hashtag: true } as Channel;
  const pane = (onMessagesRecovered = vi.fn()) => (
    <ChannelInfoPane
      channelKey={channel.key}
      onClose={() => {}}
      channels={[channel]}
      onToggleFavorite={() => {}}
      onMessagesRecovered={onMessagesRecovered}
    />
  );

  beforeEach(() => {
    mocks.getChannelDetail.mockResolvedValue({
      channel,
      message_counts: { last_1h: 0, last_24h: 0, last_48h: 0, last_7d: 0, all_time: 0 },
      first_message_at: null,
      unique_sender_count: 0,
      top_senders_24h: [],
      path_hash_width_24h: { total_packets: 0 },
    });
  });

  it('is hidden while the analyzer is off', async () => {
    await setEnabled(false);
    render(pane());
    expect(await screen.findByText('Add to favorites')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Recover' })).not.toBeInTheDocument();
  });

  it('reports the outcome and asks for a refetch', async () => {
    await setEnabled(true);
    mocks.backfillChannel.mockResolvedValue({
      scanned: 200,
      matched: 5,
      added: 2,
      truncated: true,
    });
    const onRecovered = vi.fn();
    render(pane(onRecovered));

    const select = await screen.findByLabelText('How far back to look');
    expect(select).toHaveValue('24');
    fireEvent.change(select, { target: { value: '72' } });
    fireEvent.click(screen.getByRole('button', { name: 'Recover' }));

    expect(await screen.findByRole('status')).toHaveTextContent(
      /Scanned 200 packets, added 2 messages\..*too much traffic/
    );
    expect(mocks.backfillChannel).toHaveBeenCalledWith(channel.key, 72);
    expect(onRecovered).toHaveBeenCalledTimes(1);
  });

  it('shows the backend explanation on failure', async () => {
    await setEnabled(true);
    mocks.backfillChannel.mockRejectedValue(new Error('Enable the analyzer in Settings first'));
    render(pane());
    fireEvent.click(await screen.findByRole('button', { name: 'Recover' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Enable the analyzer');
  });
});

describe('NetworkCoveragePane', () => {
  it('loads on demand and lists the links', async () => {
    mocks.getNodeCoverage.mockResolvedValue({
      found: true,
      window_days: 7,
      neighbor_degree: 9,
      bidirectional_links: 1,
      direct_observers: null,
      relay_count_24h: 42,
      last_heard: null,
      links: [
        {
          node: node('12', { name: 'Valley' }),
          we_hear: 10,
          they_hear: 20,
          bidirectional: true,
          avg_snr: 4.25,
          distance_km: 12.3,
          last_seen: null,
        },
      ],
    });
    render(<NetworkCoveragePane publicKey={key} contact={contact} />);
    expect(mocks.getNodeCoverage).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Load coverage' }));
    const row = (await screen.findByText('Valley')).closest('tr');
    expect(row).toHaveTextContent(/Valley1020Yes4\.3 dB12[.,]3km/);
    expect(screen.getByText('42')).toBeInTheDocument();
    expect(screen.queryByText('Direct observers')).not.toBeInTheDocument();
  });
});

describe('Common routes', () => {
  it('turns observed paths into a route that leads to the node', () => {
    const self = node('abab', { public_key: key });
    const [a, b] = [node('A1B2'), node('c3d4')];
    expect(routeToNode([a, b, self], key)).toBe('a1b2,c3d4');
    expect(routeToNode([a, self, b], key)).toBe('a1b2');
    expect(routeToNode([self, a, b], key)).toBe('c3d4,a1b2');
    expect(routeToNode([self], key)).toBeNull();
    expect(routeToNode([a, node('ff'), self], key)).toBeNull();
  });

  it('only opens the routing editor, without applying the route', async () => {
    mocks.getCommonRoutes.mockResolvedValue({
      total: 1,
      routes: [
        {
          hops: [node('a1b2', { name: 'Valley' }), node('abab', { public_key: key })],
          count: 7,
          last_seen: null,
        },
      ],
    });
    render(<CommonRoutesSection contact={contact} />);
    fireEvent.click(screen.getByRole('button', { name: 'Load routes' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Use this route' }));

    expect(screen.getByLabelText('Forced route')).toHaveValue('a1b2');
    expect(mocks.setContactRoutingOverride).not.toHaveBeenCalled();

    mocks.setContactRoutingOverride.mockResolvedValue({});
    fireEvent.click(screen.getByRole('button', { name: 'Force a1b2 routing' }));
    await waitFor(() => expect(mocks.setContactRoutingOverride).toHaveBeenCalledWith(key, 'a1b2'));
  });
});
