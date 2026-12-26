import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ComponentType,
  type CSSProperties,
} from 'react';
import { toast } from '../../components/ui/sonner';
import type { Contact } from '../../types';
import { useLang, type StringKey } from '../i18n';
import { Logo } from './art';
import { Appearance } from './BbsAppearance';
import { Dial, Login } from './BbsConnect';
import { DoorGame } from './BbsDoors';
import { FileItem, Files } from './BbsFiles';
import { Game, Games } from './BbsGames';
import { Home, Signal } from './BbsHome';
import { Profile } from './BbsProfile';
import { Room } from './BbsRoom';
import {
  Board,
  Bulletin,
  Directory,
  Latest,
  Mail,
  MailItem,
  MailNew,
  News,
  Poll,
  Wall,
} from './BbsSections';
import { BbsClient, type BbsHelloInfo } from './core/client';
import { refusalCode } from './core/errors';
import { bbsErrorText } from './errors';
import { LOOKS, useAppearance } from './look';
import {
  BbsContext,
  type BbsSession,
  type RunBbs,
  type RunOptions,
  type Screen,
  type ScreenName,
} from './session';
import { RemoteTermBbsTransport } from './transport';
import { Icon, Panel, type IconName } from './ui';
import './looks.css';
import './bbs.css';

const MENU = [
  ['home', 'home', 'bbsHome'],
  ['mail', 'mail', 'bbsMail'],
  ['games', 'games', 'bbsPlayMenu'],
  ['news', 'news', 'bbsNews'],
  ['files', 'files', 'bbsFiles'],
] as const satisfies readonly (readonly [ScreenName, IconName, StringKey])[];

const SCREENS: Record<
  Exclude<ScreenName, 'home'>,
  readonly [StringKey, ComponentType<{ screen: Screen }>]
> = {
  mail: ['bbsMail', Mail],
  games: ['bbsPlayMenu', Games],
  news: ['bbsNews', News],
  files: ['bbsFiles', Files],
  board: ['bbsBoards', Board],
  bulletin: ['bbsBulletins', Bulletin],
  latest: ['bbsWhatsNew', Latest],
  wall: ['bbsWall', Wall],
  poll: ['bbsPoll', Poll],
  room: ['bbsRoom', Room],
  directory: ['bbsDirectory', Directory],
  profile: ['bbsProfile', Profile],
  mailItem: ['bbsMail', MailItem],
  mailNew: ['bbsWriteMail', MailNew],
  game: ['bbsGames', Game],
  door: ['bbsDoors', DoorGame],
  file: ['bbsFiles', FileItem],
};

interface Link {
  client: BbsClient;
  /** Null while a private BBS waits for its password. */
  hello: BbsHelloInfo | null;
}

interface Job {
  priority: number;
  start: () => Promise<void>;
  drop: () => void;
}

/** One phone call: hanging up drops its waiting work and ignores its late results. */
interface Call {
  jobs: Job[];
  working: boolean;
}

