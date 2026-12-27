import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { api } from '../api';
import { MessageList } from '../components/MessageList';
import { NetworkPacketPanel } from '../components/network/NetworkPacketPanel';
import { PathModal } from '../components/PathModal';
import { RawPacketInspectorDialog } from '../components/RawPacketDetailModal';
import { refreshNetworkStatus } from '../stores/networkStore';
import type { Message, NetworkPacket, NetworkStatus, RawPacket } from '../types';

vi.mock('react-leaflet', () => ({
  MapContainer: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  TileLayer: () => null,
  Tooltip: () => null,
  Marker: () => <div data-testid="marker" />,
  CircleMarker: () => <div data-testid="circle" />,
  Polyline: ({ pathOptions }: { pathOptions: { opacity: number } }) => (
    <div data-testid="line" data-opacity={pathOptions.opacity} />
  ),
  useMap: () => ({ fitBounds: vi.fn(), setView: vi.fn() }),
}));

const STATUS_ON: NetworkStatus = {
  enabled: true,
  analyzer_url: 'https://analyzer.example',
  analyzer_reachable: true,
  mqtt_sources: [],
};
const STATUS_OFF: NetworkStatus = { ...STATUS_ON, enabled: false, analyzer_reachable: null };

const PACKET: NetworkPacket = {
  hash: 'abcd',
  found: true,
  observations: [
    {
      observer_id: 'E1'.repeat(32),
      observer_name: 'Montseny',
      iata: 'BCN',
      snr: 7.25,
      rssi: -80,
      heard_at: 1000,
      delay: 0,
      hops: [],
      observer: { prefix: '', public_key: null, name: null, lat: 41.7, lon: 2.4, ambiguous: false },
      source: 'analyzer',
    },
    {
      observer_id: 'E2'.repeat(32),
      observer_name: 'Tibidabo',
      iata: null,
      snr: null,
      rssi: null,
      heard_at: 1003.2,
      delay: 3.2,
      hops: [
        { prefix: '0a', public_key: 'a', name: 'Relay', lat: 41.5, lon: 2.2, ambiguous: false },
        { prefix: '0b', public_key: null, name: null, lat: null, lon: null, ambiguous: true },
      ],
      observer: { prefix: '', public_key: null, name: null, lat: 41.4, lon: 2.1, ambiguous: false },
      source: 'mqtt',
    },
  ],
  observer_count: 2,
  max_hops: 2,
  first_heard_at: 1000,
  origin: { prefix: '01', public_key: 'o', name: 'Me', lat: 41.6, lon: 2.3, ambiguous: false },
  analyzer_url: 'https://analyzer.example/#/packets/abcd',
  analyzer_map_url: 'https://analyzer.example/#/map?packet=abcd',
  sources: ['analyzer', 'mqtt'],
  error: null,
  unavailable_reason: null,
};

const RAW_PACKET: RawPacket = {
  id: 42,
  timestamp: 1_700_000_000,
  data: '15833fa002860ccae0eed9ca78b9ab0775d477c1f6490a398bf4edc75240',
  decrypted: false,
  payload_type: 'GroupText',
  rssi: -72,
  snr: 5.5,
  decrypted_info: null,
};

async function setStatus(status: NetworkStatus) {
  vi.spyOn(api, 'getNetworkStatus').mockResolvedValue(status);
  await act(() => refreshNetworkStatus());
}

/** Radix tabs activate on mousedown */
function openTab(name: string) {
  fireEvent.mouseDown(screen.getByRole('tab', { name }), { button: 0 });
}

beforeEach(() => {
  vi.restoreAllMocks();
});

