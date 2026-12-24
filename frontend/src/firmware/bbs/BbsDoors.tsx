import { useState } from 'react';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { useLang, type StringKey } from '../i18n';
import { Empty } from './common';
import type { BbsHofEntry } from './core/client';
import {
  applyBlackjackReply,
  applyHangmanReply,
  applyTriviaReply,
  applyWordleReply,
  HANGMAN_LIVES,
  hangmanView,
  newBlackjackSession,
  newHangmanSession,
  newTriviaSession,
  newWordleSession,
  triviaView,
  WORDLE_COLS,
  WORDLE_ROWS,
  wordleView,
} from './core/doors-view';
import type { SectionProps } from './types';

type Door = 'wordle' | 'hangman' | 'bj' | 'trivia';
const DOORS: Record<Door, StringKey> = {
  wordle: 'bbsWordle',
  hangman: 'bbsHangman',
  bj: 'bbsBlackjack',
  trivia: 'bbsTrivia',
};
const RANKINGS = { doors: 'bbsDoors', chess: 'bbsChess', checkers: 'bbsCheckers' } as const;

const LETTER: Record<string, string> = {
  hit: 'bg-success text-success-foreground',
  near: 'bg-warning text-warning-foreground',
  miss: 'bg-muted text-muted-foreground line-through',
};

const newSessions = () => ({
  wordle: newWordleSession(),
  hangman: newHangmanSession(),
  bj: newBlackjackSession(),
  trivia: newTriviaSession(),
});

