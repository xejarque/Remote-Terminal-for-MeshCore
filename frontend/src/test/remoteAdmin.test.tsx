import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '../api';
import { toast } from '../components/ui/sonner';
import { firmwareApi, type FirmwareCommand } from '../firmware/api';
import { setLang } from '../firmware/i18n';
import { MeshtacoreRemote } from '../firmware/MeshtacoreRemote';
import { RemoteZephtaCorePanel } from '../firmware/RemoteZephtaCorePanel';

const erase: FirmwareCommand = {
  id: 'erase',
  group: 'system',
  kind: 'action',
  read: null,
  write: 'erase',
  params: [],
  risk: 'danger',
  secret: false,
  title: { es: 'Borrar', en: 'Erase' },
  help: { es: 'Borrar', en: 'Erase' },
};

const answer = (response: string) => ({ command: '', response, sender_timestamp: null });

describe('remote administration', () => {
  beforeEach(() => setLang('en'));
  afterEach(() => vi.restoreAllMocks());

  it('refuses to open on a node that is not ZephtaCore', async () => {
    vi.spyOn(api, 'sendRepeaterCommand').mockResolvedValue(answer('v1.9.0'));
    const catalog = vi.spyOn(firmwareApi, 'remoteCatalog');
    render(<RemoteZephtaCorePanel publicKey="ab" />);
    fireEvent.click(screen.getByRole('button', { name: 'Open settings' }));
    await waitFor(() => expect(api.sendRepeaterCommand).toHaveBeenCalledWith('ab', 'ver'));
    expect(catalog).not.toHaveBeenCalled();
  });

  it('asks before a dangerous remote command', async () => {
    const send = vi.spyOn(api, 'sendRepeaterCommand').mockResolvedValue(answer('v1.19.1-ztc.2'));
    vi.spyOn(firmwareApi, 'remoteCatalog').mockResolvedValue({
      firmware: 'zephtacore',
      commands: [erase],
    });
    vi.spyOn(firmwareApi, 'render').mockResolvedValue({ command: 'erase' });
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);

    render(<RemoteZephtaCorePanel publicKey="ab" />);
    fireEvent.click(screen.getByRole('button', { name: 'Open settings' }));
    fireEvent.click(await screen.findByRole('button', { name: /System/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Run' }));
    await waitFor(() => expect(confirm).toHaveBeenCalled());
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('does not take silence for success, nor for a value', async () => {
    const relay: FirmwareCommand = {
      ...erase,
      id: 'repeat',
      kind: 'setting',
      read: 'get repeat',
      write: 'set repeat {value}',
      params: [{ key: 'value', type: 'toggle' }],
      risk: 'change',
      title: { es: 'Repetir', en: 'Repeat' },
    };
    const silence = '(no response - command may have been processed)';
    vi.spyOn(api, 'sendRepeaterCommand').mockImplementation(async (_key, command) =>
      answer(command === 'ver' ? 'v1.19.1-ztc.2' : silence)
    );
    vi.spyOn(firmwareApi, 'remoteCatalog').mockResolvedValue({
      firmware: 'zephtacore',
      commands: [relay],
    });
    vi.spyOn(firmwareApi, 'render').mockResolvedValue({ command: 'set repeat on' });
    const success = vi.spyOn(toast, 'success');
    const error = vi.spyOn(toast, 'error');

    render(<RemoteZephtaCorePanel publicKey="ab" />);
    fireEvent.click(screen.getByRole('button', { name: 'Open settings' }));
    fireEvent.click(await screen.findByRole('button', { name: /System/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Read' }));
    expect(await screen.findByText(silence)).toBeInTheDocument();
    const input = screen.getByRole('combobox', { name: 'Repeat' });
    expect(input).toHaveValue('');

    fireEvent.change(input, { target: { value: 'on' } });
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
    await waitFor(() => expect(error).toHaveBeenCalled());
    expect(success).not.toHaveBeenCalled();
  });

  it('sends a Meshtacore group command only after confirming', async () => {
    const cli = vi
      .spyOn(firmwareApi, 'cli')
      .mockResolvedValue({ command: '', reply: 'MESHTACORE ok', ok: true });
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    render(<MeshtacoreRemote />);
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'group' } });
    fireEvent.change(screen.getByLabelText('Group'), { target: { value: 'relays' } });
    fireEvent.change(screen.getByLabelText('Command, e.g. CONFIG'), { target: { value: 'INFO' } });
    fireEvent.click(screen.getByRole('button', { name: 'Run' }));
    await waitFor(() => expect(cli).toHaveBeenCalledWith('/mtc-group relays INFO', true));
  });
});
