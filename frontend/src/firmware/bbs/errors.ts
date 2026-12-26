import type { Lang } from '../i18n';
import { explainBbsError, refusalCode } from './core/errors';

/** bbs-core explains refusals in Spanish; these are the same ones in English. */
const ENGLISH: Record<string, string> = {
  AUTH_REQ: 'This BBS asks for a password. Log in to continue.',
  BAD_PASS: 'Wrong password.',
  BANNED: 'The SysOp has blocked you on this BBS.',
  RATE_LIMIT: 'Too fast for the radio. Wait a few seconds.',
  READ_ONLY: 'This BBS is read-only for you.',
  POST_ERR: 'The board is full, or the post is not yours or no longer exists.',
  MAIL_ERR: 'The BBS could not store the mail.',
  MAIL_QUOTA: 'You have reached your limit of unread mails.',
  MAIL_FULL: 'That mailbox is full.',
  STORE_ERR: 'The BBS could not write to its storage.',
  NOT_FOUND: 'That is no longer on the BBS.',
  BAD_ARG: 'The BBS did not accept that.',
  BAD_LANG: 'The BBS does not support that language.',
  BAD_TEXT: 'The BBS did not accept the text: it may be empty or too long.',
  BAD_LIST: 'This BBS does not have that section.',
  BAD_DOOR: 'This BBS does not have that mini game.',
  BAD_GAME: 'This BBS does not have that game.',
  BAD_OPP: 'That opponent is not registered on this BBS.',
  BAD_FEED: 'This BBS offers no news.',
  CREATE_ERR: 'The BBS cannot open more games right now.',
  NOT_PLAYER: 'You are not playing in this game.',
  FORBIDDEN: 'Only its author or the SysOp can do that.',
  NOT_READY: 'The BBS does not have this ready, or was built without it.',
  IO_ERR: 'The BBS could not read or write its storage.',
  BUSY: 'Someone else is uploading a file. Try again in a minute.',
  FULL: 'The BBS has no room for more files.',
  INCOMPLETE: 'The BBS did not receive the whole file.',
  BAD_CRC: 'The file arrived damaged.',
  CHUNK_ERR: 'A piece of the file was lost.',
  DUP_OR_CLOSED: 'You already voted, or the poll is closed.',
  POLL_FULL: 'The poll takes no more votes.',
  ROOM_OFF: 'This node has no open room.',
  ROOM_AUTH: 'The room asks for a password.',
  ROOM_RO: 'The room is read-only.',
  UNKNOWN_CMD: 'This BBS version does not know that function.',
  // Reasons of a refused move
  illegal: 'Illegal move. It was not sent.',
  'not-your-turn': 'It is not your turn.',
  'game-over': 'The game is over.',
  incomplete: 'It is a multiple capture: pick the last square.',
  ambiguous: 'Several captures fit: type the whole path.',
};

const property = (err: unknown, name: string): string => {
  const value = (err as Record<string, unknown> | null)?.[name];
  return typeof value === 'string' ? value : '';
};

/** What went wrong, in the user's language. `write` marks what must not be repeated blindly. */
export function bbsErrorText(err: unknown, lang: Lang, write = false): string {
  const message = err instanceof Error ? err.message : String(err);
  const es = lang === 'es';
  // No answer from the BBS, or the radio not saying whether the line went out.
  if (
    message.startsWith('Timeout waiting for ') ||
    message.startsWith('The radio did not confirm the line')
  ) {
    if (write) {
      return es
        ? 'La BBS no lo ha confirmado. Actualiza y comprueba si llegó antes de repetirlo.'
        : 'The BBS did not confirm it. Refresh and check whether it arrived before repeating it.';
    }
    return es ? 'La BBS no ha respondido a tiempo.' : 'The BBS did not reply in time.';
  }
  if (es) return explainBbsError(err, 'La BBS rechazó la operación.');
  const code = refusalCode(err) || property(err, 'code') || property(err, 'reason');
  if (Object.prototype.hasOwnProperty.call(ENGLISH, code)) return ENGLISH[code];
  return code || err instanceof RangeError || /^[A-Z_]+ failed/.test(message)
    ? 'The BBS refused the operation.'
    : message;
}
