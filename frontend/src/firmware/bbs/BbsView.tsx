import { useCallback, useEffect, useRef, useState, type ComponentType } from 'react';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { toast } from '../../components/ui/sonner';
import { CONTACT_TYPE_REPEATER, CONTACT_TYPE_ROOM, type Contact } from '../../types';
import { useLang, type StringKey } from '../i18n';
import { BbsDoors } from './BbsDoors';
import { BbsFiles } from './BbsFiles';
import { BbsGames } from './BbsGames';
import { BbsProfile } from './BbsProfile';
import { BbsRoom } from './BbsRoom';
import { BbsBoards, BbsBulletins, BbsDirectory, BbsMail, BbsNews, BbsWall } from './BbsSections';
import { BbsClient, PASS_MAX_LENGTH, type BbsHelloInfo } from './core/client';
import { refusalCode } from './core/errors';
import { bbsErrorText } from './errors';
import { RemoteTermBbsTransport } from './transport';
import type { RunBbs, SectionProps } from './types';

const BBS_NAME = /\bz?bbs\b/i;

const TABS = {
  boards: ['bbsBoards', BbsBoards],
  mail: ['bbsMail', BbsMail],
  bulletins: ['bbsBulletins', BbsBulletins],
  wall: ['bbsWall', BbsWall],
  room: ['bbsRoom', BbsRoom],
  games: ['bbsGames', BbsGames],
  doors: ['bbsDoors', BbsDoors],
  news: ['bbsNews', BbsNews],
  files: ['bbsFiles', BbsFiles],
  users: ['bbsDirectory', BbsDirectory],
  profile: ['bbsProfile', BbsProfile],
} as const satisfies Record<string, readonly [StringKey, ComponentType<SectionProps>]>;
type Tab = keyof typeof TABS;

interface Link {
  client: BbsClient;
  /** Null while a private BBS waits for its password. */
  hello: BbsHelloInfo | null;
}

/** Nodes that can be a BBS: it adverts as a chat contact, never as the repeater that hosts it. */
function bbsCandidates(contacts: Contact[], showAll: boolean) {
  const hops = (c: Contact) => (c.direct_path_len >= 0 ? c.direct_path_len : Infinity);
  return contacts
    .filter((c) => c.public_key.length === 64 && !c.is_meshtastic)
    .filter((c) => c.type !== CONTACT_TYPE_REPEATER && c.type !== CONTACT_TYPE_ROOM)
    .filter((c) => showAll || BBS_NAME.test(c.name ?? ''))
    .sort((a, b) => {
      const [x, y] = [hops(a), hops(b)];
      return x === y ? (b.last_advert ?? 0) - (a.last_advert ?? 0) : x - y;
    });
}

