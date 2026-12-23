import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '../api';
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
