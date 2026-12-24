import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { publishBbsLine } from '../firmware/bbs/bus';
import { BbsView } from '../firmware/bbs/BbsView';
import { bbsErrorText } from '../firmware/bbs/errors';
import { textBudget } from '../firmware/bbs/common';
import { bbsApi } from '../firmware/bbs/transport';
import { setLang } from '../firmware/i18n';
import type { Contact } from '../types';

const KEY = 'ab'.repeat(32);
const contact = (public_key: string, name: string, type = 1) =>
  ({ public_key, name, type, direct_path_len: -1 }) as Contact;
const contacts = [
  contact(KEY, 'Montjuïc BBS'),
  contact('cd'.repeat(32), 'Anna'),
  contact('ef'.repeat(32), 'ZBBS Montjuïc', 2),
];

const HELLO = 'v=1;acc=open;mail=2;turn=0;b=1;n=Montjuic;m=Hola';
type Reply = string | { refused: string };

/** Answer each line the way a BBS node would, over the "WebSocket". */
function fakeBbs(replies: Record<string, Reply | (() => Reply)> = {}) {
  return vi.spyOn(bbsApi, 'send').mockImplementation(async (publicKey, _session, line) => {
    const [, command, seq, ...args] = line.split(':');
    const found = replies[`${command}:${args.join(':')}`] ?? replies[command];
    const reply =
      (typeof found === 'function' ? found() : found) ??
      (command === 'HELLO' ? HELLO : '1:general:3');
    const text =
      typeof reply === 'string'
        ? `@B1:OK:${seq}:1/1:${reply}`
        : `@B1:ERR:${seq}:0/0:${reply.refused}`;
    queueMicrotask(() => publishBbsLine({ public_key: publicKey, line: text }));
    return { status: 'sent' };
  });
}

function connect() {
  render(<BbsView contacts={contacts} />);
  fireEvent.change(screen.getByRole('combobox'), { target: { value: KEY } });
  fireEvent.click(screen.getByRole('button', { name: 'Entrar' }));
}

const lines = (send: ReturnType<typeof fakeBbs>) =>
  send.mock.calls.map(([, , line]) => line.replace(/^@B1:([A-Z_]+):\d+/, '$1'));