describe('NetworkPacketPanel', () => {
  it('summarises the packet, links to the analyzer and lists observers', async () => {
    const load = vi.spyOn(api, 'getNetworkForMessage').mockResolvedValue(PACKET);
    render(<NetworkPacketPanel messageId={7} packetId={9} />);

    expect(await screen.findByText('2 observers, max 2 hops')).toBeInTheDocument();
    expect(load).toHaveBeenCalledWith(7);
    const link = screen.getByRole('link', { name: 'Open in Analyzer' });
    expect(link).toHaveAttribute('href', PACKET.analyzer_url);
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAttribute('rel', 'noreferrer');

    const rows = within(screen.getByRole('list', { name: 'Observers' })).getAllByRole('listitem');
    expect(rows[0]).toHaveTextContent(/Montseny.*\+0\.0s.*direct.*Analyzer.*7\.3 dB SNR.*-80 dBm/);
    expect(rows[1]).toHaveTextContent(/Tibidabo.*\+3\.2s.*2 hops.*MQTT.*Relay → 0b \(ambiguous\)/);
  });

  it('shows why nothing could be looked up', async () => {
    vi.spyOn(api, 'getNetworkForRawPacket').mockResolvedValue({
      ...PACKET,
      found: false,
      observations: [],
      unavailable_reason: 'The stored packet was purged.',
    });
    render(<NetworkPacketPanel packetId={9} />);
    expect(await screen.findByText('The stored packet was purged.')).toBeInTheDocument();
    expect(screen.queryByRole('tab')).not.toBeInTheDocument();
  });

  it('shows an analyzer failure next to what is still known', async () => {
    vi.spyOn(api, 'getNetworkForMessage').mockResolvedValue({ ...PACKET, error: 'Timed out' });
    render(<NetworkPacketPanel messageId={7} />);
    expect(await screen.findByRole('alert')).toHaveTextContent('Timed out');
    expect(screen.getByText('Montseny')).toBeInTheDocument();
  });

  it('refreshes, keeping the loaded data when the refresh fails', async () => {
    const load = vi.spyOn(api, 'getNetworkForMessage').mockResolvedValueOnce(PACKET);
    render(<NetworkPacketPanel messageId={7} />);
    await screen.findByText('Montseny');
    load.mockRejectedValueOnce(new Error('Offline'));
    fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Offline');
    expect(screen.getByText('Montseny')).toBeInTheDocument();
  });

  it('draws every route and dims the others when one is highlighted', async () => {
    vi.spyOn(api, 'getNetworkForMessage').mockResolvedValue(PACKET);
    render(<NetworkPacketPanel messageId={7} />);
    await screen.findByText('Montseny');
    openTab('Map');
    expect(screen.getAllByTestId('line')).toHaveLength(2);
    fireEvent.click(screen.getByRole('button', { name: /Tibidabo/ }));
    expect(screen.getAllByTestId('line').map((line) => line.dataset.opacity)).toEqual([
      '0.15',
      '1',
    ]);
    fireEvent.click(screen.getByRole('button', { name: 'Show all' }));
    expect(screen.getAllByTestId('line')[0].dataset.opacity).toBe('0.75');
  });

  it('lists observers as the replay reaches them', async () => {
    vi.spyOn(api, 'getNetworkForMessage').mockResolvedValue(PACKET);
    render(<NetworkPacketPanel messageId={7} />);
    await screen.findByText('Montseny');
    openTab('Replay');
    const position = screen.getByRole('slider', { name: 'Replay position' });
    fireEvent.change(position, { target: { value: '1001' } });
    const heard = screen.getByRole('list', { name: 'Heard so far' });
    expect(
      within(heard)
        .getAllByRole('listitem')
        .map((row) => row.textContent)
    ).toEqual(['Montseny+0.0s']);
    // Seeking pauses
    expect(screen.getByRole('button', { name: 'Play' })).toBeInTheDocument();
    fireEvent.change(position, { target: { value: position.getAttribute('max') } });
    expect(screen.getByText('Heard 2 of 2')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Restart' }));
    expect(screen.getByText('Heard 0 of 2')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Pause' })).toBeInTheDocument();
    await waitFor(() => expect(Number((position as HTMLInputElement).value)).toBeGreaterThan(0));
  });

  it('draws the hop graph', async () => {
    vi.spyOn(api, 'getNetworkForMessage').mockResolvedValue(PACKET);
    render(<NetworkPacketPanel messageId={7} />);
    await screen.findByText('Montseny');
    openTab('Hop graph');
    const graph = screen.getByRole('region', { name: 'Hop graph' });
    expect(graph.querySelectorAll('[data-kind="hop"]')).toHaveLength(2);
    expect(graph.querySelectorAll('[data-kind="observer"]')).toHaveLength(2);
    expect(graph.querySelectorAll('path')).toHaveLength(4);
  });
});

describe('opening the network view', () => {
  const pathModal = (
    <PathModal
      open
      onClose={vi.fn()}
      paths={[]}
      senderInfo={{ name: 'Me', publicKeyOrPrefix: 'aa', lat: null, lon: null }}
      contacts={[]}
      config={null}
      messageId={7}
      isOutgoingChan
    />
  );
  const inspector = (source: Parameters<typeof RawPacketInspectorDialog>[0]['source']) => (
    <RawPacketInspectorDialog
      open
      onOpenChange={vi.fn()}
      channels={[]}
      source={source}
      title="Packet"
      description="Packet"
    />
  );

  it('is offered for a message without echoes', async () => {
    await setStatus(STATUS_ON);
    const load = vi.spyOn(api, 'getNetworkForMessage').mockResolvedValue(PACKET);
    render(pathModal);
    fireEvent.click(screen.getByRole('button', { name: 'Network View' }));
    expect(await screen.findByText('2 observers, max 2 hops')).toBeInTheDocument();
    expect(load).toHaveBeenCalledWith(7);
  });

  it('is offered for stored packets but not for pasted hex', async () => {
    await setStatus(STATUS_ON);
    const load = vi.spyOn(api, 'getNetworkForRawPacket').mockResolvedValue(PACKET);
    const { rerender } = render(inspector({ kind: 'paste' }));
    fireEvent.change(screen.getByLabelText('Packet Hex'), { target: { value: RAW_PACKET.data } });
    expect(await screen.findByText('Full packet hex')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Network View' })).not.toBeInTheDocument();

    rerender(inspector({ kind: 'packet', packet: RAW_PACKET }));
    fireEvent.click(screen.getByRole('button', { name: 'Network View' }));
    await screen.findByText('2 observers, max 2 hops');
    expect(load).toHaveBeenCalledWith(42);
  });

  it('is hidden while the network view is off', async () => {
    await setStatus(STATUS_OFF);
    render(pathModal);
    expect(screen.queryByRole('button', { name: 'Network View' })).not.toBeInTheDocument();
  });

  it('makes the mark of an unacknowledged direct message open its status', async () => {
    const message: Message = {
      id: 7,
      type: 'PRIV',
      conversation_key: 'ab'.repeat(32),
      text: 'Hello',
      sender_timestamp: 1_700_000_000,
      received_at: 1_700_000_001,
      paths: null,
      txt_type: 0,
      signature: null,
      sender_key: null,
      outgoing: true,
      acked: 0,
      sender_name: null,
    };
    const list = <MessageList messages={[message]} contacts={[]} loading={false} />;
    await setStatus(STATUS_OFF);
    render(list);
    expect(screen.queryByRole('button', { name: 'View message status' })).not.toBeInTheDocument();
    await setStatus(STATUS_ON);
    fireEvent.click(screen.getByRole('button', { name: 'View message status' }));
    expect(screen.getByRole('button', { name: 'Network View' })).toBeInTheDocument();
  });
});
