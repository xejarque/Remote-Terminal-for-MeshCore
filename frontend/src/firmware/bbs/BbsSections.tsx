import { useState } from 'react';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { toast } from '../../components/ui/sonner';
import { useLang } from '../i18n';
import type {
  BbsBoardPage,
  BbsBoardSummary,
  BbsBulletinDetail,
  BbsBulletinSummary,
  BbsClient,
  BbsFeedsSnapshot,
  BbsMailDetail,
  BbsMailItem,
  BbsUserSummary,
} from './core/client';
import { BbsCommunity, type BbsPoll, type WallPage } from './core/community';
import type { RunBbs } from './types';

interface SectionProps {
  client: BbsClient;
  run: RunBbs;
  busy: boolean;
}

function Load({ busy, onClick }: { busy: boolean; onClick: () => void }) {
  const { t } = useLang();
  return (
    <Button type="button" size="sm" variant="outline" disabled={busy} onClick={onClick}>
      {t('refresh')}
    </Button>
  );
}

function Pager({
  page,
  totalPages,
  busy,
  onPage,
}: {
  page: number;
  totalPages: number;
  busy: boolean;
  onPage: (page: number) => void;
}) {
  if (totalPages <= 1) return null;
  return (
    <div className="flex items-center gap-2 text-xs">
      <Button
        size="sm"
        variant="outline"
        disabled={busy || page <= 1}
        onClick={() => onPage(page - 1)}
      >
        ‹
      </Button>
      {page}/{totalPages}
      <Button
        size="sm"
        variant="outline"
        disabled={busy || page >= totalPages}
        onClick={() => onPage(page + 1)}
      >
        ›
      </Button>
    </div>
  );
}

/** A one-line form; the text stays if sending fails, so nothing typed is lost. */
function Compose({
  label,
  busy,
  onSend,
}: {
  label: string;
  busy: boolean;
  onSend: (text: string) => Promise<unknown>;
}) {
  const { t } = useLang();
  const [text, setText] = useState('');
  return (
    <form
      className="flex gap-2"
      onSubmit={async (e) => {
        e.preventDefault();
        await onSend(text.trim());
        setText('');
      }}
    >
      <Input
        className="h-8 flex-1"
        aria-label={label}
        placeholder={label}
        value={text}
        onChange={(e) => setText(e.target.value)}
      />
      <Button type="submit" size="sm" disabled={busy || !text.trim()}>
        {t('bbsSend')}
      </Button>
    </form>
  );
}

/** Keep the typed text when the BBS refuses: rethrow after the runner reported it. */
async function sendKeepingText(run: RunBbs, action: () => Promise<unknown>) {
  let failure: unknown;
  await run(async () => {
    try {
      await action();
    } catch (err) {
      failure = err;
      throw err;
    }
  });
  if (failure) throw failure;
}

export function BbsBoards({ client, run, busy }: SectionProps) {
  const { t } = useLang();
  const [boards, setBoards] = useState<BbsBoardSummary[] | null>(null);
  const [board, setBoard] = useState<BbsBoardSummary | null>(null);
  const [posts, setPosts] = useState<BbsBoardPage | null>(null);

  const open = (target: BbsBoardSummary, page = 1) =>
    run(async () => {
      const result = await client.readBoardPage(target.id, page);
      setBoard(target);
      setPosts(result);
    });

  return (
    <div className="space-y-2">
      <Load busy={busy} onClick={() => run(async () => setBoards(await client.listBoards()))} />
      <div className="flex flex-wrap gap-1">
        {boards?.map((entry) => (
          <Button
            key={entry.id}
            size="sm"
            variant={board?.id === entry.id ? 'default' : 'outline'}
            disabled={busy}
            onClick={() => open(entry)}
          >
            {entry.name} ({entry.postCount})
          </Button>
        ))}
      </div>
      {board && posts && (
        <>
          {posts.entries.map((post) => (
            <p key={post.seq} className="text-sm">
              <span className="font-semibold">{post.author}</span> {post.pinned && '📌 '}
              <span className="whitespace-pre-wrap">{post.text}</span>
            </p>
          ))}
          <Pager
            page={posts.page}
            totalPages={posts.totalPages}
            busy={busy}
            onPage={(page) => open(board, page)}
          />
          <Compose
            key={board.id}
            label={t('bbsNewPost')}
            busy={busy}
            onSend={(text) =>
              sendKeepingText(run, async () => {
                await client.postBoard(board.id, text);
                toast.success(t('bbsSent'));
              })
            }
          />
        </>
      )}
    </div>
  );
}

