import { useEffect, useState } from 'react';
import { useLang } from '../i18n';
import { DOORS, type Door } from './BbsGames';
import { Gallows } from './art';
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
  wordleView,
} from './core/doors-view';
import { useBbs, useWrite, type Screen } from './session';
import { Btn, Panel } from './ui';

const newSessions = () => ({
  wordle: newWordleSession(),
  hangman: newHangmanSession(),
  bj: newBlackjackSession(),
  trivia: newTriviaSession(),
});

const ENTER = 'ENTER';
const DELETE = 'BORRAR';

/** Keys typed on a real keyboard, unless they go to a field. */
function useTyping(active: boolean, onKey: (key: string) => void) {
  useEffect(() => {
    if (!active) return;
    const listen = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if ((e.target as HTMLElement).closest?.('input, textarea, select, [role="dialog"]')) return;
      const key = e.key === 'Enter' ? ENTER : e.key === 'Backspace' ? DELETE : e.key.toUpperCase();
      if (key !== ENTER && key !== DELETE && !/^[A-Z]$/.test(key)) return;
      e.preventDefault();
      onKey(key);
    };
    window.addEventListener('keydown', listen);
    return () => window.removeEventListener('keydown', listen);
  });
}

export function DoorGame({ screen }: { screen: Screen }) {
  const { t } = useLang();
  const door = screen.id as Door;
  const { client, data, setData, forget } = useBbs();
  const [writing, write] = useWrite();
  const [reply, setReply] = useState('');
  const [draft, setDraft] = useState('');
  // A game goes on when leaving its screen and coming back
  // Kept per game: a reply that lands late must not undo what another game saved since.
  const fresh = newSessions();
  const saved = data[`door:${door}`] as (typeof fresh)[typeof door] | undefined;
  const sessions = (saved ? { ...fresh, [door]: saved } : fresh) as typeof fresh;
  const { wordle, hangman, bj, trivia } = sessions;
  const { status } = sessions[door];
  const playing = status === 'playing';

  const play = (arg = '') =>
    write(async () => {
      const answer = await client.doorAction(door, arg);
      const next = structuredClone(sessions);
      if (door === 'wordle') applyWordleReply(next.wordle, arg, answer);
      else if (door === 'hangman') applyHangmanReply(next.hangman, arg, answer);
      else if (door === 'trivia') applyTriviaReply(next.trivia, arg, answer);
      else applyBlackjackReply(next.bj, answer);
      setData(`door:${door}`, next[door]);
      if (next[door].status !== 'playing') forget('hof:doors');
      // While playing, the board says it all unless the node refused the move
      const refused = JSON.stringify(next[door]) === JSON.stringify(sessions[door]);
      setReply(refused || next[door].status !== 'playing' ? answer : '');
    });

  const type = (key: string) => {
    if (writing) return;
    if (door === 'hangman') {
      const free = hangmanView(hangman).keyRows.some((row) =>
        row.keys.some(({ ch, state }) => ch === key && state === 'free')
      );
      if (free) void play(key.toLowerCase());
    } else if (key === DELETE) {
      setDraft(draft.slice(0, -1));
    } else if (key !== ENTER) {
      setDraft((draft + key).slice(0, WORDLE_COLS));
    } else if (draft.length === WORDLE_COLS) {
      void play(draft.toLowerCase()).then((sent) => sent && setDraft(''));
    }
  };
  useTyping(playing && (door === 'wordle' || door === 'hangman'), type);

  const words = wordleView(wordle, draft);
  const gallows = hangmanView(hangman);

  return (
    <Panel title={t(DOORS[door])}>
      {status === 'idle' && (
        <p className="bbs-text">
          {t(
            door === 'wordle'
              ? 'bbsWordleHelp'
              : door === 'hangman'
                ? 'bbsHangmanHelp'
                : door === 'bj'
                  ? 'bbsBlackjackHelp'
                  : 'bbsTriviaHelp'
          )}
        </p>
      )}

      {door === 'wordle' && status !== 'idle' && (
        <div className="bbs-text">
          {words.rows.map((row, r) => (
            <div key={r} className="bbs-letters">
              {row.tiles.map((tile, c) => (
                <span key={c} className="bbs-letter" data-state={tile.state}>
                  {tile.ch}
                </span>
              ))}
            </div>
          ))}
          {playing && (
            <div className="pt-3">
              {words.keyRows.map((row) => (
                <div key={row.id} className="bbs-letters">
                  {row.keys.map((key) => (
                    <button
                      key={key.ch}
                      type="button"
                      className="bbs-letter"
                      data-state={key.state}
                      data-wide={key.wide}
                      aria-label={
                        key.ch === ENTER
                          ? t('bbsSend')
                          : key.ch === DELETE
                            ? t('bbsDeleteLetter')
                            : key.ch
                      }
                      disabled={writing || (key.ch === ENTER && draft.length !== WORDLE_COLS)}
                      onClick={() => type(key.ch)}
                    >
                      {key.ch === ENTER ? '↵' : key.ch === DELETE ? '←' : key.ch}
                    </button>
                  ))}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {door === 'hangman' && status !== 'idle' && (
        <div className="bbs-text">
          <div className="mx-auto w-40">
            <Gallows stage={HANGMAN_LIVES - hangman.lives} />
          </div>
          <p className="bbs-dim py-2 text-center">
            {t('bbsLives')}: {hangman.lives}
          </p>
          <div className="bbs-letters flex-wrap">
            {gallows.slots.map((slot, i) => (
              <span key={i} className="bbs-letter">
                {slot.ch}
              </span>
            ))}
          </div>
          {playing && (
            <div className="pt-3">
              {gallows.keyRows.map((row) => (
                <div key={row.id} className="bbs-letters">
                  {row.keys.map((key) => (
                    <button
                      key={key.ch}
                      type="button"
                      className="bbs-letter"
                      data-state={key.state}
                      disabled={writing || key.state !== 'free'}
                      onClick={() => type(key.ch)}
                    >
                      {key.ch}
                    </button>
                  ))}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {door === 'bj' && status !== 'idle' && (
        <div className="bbs-felt">
          <div>
            {t('bbsYouPlay')}
            <strong>{bj.you}</strong>
          </div>
          <div>
            {t('bbsDealer')}
            <strong>{bj.dealer > 0 ? `${bj.dealer}${bj.dealerHidden ? '+' : ''}` : '?'}</strong>
          </div>
        </div>
      )}

      {door === 'trivia' && status !== 'idle' && (
        <div>
          <p className="bbs-text bbs-hi">{trivia.question}</p>
          {triviaView(trivia).options.map((option) => (
            <div key={option.id} className="px-2 pb-2">
              <button
                type="button"
                className="bbs-btn bbs-letter w-full"
                style={{ justifyContent: 'flex-start', maxWidth: 'none', height: 'auto' }}
                data-state={option.state}
                disabled={writing || !playing}
                onClick={() => void play(option.id)}
              >
                <span className="bbs-key" aria-hidden="true">
                  {option.id.toUpperCase()}
                </span>
                {option.label}
              </button>
            </div>
          ))}
        </div>
      )}

      {/* The node says who won and the points, in the language of the profile */}
      {reply && (
        <p className="bbs-text bbs-accent" role="status">
          {reply}
        </p>
      )}
      <div className="bbs-actions">
        {playing && door === 'bj' && (
          <>
            <Btn kind="main" disabled={writing} onClick={() => void play('hit')}>
              {t('bbsHit')}
            </Btn>
            <Btn disabled={writing} onClick={() => void play('stand')}>
              {t('bbsStand')}
            </Btn>
          </>
        )}
        {!playing && (
          <Btn
            kind="main"
            icon="games"
            disabled={writing}
            onClick={() => void play(door === 'bj' ? 'new' : '')}
          >
            {t('bbsPlay')}
          </Btn>
        )}
        {writing && (
          <span className="bbs-dim bbs-blink" role="status">
            {t('bbsSending')}
          </span>
        )}
      </div>
    </Panel>
  );
}
