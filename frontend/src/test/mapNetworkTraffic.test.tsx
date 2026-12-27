import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { MapView } from '../components/MapView';
import { publishNetworkPacket, refreshNetworkStatus } from '../stores/networkStore';

const mocks = vi.hoisted(() => ({
  getNetworkStatus: vi.fn(),
  watchNetworkTraffic: vi.fn(),
  project: vi.fn(() => ({ x: 0, y: 0 })),
}));
vi.mock('../api', () => ({ api: mocks }));

vi.mock('react-leaflet', () => {
  const Pass = ({ children }: { children?: React.ReactNode }) => <div>{children}</div>;
  const map = {
    setView: vi.fn(),
    fitBounds: vi.fn(),
    setMaxZoom: vi.fn(),
    getZoom: () => 2,
    getContainer: () => document.body,
    getSize: () => ({ x: 100, y: 100 }),
    latLngToContainerPoint: mocks.project,
    on: vi.fn(),
    off: vi.fn(),
  };
  return {
    MapContainer: Pass,
    TileLayer: () => null,
    CircleMarker: Pass,
    Popup: Pass,
    Polyline: () => null,
    LayersControl: Object.assign(Pass, { BaseLayer: Pass }),
    useMap: () => map,
    useMapEvents: () => null,
  };
});

async function setSources(count: number) {
  mocks.getNetworkStatus.mockResolvedValue({
    enabled: false,
    analyzer_url: '',
    analyzer_reachable: null,
    mqtt_sources: Array.from({ length: count }, () => ({
      name: 'Community',
      connected: true,
      received: 0,
      error: null,
    })),
  });
  await act(() => refreshNetworkStatus());
}

describe('MapView network traffic', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.clearAllMocks();
    mocks.watchNetworkTraffic.mockResolvedValue(undefined);
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
      clearRect: vi.fn(),
      save: vi.fn(),
      scale: vi.fn(),
      restore: vi.fn(),
    } as unknown as null);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('is not offered without a source of observations', async () => {
    await setSources(0);
    render(<MapView contacts={[]} />);
    expect(screen.queryByLabelText('Network traffic')).not.toBeInTheDocument();
  });

  it('keeps the feed alive and draws packets only while switched on', async () => {
    await setSources(1);
    render(<MapView contacts={[]} />);
    const toggle = screen.getByLabelText('Network traffic');
    expect(mocks.watchNetworkTraffic).not.toHaveBeenCalled();

    fireEvent.click(toggle);
    expect(mocks.watchNetworkTraffic).toHaveBeenCalledTimes(1);
    act(() =>
      publishNetworkPacket({
        hash: 'aa',
        points: [
          [41, 2],
          [42, 3],
        ],
      })
    );
    await act(() => vi.advanceTimersByTimeAsync(100));
    expect(mocks.project).toHaveBeenCalled();

    await act(() => vi.advanceTimersByTimeAsync(60_000));
    expect(mocks.watchNetworkTraffic).toHaveBeenCalledTimes(3);

    fireEvent.click(toggle);
    await act(() => vi.advanceTimersByTimeAsync(60_000));
    expect(mocks.watchNetworkTraffic).toHaveBeenCalledTimes(3);
  });
});