export function BbsMail({ client, run, busy }: SectionProps) {
  const { t } = useLang();
  const [list, setList] = useState<{
    page: number;
    totalPages: number;
    entries: BbsMailItem[];
  } | null>(null);
  const [mail, setMail] = useState<BbsMailDetail | null>(null);
  const [to, setTo] = useState('');

  const load = (page = 1) => run(async () => setList(await client.listMailPage(page)));

  return (
    <div className="space-y-2">
      <Load busy={busy} onClick={() => load(list?.page ?? 1)} />
      {list?.entries.map((entry) => (
        <button
          key={entry.id}
          type="button"
          className="block w-full rounded border border-border px-2 py-1 text-left text-sm hover:bg-accent"
          disabled={busy}
          onClick={() => run(async () => setMail(await client.readMail(entry.id)))}
        >
          <span className={entry.unread ? 'font-bold' : 'font-medium'}>{entry.from}</span>{' '}
          <span className="text-muted-foreground">{entry.preview}</span>
        </button>
      ))}
      {list && <Pager page={list.page} totalPages={list.totalPages} busy={busy} onPage={load} />}
      {mail && (
        <div className="space-y-1 rounded border border-border p-2 text-sm">
          <p className="font-semibold">{mail.from}</p>
          <p className="whitespace-pre-wrap">{mail.body}</p>
          <Button
            size="sm"
            variant="destructive"
            disabled={busy}
            onClick={() => {
              if (!window.confirm(t('bbsConfirmDelete'))) return;
              void run(async () => {
                await client.deleteMail(mail.id);
                setMail(null);
                setList(await client.listMailPage(list?.page ?? 1));
              });
            }}
          >
            {t('remove')}
          </Button>
        </div>
      )}
      <Input
        className="h-8 w-48"
        aria-label={t('bbsRecipient')}
        placeholder={t('bbsRecipient')}
        value={to}
        onChange={(e) => setTo(e.target.value)}
      />
      <Compose
        label={t('bbsNewMail')}
        busy={busy || !to.trim()}
        onSend={(text) =>
          sendKeepingText(run, async () => {
            await client.sendMail(to.trim(), text);
            toast.success(t('bbsSent'));
          })
        }
      />
    </div>
  );
}

export function BbsDirectory({ client, run, busy }: SectionProps) {
  const [users, setUsers] = useState<{
    page: number;
    totalPages: number;
    entries: BbsUserSummary[];
  } | null>(null);
  const load = (page = 1) => run(async () => setUsers(await client.listUsersPage(page)));

  return (
    <div className="space-y-2">
      <Load busy={busy} onClick={() => load(users?.page ?? 1)} />
      <ul className="text-sm">
        {users?.entries.map((user) => (
          <li key={user.handle}>
            {user.handle} {user.isSysOp && <span className="text-xs">(SysOp)</span>}
          </li>
        ))}
      </ul>
      {users && <Pager page={users.page} totalPages={users.totalPages} busy={busy} onPage={load} />}
    </div>
  );
}

