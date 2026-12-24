import { useState } from 'react';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { useLang, type StringKey } from '../i18n';
import { Empty, Load, useFirstLoad, utf8Length } from './common';
import type { BbsGameState, BbsGameSummary } from './core/client';
import { buildGameView } from './core/game-view';
import type { SectionProps } from './types';

const SHAPES: Record<string, string> = {
  k: '♚',
  q: '♛',
  r: '♜',
  b: '♝',
  n: '♞',
  p: '♟',
  // Draughts: man and king
  c: '⛂',
  d: '⛃',
};

/** Both sides use the solid shape, told apart by colour on any theme. */
function Piece({ id }: { id: string }) {
  const white = id[0] === 'w';
  return (
    <span
      style={{
        color: white ? '#fff' : '#111',
        textShadow: white ? '0 0 2px #000, 0 0 2px #000' : '0 0 2px #fff',
        // Keeps the pawn from becoming an emoji
        fontVariantEmoji: 'text',
      }}
    >
      {SHAPES[id[1]]}
    </span>
  );
}

const BANNERS = {
  turn: 'bbsYourTurn',
  wait: 'bbsWaitRival',
  info: 'bbsWaitRival',
  check: 'bbsCheck',
  win: 'bbsWon',
  lose: 'bbsLost',
  draw: 'bbsDraw',
} as const satisfies Record<ReturnType<typeof buildGameView>['bannerTone'], StringKey>;

/** The board: pick a piece and then its destination. */
function Board({
  game,
  busy,
  onMove,
}: {
  game: BbsGameState;
  busy: boolean;
  onMove: (move: string) => void;
}) {
  const { t } = useLang();
  const [from, setFrom] = useState('');
  const view = buildGameView(game);
  const piece = view.rows.flatMap((row) => row.cells).find((cell) => cell.coord === from)?.piece;

  const pick = (cell: (typeof view.rows)[number]['cells'][number]) => {
    const reachable = from && (cell.reach.includes(` ${from} `) || !view.legalKnown);
    if (reachable && cell.coord !== from) {
      // A pawn that reaches the end becomes a queen; type the move for another piece
      const promotes = game.kind === 'c' && piece?.[1] === 'p' && /[18]$/.test(cell.coord);
      setFrom('');
      onMove(`${from}${cell.coord}${promotes ? 'q' : ''}`);
    } else {
      setFrom(cell.selectable && cell.coord !== from ? cell.coord : '');
    }
  };

  return (
    <div className="space-y-1">
      <p className="text-sm font-medium">{t(BANNERS[view.bannerTone])}</p>
      <table className="border-collapse" aria-label={t('bbsBoard')}>
        <tbody>
          {view.rows.map((row) => (
            <tr key={row.rankLabel}>
              <th className="pr-1 text-xs text-muted-foreground">{row.rankLabel}</th>
              {row.cells.map((cell) => {
                const target = from !== '' && cell.reach.includes(` ${from} `);
                return (
                  <td key={cell.coord} className="p-0">
                    <button
                      type="button"
                      title={cell.coord}
                      aria-label={cell.ariaLabel}
                      aria-pressed={cell.coord === from}
                      disabled={busy || !view.myTurn}
                      onClick={() => pick(cell)}
                      className={`block h-9 w-9 text-center text-xl ${cell.dark ? 'bg-[#7d8ea0]' : 'bg-[#c5ced8]'} ${
                        cell.coord === from || target
                          ? 'ring-2 ring-inset ring-primary'
                          : cell.isCheck
                            ? 'ring-2 ring-inset ring-destructive'
                            : cell.isLast
                              ? 'ring-2 ring-inset ring-warning'
                              : ''
                      }`}
                    >
                      {cell.piece && <Piece id={cell.piece} />}
                    </button>
                  </td>
                );
              })}
            </tr>
          ))}
          <tr>
            <th />
            {view.rows[view.rows.length - 1]?.cells.map((cell) => (
              <th key={cell.coord} className="text-xs text-muted-foreground">
                {cell.coord[0]}
              </th>
            ))}
          </tr>
        </tbody>
      </table>
      {(view.capturedByMe.length > 0 || view.capturedByThem.length > 0) && (
        <p className="text-sm text-muted-foreground">
          {t('bbsCaptured')}:{' '}
          {view.capturedByMe.length
            ? view.capturedByMe.map((id, i) => <Piece key={i} id={id} />)
            : '–'}{' '}
          /{' '}
          {view.capturedByThem.length
            ? view.capturedByThem.map((id, i) => <Piece key={i} id={id} />)
            : '–'}
        </p>
      )}
    </div>
  );
}

