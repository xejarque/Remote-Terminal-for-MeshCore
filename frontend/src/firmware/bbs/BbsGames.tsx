import { useState } from 'react';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { useLang } from '../i18n';
import type { BbsClient, BbsGameState, BbsGameSummary } from './core/client';
import { buildGameView } from './core/game-view';
import type { RunBbs } from './types';

const GLYPHS: Record<string, string> = {
  wk: '♔',
  wq: '♕',
  wr: '♖',
  wb: '♗',
  wn: '♘',
  wp: '♙',
  bk: '♚',
  bq: '♛',
  br: '♜',
  bb: '♝',
  bn: '♞',
  bp: '♟',
  // Draughts: man and king
  wc: '⛀',
  wd: '⛁',
  bc: '⛂',
  bd: '⛃',
};

function Board({ game }: { game: BbsGameState }) {
  const view = buildGameView(game);
  return (
    <div className="space-y-1">
      <p className="text-sm font-medium">{view.banner}</p>
      <table className="border-collapse" aria-label="Board">
        <tbody>
          {view.rows.map((row) => (
            <tr key={row.rankLabel}>
              <th className="pr-1 text-xs text-muted-foreground">{row.rankLabel}</th>
              {row.cells.map((cell) => (
                <td
                  key={cell.coord}
                  title={cell.coord}
                  aria-label={cell.ariaLabel}
                  className={`h-8 w-8 text-center text-xl ${cell.dark ? 'bg-muted' : 'bg-background'} ${
                    cell.isLast ? 'ring-1 ring-inset ring-primary' : ''
                  }`}
                >
                  {GLYPHS[cell.piece] ?? ''}
                </td>
              ))}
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
    </div>
  );
}

export function BbsGames({ client, run, busy }: { client: BbsClient; run: RunBbs; busy: boolean }) {
  const { t } = useLang();
  const [games, setGames] = useState<BbsGameSummary[] | null>(null);
  const [game, setGame] = useState<BbsGameState | null>(null);
  const [opponent, setOpponent] = useState('bot');
  const [move, setMove] = useState('');

  const load = () => run(async () => setGames(await client.listGames()));
  const create = (kind: 'c' | 'k') =>
    run(async () => setGame(await client.newGame(kind, opponent.trim() || 'bot')));

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" size="sm" variant="outline" disabled={busy} onClick={load}>
          {t('refresh')}
        </Button>
        <Input
          className="h-8 w-32"
          aria-label={t('bbsOpponent')}
          value={opponent}
          onChange={(e) => setOpponent(e.target.value)}
        />
        <Button type="button" size="sm" disabled={busy} onClick={() => create('c')}>
          {t('bbsNewChess')}
        </Button>
        <Button type="button" size="sm" disabled={busy} onClick={() => create('k')}>
          {t('bbsNewCheckers')}
        </Button>
      </div>
      {games?.map((entry) => (
        <button
          key={`${entry.kind}${entry.id}`}
          type="button"
          className="block w-full rounded border border-border px-2 py-1 text-left text-sm hover:bg-accent"
          disabled={busy}
          onClick={() => run(async () => setGame(await client.gameState(entry.kind, entry.id)))}
        >
          {entry.kind === 'c' ? t('bbsChess') : t('bbsCheckers')} #{entry.id} · {entry.opponent}
          {entry.myTurn && <span className="ml-2 font-semibold">{t('bbsYourTurn')}</span>}
        </button>
      ))}
      {game && (
        <div className="space-y-2">
          <Board game={game} />
          {game.status === 0 && (
            <form
              className="flex flex-wrap gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                void run(async () => {
                  setGame(await client.gameMove(game.kind, game.id, move, game.mySide));
                  setMove('');
                });
              }}
            >
              <Input
                className="h-8 w-32 font-mono"
                aria-label={t('bbsMove')}
                placeholder="e2e4"
                value={move}
                onChange={(e) => setMove(e.target.value)}
              />
              <Button type="submit" size="sm" disabled={busy || !move.trim()}>
                {t('bbsMove')}
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={busy}
                onClick={() => run(async () => setGame(await client.gameState(game.kind, game.id)))}
              >
                {t('refresh')}
              </Button>
              <Button
                type="button"
                size="sm"
                variant="destructive"
                disabled={busy}
                onClick={() => {
                  if (!window.confirm(t('bbsConfirmResign'))) return;
                  void run(async () => {
                    await client.gameResign(game.kind, game.id);
                    setGame(null);
                    setGames(await client.listGames());
                  });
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
