import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { publishBbsLine } from '../firmware/bbs/bus';
import { BbsView } from '../firmware/bbs/BbsView';
import { mailTextMax, postTextMax } from '../firmware/bbs/core/protocol';
import { bbsErrorText } from '../firmware/bbs/errors';
import { textBudget } from '../firmware/bbs/ui';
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
  fireEvent.click(screen.getByRole('button', { name: /Montjuïc BBS/ }));
}
const button = (name: string | RegExp) => screen.getByRole('button', { name });
const menu = (name: RegExp) =>
  fireEvent.click(
    within(screen.getByRole('navigation', { name: 'BBS' })).getByRole('button', { name })
  );
const boardRow = () => screen.findByRole('button', { name: /#general/ });

const lines = (send: ReturnType<typeof fakeBbs>) =>
  send.mock.calls.map(([, , line]) => line.replace(/^@B1:([A-Z_]+):\d+/, '$1'));

describe('BBS view', () => {
  beforeEach(() => {
    setLang('es');
    vi.spyOn(bbsApi, 'openSession').mockResolvedValue({ session: 's', first_sequence: 1001 });
  });
  afterEach(() => vi.restoreAllMocks());

  it('offers BBS identities, not the repeater that hosts one, and calls none by itself', () => {
    const open = vi.mocked(bbsApi.openSession);
    render(<BbsView contacts={contacts} />);
    expect(button(/Montjuïc BBS/)).toBeInTheDocument();
    expect(screen.queryByText('Anna')).not.toBeInTheDocument();
    expect(screen.queryByText('ZBBS Montjuïc')).not.toBeInTheDocument();
    expect(open).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('switch', { name: /Mostrar todos/ }));
    expect(button(/Anna/)).toBeInTheDocument();
  });

  it('says hello with its own sequence block and reads the boards before the rest', async () => {
    const send = fakeBbs();
    connect();
    expect(await screen.findByText('Hola')).toBeInTheDocument();
    expect(send).toHaveBeenCalledWith(KEY, 's', '@B1:HELLO:1001');
    expect(await boardRow()).toHaveTextContent('3 mensajes');
    expect(send).toHaveBeenCalledWith(KEY, 's', '@B1:LIST:1002:boards:1');
    await waitFor(() => expect(lines(send).slice(2)).toEqual(['LIST:bulletins:1', 'NODE']));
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
    fireEvent.click(button('Iniciar sesión'));
    expect(await screen.findByText('Hola')).toBeInTheDocument();
    expect(lines(send).slice(0, 3)).toEqual(['HELLO', 'PASS:radio', 'HELLO']);
  });

  it('writes a post apart from the list and reads the board again', async () => {
    const send = fakeBbs({ READ: '3@Anna:suyo', POST: '4' });
    connect();
    fireEvent.click(await boardRow());
    expect(await screen.findByText('suyo')).toBeInTheDocument();
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
    fireEvent.click(button('Nuevo mensaje'));
    fireEvent.change(screen.getByLabelText('Mensaje'), { target: { value: 'hola a todos' } });
    const reads = lines(send).filter((line) => line.startsWith('READ')).length;
    fireEvent.click(button('Enviar'));
    await waitFor(() =>
      expect(lines(send).filter((line) => line.startsWith('READ')).length).toBe(reads + 1)
    );
    expect(lines(send)).toContain('POST:1:hola a todos');
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
  });

  it('lets the user delete their own posts only, asking first', async () => {
    const send = fakeBbs({ READ: '4@Montjuic:mío|3@Anna:suyo', POST_DEL: 'deleted' });
    connect();
    fireEvent.click(await boardRow());
    expect(await screen.findByText('suyo')).toBeInTheDocument();
    fireEvent.click(button('Quitar'));
    expect(lines(send)).not.toContain('POST_DEL:1:4');
    fireEvent.click(button('¿Borrar tu publicación?'));
    await waitFor(() => expect(lines(send)).toContain('POST_DEL:1:4'));
  });

  it('keeps what was read when coming back to it', async () => {
    const send = fakeBbs({ 'LIST:users:1': 'anna:-' });
    connect();
    await boardRow();
    fireEvent.click(button(/Directorio/));
    expect(await screen.findByText('@anna')).toBeInTheDocument();
    fireEvent.click(button('Volver'));
    fireEvent.click(button(/Directorio/));
    expect(screen.getByText('@anna')).toBeInTheDocument();
    expect(lines(send).filter((line) => line === 'LIST:users:1')).toHaveLength(1);
  });

  it('shows a refusal in its panel, with a way to try again', async () => {
    let ready = false;
    fakeBbs({ FEEDS: () => ({ refused: ready ? 'BUSY' : 'BAD_FEED' }) });
    connect();
    await boardRow();
    menu(/Noticias/);
    expect(
      await screen.findByText(/no ofrece noticias|noticias/i, { selector: '.bbs-err' })
    ).toBeInTheDocument();
    ready = true;
    fireEvent.click(button('Reintentar'));
    await waitFor(() => expect(button('Reintentar')).toBeInTheDocument());
  });

  it('plays a mini game', async () => {
    const send = fakeBbs({
      'DOOR:trivia:': '¿Capital? a)Roma b)París c)Lima (/trivia a|b|c)',
      'DOOR:trivia:b': 'Fallo (a)',
    });
    connect();
    await boardRow();
    menu(/Juegos/);
    fireEvent.click(button('Trivia'));
    fireEvent.click(button('Nueva partida'));
    fireEvent.click(await screen.findByRole('button', { name: 'París' }));
    expect(await screen.findByText('Fallo (a)')).toBeInTheDocument();
    expect(lines(send)).toContain('DOOR:trivia:b');
  });

  it('moves a chess piece by picking its squares', async () => {
    const start = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
    const send = fakeBbs({
      'LIST:games:1': 'c7*anna:0',
      GAME_STATE: `c;7;0;w;-;${start}`,
      GAME_MOVE: 'c;7;0;b;e2e4;rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1',
    });
    connect();
    await boardRow();
    menu(/Juegos/);
    fireEvent.click(await screen.findByRole('button', { name: /#7/ }));
    fireEvent.click(await screen.findByTitle('e2'));
    fireEvent.click(screen.getByTitle('e4'));
    await waitFor(() => expect(lines(send)).toContain('GAME_MOVE:c:7:e2e4'));
    expect(await screen.findByText('Esperando al rival')).toBeInTheDocument();
  });

  it('answers to the keyboard, but not while typing', async () => {
    fakeBbs();
    connect();
    await boardRow();
    fireEvent.keyDown(document.body, { key: '2' });
    fireEvent.click(button('Escribir correo'));
    fireEvent.keyDown(screen.getByLabelText('Destinatario'), { key: '1' });
    expect(screen.getByLabelText('Destinatario')).toBeInTheDocument();
    fireEvent.keyDown(document.body, { key: 'Escape' });
    expect(button('Escribir correo')).toBeInTheDocument();
  });

  it('drops a call that was hung up', async () => {
    vi.spyOn(bbsApi, 'send').mockResolvedValue({ status: 'sent' });
    connect();
    fireEvent.click(await screen.findByRole('button', { name: /Colgar/ }));
    expect(button(/Montjuïc BBS/)).toBeInTheDocument();
  });
});

describe('BBS texts', () => {
  it('leaves room for the command in the radio message', () => {
    expect(textBudget('POST:1:', 128)).toBe(128);
    expect(textBudget(`MAIL_SEND:${'x'.repeat(31)}:`, 128)).toBeLessThan(128);
    // What the screen accepts, the client sends.
    for (const to of ['anna', 'x'.repeat(31)]) {
      expect(textBudget(`MAIL_SEND:${to}:`, 128)).toBe(mailTextMax(to));
    }
    expect(textBudget('POST:12:', 128)).toBe(postTextMax(12));
  });

  it('does not invite to repeat a write without confirmation', () => {
    const timeout = new Error('Timeout waiting for POST (seq=1)');
    expect(bbsErrorText(timeout, 'es', true)).toContain('antes de repetirlo');
    const unsure = new Error('The radio did not confirm the line; it may have been sent');
    expect(bbsErrorText(unsure, 'es', true)).toContain('antes de repetirlo');
    expect(bbsErrorText(new Error('POST failed: RATE_LIMIT'), 'en')).toContain('Too fast');
  });
});