const OPPONENT_MAX = 23;

export function BbsGames({ client, run, busy }: SectionProps) {
  const { t } = useLang();
  const [games, setGames] = useState<BbsGameSummary[] | null>(null);
  const [game, setGame] = useState<BbsGameState | null>(null);
  const [opponent, setOpponent] = useState('bot');
  const [side, setSide] = useState<'w' | 'b'>('w');
  const [move, setMove] = useState('');

  const load = () => run(async () => setGames(await client.listGames()));
  useFirstLoad(load);
  const open = (kind: 'c' | 'k', id: number) =>
    run(async () => setGame(await client.gameState(kind, id)));
  const create = async (kind: 'c' | 'k') => {
    const created = await run(
      async () => setGame(await client.newGame(kind, opponent.trim() || 'bot', side)),
      { write: true }
    );
    if (created) void load();
  };
  const play = (target: BbsGameState, path: string) =>
    run(async () => setGame(await client.gameMove(target.kind, target.id, path, target.mySide)), {
      write: true,
    });
  const badOpponent = opponent.includes(':') || utf8Length(opponent.trim()) > OPPONENT_MAX;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <Load busy={busy} onClick={load} />
        <Input
          className="h-8 w-32"
          aria-label={t('bbsOpponent')}
          aria-invalid={badOpponent}
          title={t('bbsOpponentHelp')}
          value={opponent}
          onChange={(e) => setOpponent(e.target.value)}
        />
        <select
          className="h-8 rounded-md border border-input bg-background px-2 text-sm"
          aria-label={t('bbsSide')}
          value={side}
          onChange={(e) => setSide(e.target.value as 'w' | 'b')}
        >
          <option value="w">{t('bbsWhite')}</option>
          <option value="b">{t('bbsBlack')}</option>
        </select>
        <Button type="button" size="sm" disabled={busy || badOpponent} onClick={() => create('c')}>
          {t('bbsNewChess')}
        </Button>
        <Button type="button" size="sm" disabled={busy || badOpponent} onClick={() => create('k')}>
          {t('bbsNewCheckers')}
        </Button>
      </div>
      <Empty show={games?.length === 0} />
      {games?.map((entry) => (
        <button
          key={`${entry.kind}${entry.id}`}
          type="button"
          className="block w-full rounded border border-border px-2 py-1 text-left text-sm hover:bg-accent"
          disabled={busy}
          onClick={() => open(entry.kind, entry.id)}
        >
          {entry.kind === 'c' ? t('bbsChess') : t('bbsCheckers')} #{entry.id} · {entry.opponent}
          {entry.myTurn && <span className="ml-2 font-semibold">{t('bbsYourTurn')}</span>}
          {entry.status !== 0 && (
            <span className="ml-2 text-muted-foreground">{t('bbsFinished')}</span>
          )}
        </button>
      ))}
      {game && (
        <div className="space-y-2">
          <Board
            key={`${game.kind}${game.id}`}
            game={game}
            busy={busy}
            onMove={(path) => play(game, path)}
          />
          {game.status === 0 && (
            <form
              className="flex flex-wrap gap-2"
              onSubmit={async (e) => {
                e.preventDefault();
                if (await play(game, move)) setMove('');
              }}
            >
              <Input
                className="h-8 w-32 font-mono"
                aria-label={t('bbsMove')}
                placeholder={game.kind === 'c' ? 'e2e4' : 'c3d4'}
                value={move}
                onChange={(e) => setMove(e.target.value)}
              />
              <Button type="submit" size="sm" disabled={busy || !move.trim()}>
                {t('bbsMove')}
              </Button>
              <Load busy={busy} onClick={() => open(game.kind, game.id)} />
              <Button
                type="button"
                size="sm"
                variant="destructive"
                disabled={busy}
                onClick={async () => {
                  if (!window.confirm(t('bbsConfirmResign'))) return;
                  const resigned = await run(() => client.gameResign(game.kind, game.id), {
                    write: true,
                  });
                  if (!resigned) return;
                  setGame(null);
                  void load();
                }}
              >
                {t('bbsResign')}
              </Button>
            </form>
          )}
        </div>
      )}
    </div>
  );
}