describe('BBS view', () => {
  beforeEach(() => {
    setLang('es');
    vi.spyOn(bbsApi, 'openSession').mockResolvedValue({ session: 's', first_sequence: 1001 });
    vi.spyOn(window, 'confirm').mockReturnValue(true);
  });
  afterEach(() => vi.restoreAllMocks());

  it('offers BBS identities, not the repeater that hosts one, and selects none by itself', () => {
    render(<BbsView contacts={contacts} />);
    expect(screen.getByRole('combobox')).toHaveValue('');
    expect(screen.getByRole('option', { name: 'Montjuïc BBS' })).toBeInTheDocument();
    expect(screen.queryByRole('option', { name: 'Anna' })).not.toBeInTheDocument();
    expect(screen.queryByRole('option', { name: 'ZBBS Montjuïc' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Entrar' })).toBeDisabled();
  });

  it('says hello with its own sequence block and then lists the boards', async () => {
    const send = fakeBbs();
    connect();
    expect(await screen.findByText('Hola')).toBeInTheDocument();
    expect(send).toHaveBeenCalledWith(KEY, 's', '@B1:HELLO:1001');
    expect(await screen.findByRole('button', { name: 'general (3)' })).toBeInTheDocument();
    expect(send).toHaveBeenCalledWith(KEY, 's', '@B1:LIST:1002:boards:1');
  });

  it('asks for the password when a private BBS refuses the greeting', async () => {
    let authed = false;
    const send = fakeBbs({
      HELLO: () => (authed ? HELLO : { refused: 'AUTH_REQ' }),
      PASS: () => {
        authed = true;
        return 'authed=1';
      },
    });
    connect();
    fireEvent.change(await screen.findByLabelText('Contraseña de la BBS'), {
      target: { value: 'radio' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Iniciar sesión' }));
    expect(await screen.findByText('Hola')).toBeInTheDocument();
    expect(lines(send).slice(0, 3)).toEqual(['HELLO', 'PASS:radio', 'HELLO']);
  });

  it('lets the user delete their own posts only', async () => {
    const send = fakeBbs({ READ: '4@Montjuic:mío|3@Anna:suyo', POST_DEL: 'deleted' });
    connect();
    fireEvent.click(await screen.findByRole('button', { name: 'general (3)' }));
    expect(await screen.findByText('suyo')).toBeInTheDocument();
    const remove = screen.getByRole('button', { name: 'Quitar' });
    await waitFor(() => expect(remove).toBeEnabled());
    fireEvent.click(remove);
    await waitFor(() => expect(lines(send)).toContain('POST_DEL:1:4'));
  });

  it('keeps an opened section when coming back to it', async () => {
    const send = fakeBbs({ 'LIST:users:1': 'anna:-' });
    connect();
    await screen.findByRole('button', { name: 'general (3)' });
    fireEvent.click(screen.getByRole('tab', { name: 'Directorio' }));
    expect(await screen.findByText('anna')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('tab', { name: 'Tablones' }));
    fireEvent.click(screen.getByRole('tab', { name: 'Directorio' }));
    expect(screen.getByText('anna')).toBeVisible();
    expect(lines(send).filter((line) => line === 'LIST:users:1')).toHaveLength(1);
  });

  it('plays a mini game', async () => {
    const send = fakeBbs({
      'DOOR:trivia:': '¿Capital? a)Roma b)París c)Lima (/trivia a|b|c)',
      'DOOR:trivia:b': 'Fallo (a)',
    });
    connect();
    await screen.findByRole('button', { name: 'general (3)' });
    fireEvent.click(screen.getByRole('tab', { name: 'Minijuegos' }));
    fireEvent.click(screen.getByRole('button', { name: 'Trivia' }));
    fireEvent.click(screen.getByRole('button', { name: 'Nueva partida' }));
    fireEvent.click(await screen.findByRole('button', { name: 'París' }));
    expect(await screen.findByText('Fallo (a)')).toBeInTheDocument();
    expect(lines(send)).toContain('DOOR:trivia:b');
  });

  it('moves a chess piece by picking its squares', async () => {
    const start = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
    const send = fakeBbs({
      'LIST:games:1': 'c7*bot:0',
      GAME_STATE: `c;7;0;w;-;${start}`,
      GAME_MOVE: 'c;7;0;b;e2e4;rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1',
    });
    connect();
    await screen.findByRole('button', { name: 'general (3)' });
    fireEvent.click(screen.getByRole('tab', { name: 'Partidas' }));
    const entry = await screen.findByRole('button', { name: /#7/ });
    await waitFor(() => expect(entry).toBeEnabled());
    fireEvent.click(entry);
    const from = await screen.findByTitle('e2');
    await waitFor(() => expect(from).toBeEnabled());
    fireEvent.click(from);
    fireEvent.click(screen.getByTitle('e4'));
    await waitFor(() => expect(lines(send)).toContain('GAME_MOVE:c:7:e2e4'));
    expect(await screen.findByText('Esperando al rival')).toBeInTheDocument();
  });

  it('drops a call that was hung up', async () => {
    vi.spyOn(bbsApi, 'send').mockResolvedValue({ status: 'sent' });
    connect();
    fireEvent.click(await screen.findByRole('button', { name: 'Colgar' }));
    expect(screen.getByRole('button', { name: 'Entrar' })).toBeEnabled();
  });
});

describe('BBS texts', () => {
  it('leaves room for the command in the radio message', () => {
    expect(textBudget('POST:1:', 128)).toBe(128);
    expect(textBudget(`MAIL_SEND:${'x'.repeat(31)}:`, 128)).toBeLessThan(128);
  });

  it('does not invite to repeat a write without confirmation', () => {
    const timeout = new Error('Timeout waiting for POST (seq=1)');
    expect(bbsErrorText(timeout, 'es', true)).toContain('antes de repetirlo');
    expect(bbsErrorText(new Error('POST failed: RATE_LIMIT'), 'en')).toContain('Too fast');
  });
});
