import { useState } from 'react';
import { CONTACT_TYPE_REPEATER, CONTACT_TYPE_ROOM, type Contact } from '../../types';
import { useLang } from '../i18n';
import { Logo } from './art';
import { PASS_MAX_LENGTH } from './core/client';
import { formatUptime } from './core/station-meters';
import { Btn, Busy, Panel, Row, TextField } from './ui';

const BBS_NAME = /\bz?bbs\b/i;

/** Nodes that can be a BBS: it adverts as a chat contact, never as the repeater that hosts it. */
function bbsCandidates(contacts: Contact[], showAll: boolean) {
  const hops = (c: Contact) => (c.direct_path_len >= 0 ? c.direct_path_len : Infinity);
  return contacts
    .filter((c) => c.public_key.length === 64 && !c.is_meshtastic)
    .filter((c) => c.type !== CONTACT_TYPE_REPEATER && c.type !== CONTACT_TYPE_ROOM)
    .filter((c) => showAll || BBS_NAME.test(c.name ?? ''))
    .sort((a, b) => {
      const [x, y] = [hops(a), hops(b)];
      return x === y ? (b.last_seen ?? 0) - (a.last_seen ?? 0) : x - y;
    });
}

export function Dial({
  contacts,
  dialing,
  onDial,
}: {
  contacts: Contact[];
  dialing: string | null;
  onDial: (contact: Contact) => void;
}) {
  const { t } = useLang();
  const [showAll, setShowAll] = useState(false);
  const candidates = bbsCandidates(contacts, showAll);
  const distance = ({ direct_path_len: hops }: Contact) =>
    hops < 0
      ? t('bbsNoRoute')
      : hops === 0
        ? t('bbsDirect')
        : `${hops} ${t(hops === 1 ? 'bbsHop' : 'bbsHopsLower')}`;

  if (dialing) {
    return (
      <Panel title={t('bbsDialing')}>
        <p className="bbs-text bbs-hi">{dialing}</p>
        <p className="bbs-text">{t('bbsDialingAdvert')}</p>
        <Busy label={t('bbsDialingWait')} />
      </Panel>
    );
  }
  return (
    <>
      <Logo />
      <Panel title={t('bbsChoose')}>
        {candidates.length === 0 && <p className="bbs-text bbs-dim">{t('bbsNone')}</p>}
        {candidates.map((contact, i) => {
          const age = contact.last_seen ? Date.now() / 1000 - contact.last_seen : null;
          return (
            <Row
              key={contact.public_key}
              mark={i + 1}
              label={contact.name || contact.public_key.slice(0, 12)}
              detail={
                age === null
                  ? contact.public_key.slice(0, 12)
                  : `${t('bbsHeard')} ${formatUptime(Math.max(0, age))}`
              }
              value={distance(contact)}
              onClick={() => onDial(contact)}
            />
          );
        })}
        <button
          type="button"
          className="bbs-row"
          role="switch"
          aria-checked={showAll}
          onClick={() => setShowAll(!showAll)}
        >
          <span className="bbs-accent" aria-hidden="true">
            {showAll ? '[x]' : '[ ]'}
          </span>
          {t('bbsShowAll')}
        </button>
      </Panel>
      <p className="bbs-dim">{t('bbsConnectHelp')}</p>
    </>
  );
}

export function Login({
  station,
  onLogin,
}: {
  station: string;
  onLogin: (password: string) => Promise<boolean>;
}) {
  const { t } = useLang();
  const [password, setPassword] = useState('');
  const [sending, setSending] = useState(false);
  return (
    <Panel title={t('bbsPrivate')}>
      <p className="bbs-text bbs-hi">{station}</p>
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          setSending(true);
          await onLogin(password);
          setSending(false);
        }}
      >
        <TextField
          label={t('bbsPassword')}
          type="password"
          maxLength={PASS_MAX_LENGTH}
          autoFocus
          value={password}
          onChange={setPassword}
        />
        <div className="bbs-actions">
          <Btn type="submit" kind="main" icon="lock" disabled={sending || !password}>
            {sending ? t('bbsSending') : t('bbsLogin')}
          </Btn>
        </div>
      </form>
    </Panel>
  );
}
