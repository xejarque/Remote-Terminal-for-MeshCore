import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { publishBbsLine } from '../firmware/bbs/bus';
import { BbsView } from '../firmware/bbs/BbsView';
import { bbsApi } from '../firmware/bbs/transport';
import { setLang } from '../firmware/i18n';
import type { Contact } from '../types';

const KEY = 'ab'.repeat(32);
const contacts = [
  { public_key: KEY, name: 'Montjuïc BBS' },
  { public_key: 'cd'.repeat(32), name: 'Anna' },
] as Contact[];

/** Answer each line the way a BBS node would, over the "WebSocket". */
function fakeBbs() {
  return vi.spyOn(bbsApi, 'send').mockImplementation(async (publicKey, _session, line) => {
    const [, command, seq] = line.split(':');
    const payload =
      command === 'HELLO' ? 'v=1;acc=open;mail=2;turn=0;b=1;n=Montjuic;m=Hola' : '1:general:3';
    queueMicrotask(() =>
      publishBbsLine({ public_key: publicKey, line: `@B1:OK:${seq}:1/1:${payload}` })
    );
    return { status: 'sent' };
  });
}

describe('BBS view', () => {
  beforeEach(() => {
    setLang('es');
    vi.spyOn(bbsApi, 'openSession').mockResolvedValue({ session: 's', first_sequence: 1001 });
  });
  afterEach(() => vi.restoreAllMocks());

  it('offers BBS nodes only and selects none by itself', () => {
    render(<BbsView contacts={contacts} />);
    expect(screen.getByRole('combobox')).toHaveValue('');
    expect(screen.queryByRole('option', { name: 'Anna' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Entrar' })).toBeDisabled();
  });

  it('says hello with its own sequence block and lists the boards on request', async () => {
    const send = fakeBbs();
    render(<BbsView contacts={contacts} />);
    fireEvent.change(screen.getByRole('combobox'), { target: { value: KEY } });
    fireEvent.click(screen.getByRole('button', { name: 'Entrar' }));
    expect(await screen.findByText('Hola')).toBeInTheDocument();
    expect(send).toHaveBeenCalledWith(KEY, 's', '@B1:HELLO:1001');

    fireEvent.click(screen.getByRole('button', { name: 'Actualizar' }));
    expect(await screen.findByRole('button', { name: 'general (3)' })).toBeInTheDocument();
    await waitFor(() => expect(send).toHaveBeenCalledWith(KEY, 's', '@B1:LIST:1002:boards:1'));
  });
});
