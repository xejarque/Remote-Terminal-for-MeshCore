import { useCallback, useEffect, useRef, useState } from 'react';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { toast } from '../../components/ui/sonner';
import type { Contact } from '../../types';
import { useLang, type StringKey } from '../i18n';
import { BbsGames } from './BbsGames';
import { BbsBoards, BbsBulletins, BbsDirectory, BbsMail, BbsNews, BbsWall } from './BbsSections';
import { BbsClient, type BbsHelloInfo } from './core/client';
import { RemoteTermBbsTransport } from './transport';
import type { RunBbs } from './types';

const BBS_NAME = /(\bBBS$|ZBBS)/i;

const TABS = {
  boards: ['bbsBoards', BbsBoards],
  mail: ['bbsMail', BbsMail],
  users: ['bbsDirectory', BbsDirectory],
  bulletins: ['bbsBulletins', BbsBulletins],
  news: ['bbsNews', BbsNews],
  wall: ['bbsWall', BbsWall],
  games: ['bbsGames', BbsGames],
} as const satisfies Record<string, readonly [StringKey, unknown]>;

interface Link {
  client: BbsClient;
  hello: BbsHelloInfo;
  publicKey: string;
}

export function BbsView({ contacts }: { contacts: Contact[] }) {
  const { t } = useLang();
  const [selected, setSelected] = useState('');
  const [showAll, setShowAll] = useState(false);
  const [link, setLink] = useState<Link | null>(null);
  const [authed, setAuthed] = useState(false);
  const [password, setPassword] = useState('');
  const [tab, setTab] = useState<keyof typeof TABS>('boards');
  const [busy, setBusy] = useState(false);
  const clientRef = useRef<BbsClient | null>(null);
  const busyRef = useRef(false);

  useEffect(
    () => () => {
      void clientRef.current?.disconnect();
    },
    []
  );

  // One exchange at a time: LoRa is a single slow channel.
  const run = useCallback<RunBbs>(async (action) => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    try {
      await action();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }, []);

  const candidates = contacts
    .filter((c) => c.public_key.length === 64 && !c.is_meshtastic)
    .filter((c) => showAll || BBS_NAME.test(c.name ?? ''))
    .sort((a, b) => (a.name ?? '').localeCompare(b.name ?? ''));

  const connect = () =>
    run(async () => {
      await clientRef.current?.disconnect();
      setLink(null);
      setAuthed(false);
      const transport = new RemoteTermBbsTransport(selected);
      const client = new BbsClient(transport, {
        serialize: true,
        nextSequence: transport.nextSequence,
      });
      clientRef.current = client;
      await client.connect();
      setLink({ client, hello: await client.hello(), publicKey: selected });
    });

  const login = () => {
    if (!link) return;
    void run(async () => {
      await link.client.pass(password);
      setPassword('');
      setAuthed(true);
    });
  };

  const needsPassword = link?.hello.access === 'private' && !authed;
  const Section = TABS[tab][1];

  return (
    <div className="flex-1 space-y-3 overflow-y-auto p-4">
      <h2 className="text-base font-semibold">BBS</h2>
      <div className="flex flex-wrap items-center gap-2">
        <select
          className="h-9 min-w-[12rem] rounded-md border border-input bg-background px-2 text-sm"
          aria-label={t('bbsChoose')}
          value={selected}
          onChange={(e) => setSelected(e.target.value)}
        >
          <option value="">{t('bbsChoose')}</option>
          {candidates.map((contact) => (
            <option key={contact.public_key} value={contact.public_key}>
              {contact.name || contact.public_key.slice(0, 12)}
            </option>
          ))}
        </select>
        <Button type="button" size="sm" disabled={busy || !selected} onClick={connect}>
          {t('bbsConnect')}
        </Button>
        <label className="flex items-center gap-1 text-xs text-muted-foreground">
          <input type="checkbox" checked={showAll} onChange={(e) => setShowAll(e.target.checked)} />
          {t('bbsShowAll')}
        </label>
      </div>
      {busy && <p className="animate-pulse text-xs text-muted-foreground">{t('waitingReply')}</p>}
      {link && (
        <>
          <div className="text-sm">
            <p className="font-medium">{link.hello.nodeName}</p>
            <p className="text-muted-foreground">{link.hello.motd}</p>
            <p className="text-xs">
              {t('bbsMail')}: {link.hello.unreadMail} · {t('bbsYourTurn')}:{' '}
              {link.hello.pendingTurns}
            </p>
          </div>
          {needsPassword ? (
            <form
              className="flex gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                login();
              }}
            >
              <Input
                className="h-8 w-48"
                type="password"
                autoComplete="off"
                maxLength={16}
                aria-label={t('bbsPassword')}
                placeholder={t('bbsPassword')}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
              <Button type="submit" size="sm" disabled={busy || !password}>
                {t('bbsLogin')}
              </Button>
            </form>
          ) : (
            <>
              <div className="flex flex-wrap gap-1" role="tablist">
                {(Object.keys(TABS) as (keyof typeof TABS)[]).map((key) => (
                  <Button
                    key={key}
                    role="tab"
                    aria-selected={tab === key}
                    type="button"
                    size="sm"
                    variant={tab === key ? 'default' : 'outline'}
                    onClick={() => setTab(key)}
                  >
                    {t(TABS[key][0])}
                  </Button>
                ))}
              </div>
              {/* A new BBS starts every section empty */}
              <Section key={link.publicKey} client={link.client} run={run} busy={busy} />
            </>
          )}
        </>
      )}
    </div>
  );
}
