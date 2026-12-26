import { useEffect, useRef, useState } from 'react';
import { useLang, type StringKey } from '../i18n';
import { DoorIcon, Piece } from './art';
import type { BbsGameState } from './core/client';
import { buildGameView } from './core/game-view';
import { useBbs, useBbsData, useWrite, type Screen } from './session';
import { Btn, ConfirmBtn, Loaded, Panel, Row, SelectField, TextField, utf8Length } from './ui';

const OPPONENT_MAX = 23;
const BOT = 'bot';
const BOT_WAIT_MS = 5000;
const BOT_READS = 4;

export const DOORS = {
  wordle: 'bbsWordle',
  hangman: 'bbsHangman',
  bj: 'bbsBlackjack',
  trivia: 'bbsTrivia',
} as const satisfies Record<string, StringKey>;
export type Door = keyof typeof DOORS;

const RANKINGS = { doors: 'bbsDoors', chess: 'bbsChess', checkers: 'bbsCheckers' } as const;
type Ranking = keyof typeof RANKINGS;

const KINDS = { c: 'bbsChess', k: 'bbsCheckers' } as const;

export function Games() {
  const { t } = useLang();
  const { client, open } = useBbs();
  const games = useBbsData('games', () => client.listGames());
  return (
    <>
      <div className="bbs-column">
        <Panel title={t('bbsGames')}>
          <Loaded data={games} empty={(list) => list.length === 0}>
            {(list) => (
              <>
                {list.map(({ kind, id, opponent, myTurn, status }) => (
                  <Row
                    key={`${kind}${id}`}
                    icon="games"
                    label={`${t(KINDS[kind])} #${id}`}
                    detail={`@${opponent}`}
                    value={
                      status !== 0 ? (
                        t('bbsFinished')
                      ) : myTurn ? (
                        <span className="bbs-badge">{t('bbsYourTurn')}</span>
                      ) : (
                        t('bbsWaiting')
                      )
                    }
                    onClick={() => open({ name: 'game', id: `${kind}:${id}`, title: opponent })}
                  />
                ))}
              </>
            )}
          </Loaded>
        </Panel>
        <NewGame />
      </div>
      <div className="bbs-column">
        <Panel title={t('bbsDoors')}>
          <div className="bbs-tiles">
            {(Object.keys(DOORS) as Door[]).map((door) => (
              <button
                key={door}
                type="button"
                className="bbs-tile"
                onClick={() => open({ name: 'door', id: door, title: t(DOORS[door]) })}
              >
                <DoorIcon game={door} />
                {t(DOORS[door])}
              </button>
            ))}
          </div>
        </Panel>
        <Rankings />
      </div>
    </>
  );
}

function NewGame() {
  const { t } = useLang();
  const { client, setData, forget, open } = useBbs();
  const [writing, write] = useWrite();
  const [opponent, setOpponent] = useState(BOT);
  const [side, setSide] = useState<'w' | 'b'>('w');
  const rival = opponent.trim().replace(/^@/, '') || BOT;
  const invalid = rival.includes(':') || utf8Length(rival) > OPPONENT_MAX;

  const create = (kind: 'c' | 'k') =>
    write(async () => {
      const game = await client.newGame(kind, rival, side);
      setData(`game:${kind}:${game.id}`, game);
      forget('games');
      open({ name: 'game', id: `${kind}:${game.id}`, title: rival });
    });

  return (
    <Panel title={t('bbsNewGame')}>
      <div className="bbs-columns">
        <TextField
          label={t('bbsOpponentHelp')}
          value={opponent}
          onChange={setOpponent}
          aria-invalid={invalid}
        />
        <SelectField
          label={t('bbsSide')}
          value={side}
          onChange={(e) => setSide(e.target.value as 'w' | 'b')}
        >
          <option value="w">{t('bbsWhite')}</option>
          <option value="b">{t('bbsBlack')}</option>
        </SelectField>
      </div>
      <div className="bbs-actions">
        {(['c', 'k'] as const).map((kind) => (
          <Btn
            key={kind}
            kind="main"
            icon="add"
            disabled={writing || invalid}
            onClick={() => void create(kind)}
          >
            {t(KINDS[kind])}
          </Btn>
        ))}
      </div>
    </Panel>
  );
}