export function BbsView({ contacts }: { contacts: Contact[] }) {
  const { t, lang } = useLang();
  const [selected, setSelected] = useState('');
  const [showAll, setShowAll] = useState(false);
  const [link, setLink] = useState<Link | null>(null);
  const [password, setPassword] = useState('');
  const [tab, setTab] = useState<Tab>('boards');
  const [opened, setOpened] = useState<Tab[]>(['boards']);
  const [busy, setBusy] = useState(false);
  const clientRef = useRef<BbsClient | null>(null);
  // Work of a call that was hung up is dropped, and its late results ignored.
  const call = useRef(0);
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const waiting = useRef(0);

  const hangUp = useCallback(() => {
    call.current++;
    queue.current = Promise.resolve();
    waiting.current = 0;
    setBusy(false);
    setLink(null);
    void clientRef.current?.disconnect();
    clientRef.current = null;
  }, []);
  useEffect(() => hangUp, [hangUp]);

  // One exchange at a time: LoRa is a single slow channel.
  const run = useCallback<RunBbs>(
    (action, { write = false } = {}) => {
      const mine = call.current;
      waiting.current++;
      setBusy(true);
      const result = queue.current.then(async () => {
        if (mine !== call.current) return false;
        try {
          await action();
          return mine === call.current;
        } catch (err) {
          if (mine === call.current) toast.error(bbsErrorText(err, lang, write));
          return false;
        } finally {
          if (mine === call.current && --waiting.current === 0) setBusy(false);
        }
      });
      queue.current = result;
      return result;
    },
    [lang]
  );

  const connect = () => {
    hangUp();
    const mine = call.current;
    const transport = new RemoteTermBbsTransport(selected);
    const client = new BbsClient(transport, {
      serialize: true,
      nextSequence: transport.nextSequence,
    });
    clientRef.current = client;
    setTab('boards');
    setOpened(['boards']);
    void run(async () => {
      await client.connect();
      if (mine !== call.current) {
        await client.disconnect();
        return;
      }
      let hello: BbsHelloInfo | null = null;
      try {
        hello = await client.hello();
      } catch (err) {
        // A private BBS refuses even the greeting until the password is given
        if (refusalCode(err) !== 'AUTH_REQ') throw err;
      }
      if (mine === call.current) setLink({ client, hello });
    });
  };

  const login = ({ client }: Link) =>
    run(async () => {
      if (!client.authenticated) await client.pass(password);
      const hello = await client.hello();
      setPassword('');
      setLink((current) => (current?.client === client ? { client, hello } : current));
    });

  const candidates = bbsCandidates(contacts, showAll);
  const hello = link?.hello;

  return (
    <div className="flex-1 space-y-3 overflow-y-auto p-4">
      <h2 className="text-base font-semibold">BBS</h2>
      <div className="flex flex-wrap items-center gap-2">
        <select
          className="h-9 min-w-[12rem] rounded-md border border-input bg-background px-2 text-sm"
          aria-label={t('bbsChoose')}
          value={selected}
          onChange={(e) => {
            hangUp();
            setSelected(e.target.value);
          }}
        >
          <option value="">{t('bbsChoose')}</option>
          {candidates.map((contact) => (
            <option key={contact.public_key} value={contact.public_key}>
              {contact.name || contact.public_key.slice(0, 12)}
              {contact.direct_path_len >= 0 && ` · ${t('bbsHops')}: ${contact.direct_path_len}`}
            </option>
          ))}
        </select>
        {link || busy ? (
          <Button type="button" size="sm" variant="outline" onClick={hangUp}>
            {t('bbsHangUp')}
          </Button>
        ) : (
          <Button type="button" size="sm" disabled={!selected} onClick={connect}>
            {t('bbsConnect')}
          </Button>
        )}
        <label className="flex items-center gap-1 text-xs text-muted-foreground">
          <input type="checkbox" checked={showAll} onChange={(e) => setShowAll(e.target.checked)} />
          {t('bbsShowAll')}
        </label>
      </div>
      {!link && (
        <p className="max-w-prose text-sm text-muted-foreground">
          {candidates.length === 0 ? t('bbsNone') : t('bbsConnectHelp')}
        </p>
      )}
      {busy && <p className="animate-pulse text-xs text-muted-foreground">{t('waitingReply')}</p>}
      {link && !hello && (
        <form
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            void login(link);
          }}
        >
          <Input
            className="h-8 w-48"
            type="password"
            autoComplete="off"
            maxLength={PASS_MAX_LENGTH}
            aria-label={t('bbsPassword')}
            placeholder={t('bbsPassword')}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
          <Button type="submit" size="sm" disabled={busy || !password}>
            {t('bbsLogin')}
          </Button>
        </form>
      )}
      {link && hello && (
        <>
          <div className="text-sm">
            <p className="font-medium">{hello.motd}</p>
            <p className="text-xs text-muted-foreground">
              {t('bbsHandle')}: {hello.handle} · {t('bbsMail')}: {hello.unreadMail} ·{' '}
              {t('bbsPendingTurns')}: {hello.pendingTurns}
            </p>
          </div>
          <div className="flex flex-wrap gap-1" role="tablist">
            {(Object.keys(TABS) as Tab[]).map((key) => (
              <Button
                key={key}
                role="tab"
                aria-selected={tab === key}
                type="button"
                size="sm"
                variant={tab === key ? 'default' : 'outline'}
                onClick={() => {
                  setTab(key);
                  setOpened((tabs) => (tabs.includes(key) ? tabs : [...tabs, key]));
                }}
              >
                {t(TABS[key][0])}
              </Button>
            ))}
          </div>
          {/* Opened sections stay mounted: reading them again costs airtime */}
          {opened.map((key) => {
            const Section = TABS[key][1];
            return (
              <div key={key} role="tabpanel" aria-label={t(TABS[key][0])} hidden={tab !== key}>
                <Section
                  client={link.client}
                  hello={hello}
                  onHandle={(handle) => setLink({ ...link, hello: { ...hello, handle } })}
                  run={run}
                  busy={busy}
                />
              </div>
            );
          })}
        </>
      )}
    </div>
  );
}