export function BbsDoors({ client, run, busy }: SectionProps) {
  const { t } = useLang();
  const [door, setDoor] = useState<Door>('wordle');
  const [sessions, setSessions] = useState(newSessions);
  const [reply, setReply] = useState('');
  const [draft, setDraft] = useState('');
  const [ranking, setRanking] = useState<{
    kind: keyof typeof RANKINGS;
    entries: BbsHofEntry[];
  } | null>(null);

  const play = (arg = '') =>
    run(
      async () => {
        const answer = await client.doorAction(door, arg);
        const next = structuredClone(sessions);
        if (door === 'wordle') applyWordleReply(next.wordle, arg, answer);
        else if (door === 'hangman') applyHangmanReply(next.hangman, arg, answer);
        else if (door === 'trivia') applyTriviaReply(next.trivia, arg, answer);
        else applyBlackjackReply(next.bj, answer);
        setSessions(next);
        // While playing, the board says it all unless the node refused the move
        const refused = JSON.stringify(next[door]) === JSON.stringify(sessions[door]);
        setReply(refused || next[door].status !== 'playing' ? answer : '');
      },
      { write: true }
    );

  const { wordle, hangman, bj, trivia } = sessions;
  const playing = sessions[door].status === 'playing';
  const keys = door === 'hangman' ? hangmanView(hangman).keyRows : [];

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-1">
        {(Object.keys(DOORS) as Door[]).map((id) => (
          <Button
            key={id}
            type="button"
            size="sm"
            variant={door === id ? 'default' : 'outline'}
            onClick={() => {
              setDoor(id);
              setReply('');
            }}
          >
            {t(DOORS[id])}
          </Button>
        ))}
      </div>

      {door === 'wordle' && wordle.status !== 'idle' && (
        <>
          <div className="w-fit space-y-1 font-mono">
            {wordleView(wordle, draft).rows.map((row, r) => (
              <div key={r} className="flex gap-1">
                {row.tiles.map((tile, c) => (
                  <span
                    key={c}
                    className={`flex h-8 w-8 items-center justify-center rounded border border-border ${LETTER[tile.state] ?? ''}`}
                  >
                    {tile.ch}
                  </span>
                ))}
              </div>
            ))}
          </div>
          {playing && (
            <form
              className="flex gap-2"
              onSubmit={async (e) => {
                e.preventDefault();
                if (await play(draft.toLowerCase())) setDraft('');
              }}
            >
              <Input
                className="h-8 w-32 font-mono uppercase"
                aria-label={t('bbsWord')}
                placeholder={t('bbsWord')}
                maxLength={WORDLE_COLS}
                value={draft}
                onChange={(e) => setDraft(e.target.value.replace(/[^a-z]/gi, ''))}
              />
              <Button type="submit" size="sm" disabled={busy || draft.length !== WORDLE_COLS}>
                {t('bbsSend')}
              </Button>
              <span className="self-center text-xs text-muted-foreground">
                {wordle.guesses.length + 1}/{WORDLE_ROWS}
              </span>
            </form>
          )}
        </>
      )}

      {door === 'hangman' && hangman.status !== 'idle' && (
        <>
          <p className="font-mono text-2xl tracking-widest">{hangman.word || hangman.mask}</p>
          <p className="text-sm" aria-label={t('bbsLives')}>
            {'♥'.repeat(hangman.lives)}
            {'♡'.repeat(Math.max(0, HANGMAN_LIVES - hangman.lives))}
          </p>
          {playing &&
            keys.map((row) => (
              <div key={row.id} className="flex flex-wrap gap-1">
                {row.keys.map((key) => (
                  <Button
                    key={key.ch}
                    type="button"
                    size="sm"
                    variant="outline"
                    className={`w-8 px-0 ${LETTER[key.state] ?? ''}`}
                    disabled={busy || key.state !== 'free'}
                    onClick={() => play(key.ch.toLowerCase())}
                  >
                    {key.ch}
                  </Button>
                ))}
              </div>
            ))}
        </>
      )}

      {door === 'bj' && bj.status !== 'idle' && (
        <>
          <p className="text-lg">
            {t('bbsYou')}: {bj.you}
            {bj.dealer > 0 && ` · ${t('bbsDealer')}: ${bj.dealer}${bj.dealerHidden ? '+' : ''}`}
          </p>
          {playing && (
            <div className="flex gap-2">
              <Button type="button" size="sm" disabled={busy} onClick={() => play('hit')}>
                {t('bbsHit')}
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={busy}
                onClick={() => play('stand')}
              >
                {t('bbsStand')}
              </Button>
            </div>
          )}
        </>
      )}

      {door === 'trivia' && trivia.status !== 'idle' && (
        <>
          <p className="text-sm font-medium">{trivia.question}</p>
          <div className="flex flex-wrap gap-2">
            {triviaView(trivia).options.map((option) => (
              <Button
                key={option.id}
                type="button"
                size="sm"
                variant="outline"
                className={LETTER[option.state] ?? ''}
                disabled={busy || !playing}
                onClick={() => play(option.id)}
              >
                {option.label}
              </Button>
            ))}
          </div>
        </>
      )}

      {/* The node says who won and the points, in the language of the profile */}
      {reply && <p className="text-sm font-medium">{reply}</p>}
      {!playing && (
        <Button
          type="button"
          size="sm"
          disabled={busy}
          onClick={() => play(door === 'bj' ? 'new' : '')}
        >
          {t('bbsPlay')}
        </Button>
      )}

      <div className="space-y-1 border-t border-border pt-2">
        <div className="flex flex-wrap items-center gap-1 text-sm">
          {t('bbsRanking')}
          {(Object.keys(RANKINGS) as (keyof typeof RANKINGS)[]).map((kind) => (
            <Button
              key={kind}
              type="button"
              size="sm"
              variant={ranking?.kind === kind ? 'default' : 'outline'}
              disabled={busy}
              onClick={() =>
                run(async () => setRanking({ kind, entries: await client.listHof(kind) }))
              }
            >
              {t(RANKINGS[kind])}
            </Button>
          ))}
        </div>
        <Empty show={ranking?.entries.length === 0} />
        <ol className="list-decimal pl-6 text-sm">
          {ranking?.entries.map((entry) => (
            <li key={entry.handle}>
              {entry.handle} · {entry.score}
            </li>
          ))}
        </ol>
      </div>
    </div>
  );
}