function Rankings() {
  const { t } = useLang();
  const { client, data, setData } = useBbs();
  const kind = data.ranking as Ranking | undefined;
  const entries = useBbsData(`hof:${kind}`, () => client.listHof(kind ?? 'doors'), {
    auto: kind !== undefined,
  });
  return (
    <Panel title={t('bbsRanking')}>
      <div className="bbs-actions">
        {(Object.keys(RANKINGS) as Ranking[]).map((id) => (
          <Btn key={id} aria-pressed={kind === id} onClick={() => setData('ranking', id)}>
            {t(RANKINGS[id])}
          </Btn>
        ))}
      </div>
      {!kind && <p className="bbs-text bbs-dim">{t('bbsRankingHelp')}</p>}
      <Loaded data={entries} empty={(list) => list.length === 0}>
        {(list) => (
          <>
            {list.map((entry, i) => (
              <Row
                key={entry.handle}
                mark={i + 1}
                label={`@${entry.handle}`}
                value={<span className="bbs-hi">{entry.score}</span>}
              />
            ))}
          </>
        )}
      </Loaded>
    </Panel>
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

export function Game({ screen }: { screen: Screen }) {
  const { t } = useLang();
  const { client } = useBbs();
  const [kind, id] = (screen.id ?? 'c:0').split(':');
  const game = useBbsData(`game:${screen.id}`, () =>
    client.gameState(kind as 'c' | 'k', Number(id))
  );
  return (
    <Panel title={`${t(KINDS[kind as 'c' | 'k'])} #${id}`}>
      <Loaded data={game}>
        {(state) => <Match game={state} rival={screen.title ?? '?'} reload={game.load} />}
      </Loaded>
    </Panel>
  );
}

/** The board: pick a piece and then its destination. */
function Match({
  game,
  rival,
  reload,
}: {
  game: BbsGameState;
  rival: string;
  reload: () => Promise<boolean>;
}) {
  const { t } = useLang();
  const { client, hello, setData, forget, back } = useBbs();
  const [writing, write] = useWrite();
  const [from, setFrom] = useState('');
  const [typed, setTyped] = useState('');
  const botReads = useRef(0);
  const view = buildGameView(game);
  const piece = view.rows.flatMap((row) => row.cells).find((cell) => cell.coord === from)?.piece;
  const playing = game.status === 0;
  const waitingBot = playing && !view.myTurn && rival === BOT;

  // The bot takes a moment to answer: look again by itself, a few times
  useEffect(() => {
    if (!waitingBot) {
      botReads.current = 0;
      return;
    }
    let timer: ReturnType<typeof setTimeout>;
    const look = () => {
      if (botReads.current++ >= BOT_READS) return;
      timer = setTimeout(() => void reload().then(look), BOT_WAIT_MS);
    };
    look();
    return () => clearTimeout(timer);
  }, [waitingBot, reload]);

  const move = (path: string) =>
    write(async () => {
      setData(
        `game:${game.kind}:${game.id}`,
        await client.gameMove(game.kind, game.id, path, game.mySide)
      );
      forget('games');
    });

  const pick = (cell: (typeof view.rows)[number]['cells'][number]) => {
    const reachable = from && (cell.reach.includes(` ${from} `) || !view.legalKnown);
    if (reachable && cell.coord !== from) {
      // A pawn that reaches the end becomes a queen; type the move for another piece
      const promotes = game.kind === 'c' && piece?.[1] === 'p' && /[18]$/.test(cell.coord);
      setFrom('');
      void move(`${from}${cell.coord}${promotes ? 'q' : ''}`);
    } else {
      setFrom(cell.selectable && cell.coord !== from ? cell.coord : '');
    }
  };

  const player = (name: string, side: 'w' | 'b', captured: string[], advantage: number) => (
    <div className="bbs-player" data-turn={playing && game.turn === side}>
      <span>
        <Piece id={`${side}${game.kind === 'c' ? 'k' : 'c'}`} />
      </span>
      <span className="min-w-0 flex-1">
        <span className="bbs-hi block">@{name}</span>
        <span className="bbs-captured">
          {captured.map((taken, i) => (
            <Piece key={i} id={taken} />
          ))}
          {advantage > 0 && <span className="bbs-dim">+{advantage}</span>}
        </span>
      </span>
      <span className="bbs-dim">{t(side === 'w' ? 'bbsWhite' : 'bbsBlack')}</span>
    </div>
  );

  const other = game.mySide === 'w' ? 'b' : 'w';
  return (
    <div className="bbs-text">
      <p className="bbs-accent text-center" role="status">
        {writing ? t('bbsSending') : t(BANNERS[view.bannerTone])}
      </p>
      {player(rival, other, view.capturedByThem, -view.advantage)}
      <div className="bbs-board" role="group" aria-label={t('bbsBoard')}>
        {view.rows.flatMap((row, r) =>
          row.cells.map((cell, c) => {
            const target = from !== '' && cell.reach.includes(` ${from} `);
            return (
              <button
                key={cell.coord}
                type="button"
                className="bbs-square"
                title={cell.coord}
                aria-label={cell.ariaLabel}
                aria-pressed={cell.coord === from}
                data-dark={cell.dark}
                data-mark={
                  cell.coord === from
                    ? 'picked'
                    : target
                      ? 'target'
                      : cell.isCheck
                        ? 'check'
                        : cell.isLast
                          ? 'last'
                          : undefined
                }
                disabled={writing || !view.myTurn}
                onClick={() => pick(cell)}
              >
                {c === 0 && <small style={{ top: 2, left: 2 }}>{row.rankLabel}</small>}
                {r === 7 && <small style={{ right: 2, bottom: 1 }}>{cell.coord[0]}</small>}
                {cell.piece && <Piece id={cell.piece} />}
              </button>
            );
          })
        )}
      </div>
      {player(hello.handle, game.mySide, view.capturedByMe, view.advantage)}
      {playing && (
        <>
          <form
            className="bbs-actions justify-center"
            onSubmit={async (e) => {
              e.preventDefault();
              if (await move(typed)) setTyped('');
            }}
          >
            <div className="w-56">
              <TextField
                label={t('bbsTypeMove')}
                placeholder={game.kind === 'c' ? 'e2e4' : 'c3d4'}
                value={typed}
                onChange={setTyped}
              />
            </div>
            <Btn type="submit" disabled={writing || !view.myTurn || !typed.trim()}>
              {t('bbsMove')}
            </Btn>
            <ConfirmBtn
              kind="danger"
              disabled={writing}
              question={t('bbsConfirmResign')}
              onConfirm={async () => {
                if (!(await write(() => client.gameResign(game.kind, game.id)))) return;
                forget('game');
                back();
              }}
            >
              {t('bbsResign')}
            </ConfirmBtn>
          </form>
        </>
      )}
    </div>
  );
}
