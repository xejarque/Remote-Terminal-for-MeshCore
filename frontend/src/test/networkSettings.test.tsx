import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { SettingsNetworkSection } from '../components/settings/SettingsNetworkSection';
import { SettingsFanoutSection } from '../components/settings/SettingsFanoutSection';
import type { Contact, NetworkSettings } from '../types';

const mocks = vi.hoisted(() => ({
  getNetworkStatus: vi.fn(),
  getNetworkSettings: vi.fn(),
  updateNetworkSettings: vi.fn(),
  getFanoutConfigs: vi.fn(),
  updateFanoutConfig: vi.fn(),
  getChannels: vi.fn(),
  getContacts: vi.fn(),
}));
vi.mock('../api', () => ({ api: mocks }));

const repeaterKey = 'ab'.repeat(32);
const contacts = [
  { public_key: repeaterKey, name: 'Hilltop', type: 2 },
  { public_key: 'cd'.repeat(32), name: 'Some client', type: 1 },
] as Contact[];

describe('network settings', () => {
  let settings: NetworkSettings;

  beforeEach(() => {
    vi.clearAllMocks();
    settings = { enabled: false, analyzer_url: 'https://analyzer.example', alerts: [] };
    mocks.getNetworkSettings.mockImplementation(async () => settings);
    mocks.updateNetworkSettings.mockImplementation(async (update: Partial<NetworkSettings>) => {
      settings = { ...settings, ...update };
      return settings;
    });
    mocks.getNetworkStatus.mockImplementation(async () => ({
      enabled: settings.enabled,
      analyzer_url: settings.analyzer_url,
      analyzer_reachable: settings.enabled ? true : null,
      mqtt_sources: [
        { name: 'Community', connected: false, received: 12, error: 'The broker refused' },
      ],
    }));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('enables the analyzer and reports live status', async () => {
    render(<SettingsNetworkSection contacts={contacts} />);
    const toggle = await screen.findByLabelText('Use the network analyzer');
    expect(toggle).not.toBeChecked();
    expect(screen.getByText(/direct messages included/)).toBeInTheDocument();
    expect(await screen.findByText('Disconnected · 12 received')).toBeInTheDocument();
    expect(screen.getByText('The broker refused')).toBeInTheDocument();

    fireEvent.click(toggle);

    expect(await screen.findByText('Reachable')).toBeInTheDocument();
    expect(toggle).toBeChecked();
  });

  it('adds and removes a silence alert for a repeater', async () => {
    render(<SettingsNetworkSection contacts={contacts} />);
    const select = await screen.findByLabelText('Repeater or room server');
    expect(screen.queryByRole('option', { name: 'Some client' })).not.toBeInTheDocument();
    fireEvent.change(select, { target: { value: repeaterKey } });
    fireEvent.change(screen.getByLabelText('Silent for (hours)'), { target: { value: '12' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add alert' }));

    expect(await screen.findByText('silent for 12 h')).toBeInTheDocument();
    expect(mocks.updateNetworkSettings).toHaveBeenLastCalledWith({
      alerts: [{ public_key: repeaterKey, hours: 12 }],
    });

    fireEvent.click(screen.getByRole('button', { name: 'Remove alert for Hilltop' }));
    await waitFor(() => expect(screen.queryByText('silent for 12 h')).not.toBeInTheDocument());
    expect(settings.alerts).toEqual([]);
  });

  it('saves the read account of a Community MQTT integration', async () => {
    const config = {
      id: 'c1',
      type: 'mqtt_community',
      name: 'Community',
      enabled: true,
      config: { broker_host: 'broker.example', broker_port: 443, iata: 'BCN' },
      scope: { messages: 'none', raw_packets: 'all' },
      sort_order: 0,
      created_at: 0,
    };
    mocks.getFanoutConfigs.mockResolvedValue([config]);
    mocks.getChannels.mockResolvedValue([]);
    mocks.getContacts.mockResolvedValue([]);
    mocks.updateFanoutConfig.mockResolvedValue(config);
    render(<SettingsFanoutSection health={null} />);

    fireEvent.click(await screen.findByRole('button', { name: 'Edit' }));
    expect(screen.queryByLabelText('Read Username (optional)')).not.toBeInTheDocument();
    fireEvent.click(await screen.findByLabelText('Receive network observations'));
    fireEvent.change(screen.getByLabelText('Read Username (optional)'), {
      target: { value: 'reader' },
    });
    fireEvent.change(screen.getByLabelText('Read Password (optional)'), {
      target: { value: 'example' },
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /save as enabled/i }));
    });

    expect(mocks.updateFanoutConfig.mock.calls[0][1].config).toMatchObject({
      broker_host: 'broker.example',
      subscribe_enabled: true,
      subscribe_username: 'reader',
      subscribe_password: 'example',
    });
  });
});