export function BbsBulletins({ client, run, busy }: SectionProps) {
  const [list, setList] = useState<{
    page: number;
    totalPages: number;
    entries: BbsBulletinSummary[];
  } | null>(null);
  const [bulletin, setBulletin] = useState<BbsBulletinDetail | null>(null);
  const load = (page = 1) => run(async () => setList(await client.listBulletinsPage(page)));

  return (
    <div className="space-y-2">
      <Load busy={busy} onClick={() => load(list?.page ?? 1)} />
      <div className="flex flex-wrap gap-1">
        {list?.entries.map((entry) => (
          <Button
            key={entry.id}
            size="sm"
            variant="outline"
            disabled={busy}
            onClick={() => run(async () => setBulletin(await client.readBulletin(entry.id)))}
          >
            {entry.title}
          </Button>
        ))}
      </div>
      {list && <Pager page={list.page} totalPages={list.totalPages} busy={busy} onPage={load} />}
      {bulletin && (
        <div className="rounded border border-border p-2 text-sm">
          <p className="font-semibold">{bulletin.title}</p>
          <p className="whitespace-pre-wrap">{bulletin.body}</p>
        </div>
      )}
    </div>
  );
}

export function BbsNews({ client, run, busy }: SectionProps) {
  const [feeds, setFeeds] = useState<BbsFeedsSnapshot | null>(null);
  return (
    <div className="space-y-2">
      <Load busy={busy} onClick={() => run(async () => setFeeds(await client.feeds()))} />
      {feeds?.weather.valid && (
        <p className="text-sm">
          {feeds.weather.location}: {(feeds.weather.tempTenthsC / 10).toFixed(1)} °C ·{' '}
          {feeds.weather.humidity}% · {(feeds.weather.windTenthsKmh / 10).toFixed(1)} km/h
        </p>
      )}
      {feeds?.solar.valid && (
        <p className="text-sm">
          SFI {feeds.solar.sfi} · SN {feeds.solar.sunspots} · A {feeds.solar.aIndex} · K{' '}
          {feeds.solar.kIndex} · X {feeds.solar.xray}
        </p>
      )}
      {feeds && (
        <ul className="list-disc pl-4 text-sm">
          {feeds.news.headlines.map((headline) => (
            <li key={headline.id}>{headline.title}</li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function BbsWall({ client, run, busy }: SectionProps) {
  const { t } = useLang();
  const [wall, setWall] = useState<WallPage | null>(null);
  const [poll, setPoll] = useState<BbsPoll | null>(null);
  const community = new BbsCommunity(client);
  const load = (page = 1) => run(async () => setWall(await community.listWall(page)));

  return (
    <div className="space-y-2">
      <div className="flex gap-2">
        <Load busy={busy} onClick={() => load(wall?.page ?? 1)} />
        <Button
          size="sm"
          variant="outline"
          disabled={busy}
          onClick={() => run(async () => setPoll(await community.latestPoll()))}
        >
          {t('bbsPoll')}
        </Button>
      </div>
      {poll && (
        <div className="space-y-1 rounded border border-border p-2 text-sm">
          <p className="font-semibold">{poll.question}</p>
          {poll.options.map((option) => (
            <Button
              key={option.id}
              size="sm"
              variant="outline"
              className="mr-1"
              disabled={busy}
              onClick={() =>
                run(async () => {
                  await community.vote(poll.id, option.id);
                  setPoll(await community.latestPoll());
                })
              }
            >
              {option.label} ({option.votes})
            </Button>
          ))}
        </div>
      )}
      {wall?.entries.map((entry) => (
        <p key={entry.id} className="text-sm">
          <span className="font-semibold">{entry.author}</span> {entry.text}
        </p>
      ))}
      {wall && <Pager page={wall.page} totalPages={wall.totalPages} busy={busy} onPage={load} />}
      <Compose
        label={t('bbsNewPost')}
        busy={busy}
        onSend={(text) =>
          sendKeepingText(run, async () => {
            await community.postWall(text);
            toast.success(t('bbsSent'));
          })
        }
      />
    </div>
  );
}
