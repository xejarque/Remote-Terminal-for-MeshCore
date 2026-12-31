import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { api } from '../api';
import { ConnectionDialog } from '../components/ConnectionDialog';
import * as browserRadio from '../utils/browserRadio';
import type { DiscoveredRadio, RadioConnection, ScanKind } from '../types';

const connection: RadioConnection = {
  source: 'server',
  type: 'serial',
  serial_port: '',
  tcp_host: '',
  tcp_port: 5000,
  ble_address: '',
  has_ble_pin: false,
  protocol: 'auto',
};

const usbRadio: DiscoveredRadio = {
  type: 'serial',
  label: 'T-Echo',
  detail: '/dev/ttyACM0',
  protocol: 'auto',
  serial_port: '/dev/ttyACM0',
  tcp_host: '',
  tcp_port: 5000,
  ble_address: '',
  rssi: null,
  current: false,
};

const lending: browserRadio.BrowserRadioState = {
  phase: 'active',
  name: 'MeshCore-Test',
  error: null,
};

describe('ConnectionDialog', () => {
  const onOpenChange = vi.fn();

  beforeEach(() => {
    vi.restoreAllMocks();
    onOpenChange.mockClear();
    vi.spyOn(api, 'getRadioConnection').mockResolvedValue(connection);
    vi.spyOn(api, 'scanForRadios').mockImplementation(async (kind: ScanKind) => ({
      available: true,
      reason: null,
      subnet: null,
      devices: kind === 'usb' ? [usbRadio] : [],
    }));
  });

  const renderDialog = () =>
    render(<ConnectionDialog open onOpenChange={onOpenChange} health={null} />);

  it('lists USB radios and connects to the one picked', async () => {
    const set = vi
      .spyOn(api, 'setRadioConnection')
      .mockResolvedValue({ connection, connected: true, error: null });
    renderDialog();

    fireEvent.click(await screen.findByRole('button', { name: 'Connect to T-Echo' }));

    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
    expect(set).toHaveBeenCalledWith({
      type: 'serial',
      serial_port: '/dev/ttyACM0',
      protocol: 'auto',
    });
  });

  it('stays open and shows why the radio could not be reached', async () => {
    vi.spyOn(api, 'setRadioConnection').mockResolvedValue({
      connection,
      connected: false,
      error: 'Port is busy',
    });
    renderDialog();

    fireEvent.click(await screen.findByRole('button', { name: 'Connect to T-Echo' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Port is busy');
    expect(onOpenChange).not.toHaveBeenCalled();
  });

  it('says what the attempt in progress is waiting for', async () => {
    vi.spyOn(api, 'getRadioConnection').mockResolvedValue({ ...connection, progress: 'pairing' });
    vi.spyOn(api, 'setRadioConnection').mockReturnValue(new Promise(() => {}));
    renderDialog();

    fireEvent.click(await screen.findByRole('button', { name: 'Connect to T-Echo' }));

    expect(
      await screen.findByText(/macOS asks for the PIN in a window/, undefined, { timeout: 3000 })
    ).toBeInTheDocument();
  });

  it('leaves the PIN to the system when the server pairs itself', async () => {
    vi.spyOn(api, 'getRadioConnection').mockResolvedValue({ ...connection, system_pairing: true });
    const user = userEvent.setup();
    renderDialog();

    await user.click(screen.getByRole('tab', { name: 'Bluetooth' }));

    expect(await screen.findByText(/macOS asks for the PIN in its own window/)).toBeInTheDocument();
    expect(screen.queryByLabelText('Pairing PIN')).not.toBeInTheDocument();
  });

  it('only scans the network when asked', async () => {
    const user = userEvent.setup();
    renderDialog();

    await user.click(screen.getByRole('tab', { name: 'WiFi / network' }));
    expect(api.scanForRadios).not.toHaveBeenCalledWith('tcp', expect.anything());

    await user.click(screen.getByRole('button', { name: 'Scan' }));
    expect(api.scanForRadios).toHaveBeenCalledWith('tcp', '');
  });

  it('offers the browser Bluetooth and says why it cannot be used here', async () => {
    renderDialog();
    await userEvent.click(screen.getByRole('tab', { name: 'Bluetooth' }));

    await userEvent.click(screen.getByRole('button', { name: "This browser's" }));

    expect(screen.getByText(/has no Web Bluetooth/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Choose a radio' })).not.toBeInTheDocument();
  });

  it('searches from the server when its Bluetooth is picked before any search', async () => {
    vi.spyOn(browserRadio, 'getBrowserRadioState').mockReturnValue(lending);
    renderDialog();

    await userEvent.click(await screen.findByRole('button', { name: "The server's" }));

    expect(api.scanForRadios).toHaveBeenCalledWith('ble', undefined);
  });
});