export function BbsView({ contacts }: { contacts: Contact[] }) {
  const { t, lang } = useLang();
  const [appearance, setAppearance] = useAppearance();
  const [styling, setStyling] = useState(false);
  const [station, setStation] = useState<Contact | null>(null);
  const [link, setLink] = useState<Link | null>(null);
  const [stack, setStack] = useState<Screen[]>([{ name: 'home' }]);
  const [data, setAllData] = useState<Record<string, unknown>>({});
  const [reads, setReads] = useState<Record<string, { error?: string }>>({});
  const [waiting, setWaiting] = useState(0);
  const call = useRef<Call>({ jobs: [], working: false });
  const reading = useRef(new Set<string>());
  const refreshers = useRef(new Set<() => void>());
  const clientRef = useRef<BbsClient | null>(null);
  const scroller = useRef<HTMLDivElement>(null);

  const hangUp = useCallback(() => {
    const dropped = call.current.jobs;
    call.current = { jobs: [], working: false };
    dropped.forEach((job) => job.drop());
    reading.current.clear();
    setWaiting(0);
    setLink(null);
    setStation(null);
    setStack([{ name: 'home' }]);
    setAllData({});
    setReads({});
    void clientRef.current?.disconnect();
    clientRef.current = null;
  }, []);
  useEffect(() => hangUp, [hangUp]);

  // One exchange at a time: LoRa is a single slow channel.
  const run = useCallback<RunBbs>(
    (action, { write = false, priority = 0, onError }: RunOptions = {}) => {
      const mine = call.current;
      const work = async () => {
        while (mine === call.current && mine.jobs.length > 0) {
          const next = mine.jobs.reduce((a, b) => (b.priority < a.priority ? b : a));
          mine.jobs.splice(mine.jobs.indexOf(next), 1);
          await next.start();
          if (mine === call.current) setWaiting(mine.jobs.length);
        }
        mine.working = false;
      };
      return new Promise<boolean>((resolve) => {
        mine.jobs.push({
          priority,
          drop: () => resolve(false),
          start: async () => {
            try {
              await action();
              resolve(mine === call.current);
            } catch (err) {
              if (mine === call.current) {
                const text = bbsErrorText(err, lang, write);
                if (onError) onError(text);
                else toast.error(text);
              }
              resolve(false);
            }
          },
        });
        setWaiting(mine.jobs.length + (mine.working ? 1 : 0));
        if (mine.working) return;
        mine.working = true;
        // Let every panel of a new screen ask first, so that the order is ours
        queueMicrotask(() => void work());
      });
    },
    [lang]
  );

  const setData = useCallback(
    (key: string, value: unknown) => setAllData((all) => ({ ...all, [key]: value })),
    []
  );
  const forget = useCallback((prefix: string) => {
    const keep = ([key]: [string, unknown]) => !key.startsWith(prefix);
    setAllData((all) => Object.fromEntries(Object.entries(all).filter(keep)));
  }, []);
  const read = useCallback<BbsSession['read']>(
    async (key, reader, priority) => {
      if (reading.current.has(key)) return false;
      const mine = call.current;
      reading.current.add(key);
      setReads((all) => ({ ...all, [key]: {} }));
      let error = '';
      const done = await run(
        async () => {
          const value = await reader();
          if (mine === call.current) setData(key, value);
        },
        { priority, onError: (text) => (error = text) }
      );
      if (mine !== call.current) return false;
      reading.current.delete(key);
      setReads(({ [key]: _done, ...all }) => (error ? { ...all, [key]: { error } } : all));
      return done;
    },
    [run, setData]
  );
  const onRefresh = useCallback((action: () => void) => {
    refreshers.current.add(action);
    return () => {
      refreshers.current.delete(action);
    };
  }, []);
  const refresh = () => refreshers.current.forEach((action) => action());

  const show = (next: (stack: Screen[]) => Screen[]) => {
    setStyling(false);
    setStack(next);
    if (scroller.current) scroller.current.scrollTop = 0;
  };
  const open = useCallback((screen: Screen) => show((all) => [...all, screen]), []);
  const back = useCallback(() => show((all) => (all.length > 1 ? all.slice(0, -1) : all)), []);

  const dial = (contact: Contact) => {
    hangUp();
    const mine = call.current;
    const transport = new RemoteTermBbsTransport(contact.public_key);
    const client = new BbsClient(transport, {
      serialize: true,
      nextSequence: transport.nextSequence,
    });
    clientRef.current = client;
    setStation(contact);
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
    }).then((connected) => {
      if (!connected && mine === call.current) hangUp();
    });
  };

  const login = ({ client }: Link, password: string) =>
    run(async () => {
      if (!client.authenticated) await client.pass(password);
      const hello = await client.hello();
      setLink((current) => (current?.client === client ? { client, hello } : current));
    });

  const setHello = useCallback(
    (patch: Partial<BbsHelloInfo>) =>
      setLink((now) => (now?.hello ? { ...now, hello: { ...now.hello, ...patch } } : now)),
    []
  );

  const client = link?.client;
  const hello = link?.hello;
  const session = useMemo<BbsSession | null>(
    () =>
      client && hello
        ? {
            client,
            hello,
            setHello,
            run,
            data,
            setData,
            forget,
            reads,
            read,
            open,
            back,
            onRefresh,
          }
        : null,
    [client, hello, setHello, run, data, setData, forget, reads, read, open, back, onRefresh]
  );

  const screen = stack[stack.length - 1];
  const name = station?.name || station?.public_key.slice(0, 12) || 'BBS';
  const canGoBack = styling || stack.length > 1;
  const goBack = () => (styling ? setStyling(false) : back());
  const pickMenu = (target: ScreenName) => show(() => [{ name: target }]);

  useEffect(() => {
    const listen = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || e.defaultPrevented) return;
      const target = e.target as HTMLElement;
      if (target.closest?.('input, textarea, select, [role="dialog"]')) return;
      if (document.querySelector('[role="dialog"]')) return;
      const letters = styling || screen.name !== 'door';
      const entry = session && /^[1-5]$/.test(e.key) ? MENU[Number(e.key) - 1] : undefined;
      if (entry) pickMenu(entry[0]);
      else if (e.key === 'Escape' && canGoBack) goBack();
      else if (letters && session && e.key === 'r') refresh();
      else if (letters && e.key === 't') {
        const next = LOOKS[(LOOKS.indexOf(appearance.look) + 1) % LOOKS.length];
        setAppearance({ look: next });
      } else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', listen);
    return () => window.removeEventListener('keydown', listen);
  });

  const [titleKey, Section] =
    screen.name === 'home' ? ['bbsHome' as const, null] : SCREENS[screen.name];
  const title = styling
    ? t('bbsAppearance')
    : !session
      ? 'ZBBS'
      : screen.name === 'home'
        ? name
        : (screen.name !== 'game' && screen.title) || t(titleKey);

  return (
    <div
      className="bbs"
      data-look={appearance.look}
      data-crt={appearance.crt}
      data-smooth={appearance.smooth}
    >
      <BbsContext.Provider value={session}>
        <div className="bbs-shell" data-rail={!!session}>
          {session && (
            <aside className="bbs-rail">
              <Logo />
              <nav className="bbs-menu" aria-label="BBS">
                {MENU.map(([target, icon, label], i) => (
                  <button
                    key={target}
                    type="button"
                    style={{ '--tab': `var(--bbs-tab${i + 1})` } as CSSProperties}
                    aria-current={!styling && stack[0].name === target ? 'page' : undefined}
                    onClick={() => pickMenu(target)}
                  >
                    <kbd aria-hidden="true">{i + 1}</kbd>
                    <Icon name={icon} />
                    {t(label)}
                    {target === 'mail' && session.hello.unreadMail > 0 && (
                      <span className="bbs-badge">{session.hello.unreadMail}</span>
                    )}
                    {target === 'games' && session.hello.pendingTurns > 0 && (
                      <span className="bbs-badge">{session.hello.pendingTurns}</span>
                    )}
                  </button>
                ))}
              </nav>
              <div className="flex-col">
                <Panel title={t('bbsSignal')}>
                  <Signal />
                </Panel>
              </div>
              <p className="bbs-dim mt-auto flex-col">
                <span>{t('bbsKeys1')}</span>
                <span>{t('bbsKeys2')}</span>
              </p>
            </aside>
          )}
          <div className="bbs-stage">
            <header className="bbs-bar">
              {canGoBack && (
                <button type="button" aria-label={t('bbsBack')} onClick={goBack}>
                  <Icon name="back" />
                </button>
              )}
              <h2>{title}</h2>
              {waiting > 0 && (
                <span className="bbs-blink px-2" role="status" aria-label={t('waitingReply')}>
                  TX {waiting}
                </span>
              )}
              {session && !styling && (
                <button
                  type="button"
                  aria-label={t('refresh')}
                  title={t('refresh')}
                  onClick={refresh}
                >
                  <Icon name="refresh" />
                </button>
              )}
              <button
                type="button"
                aria-label={t('bbsAppearance')}
                title={t('bbsAppearance')}
                onClick={() => setStyling(!styling)}
              >
                <Icon name="theme" />
              </button>
              {station && (
                <button type="button" title={t('bbsHangUp')} onClick={hangUp}>
                  <Icon name="close" /> {t('bbsHangUp')}
                </button>
              )}
            </header>
            <div className="bbs-scroll" ref={scroller}>
              <div
                key={styling ? 'look' : `${screen.name}:${screen.id ?? ''}`}
                className="bbs-body"
                data-wide={
                  !styling && !!session && (screen.name === 'home' || screen.name === 'games')
                }
              >
                {styling ? (
                  <Appearance />
                ) : session ? (
                  Section ? (
                    <Section screen={screen} />
                  ) : (
                    <Home station={name} />
                  )
                ) : link ? (
                  <Login station={name} onLogin={(password) => login(link, password)} />
                ) : (
                  <Dial contacts={contacts} dialing={station ? name : null} onDial={dial} />
                )}
              </div>
            </div>
          </div>
        </div>
      </BbsContext.Provider>
      {appearance.crt && <div className="bbs-crt" aria-hidden="true" />}
    </div>
  );
}
