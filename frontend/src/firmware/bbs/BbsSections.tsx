import { useState } from 'react';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { toast } from '../../components/ui/sonner';
import { useLang } from '../i18n';
import { Compose, Empty, Load, Pager, textBudget, useFirstLoad, utf8Length } from './common';
import type {
  BbsBoardPage,
  BbsBoardSummary,
  BbsBulletinDetail,
  BbsBulletinSummary,
  BbsFeedsSnapshot,
  BbsMailDetail,
  BbsMailItem,
  BbsPostItem,
  BbsUserSummary,
} from './core/client';
import { BbsCommunity, type BbsPoll, type WallPage } from './core/community';
import type { SectionProps } from './types';

// Sizes the firmware stores (BbsTypes.h)
const POST_MAX = 128;
const WALL_MAX = 100;

export function BbsBoards({ client, hello, run, busy }: SectionProps) {
  const { t } = useLang();
  const [boards, setBoards] = useState<BbsBoardSummary[] | null>(null);
  const [board, setBoard] = useState<BbsBoardSummary | null>(null);
  const [posts, setPosts] = useState<BbsBoardPage | null>(null);
  const [latest, setLatest] = useState<{ board: BbsBoardSummary; posts: BbsPostItem[] }[]>([]);

  const load = () => run(async () => setBoards(await client.listBoards()));
  useFirstLoad(load);

  const open = (target: BbsBoardSummary, page = 1) =>
    run(async () => {
      const result = await client.readBoardPage(target.id, page);
      setLatest([]);
      setBoard(target);
      setPosts(result);
    });

  /** The start of the last posts of every board: one short reply per board. */
  const whatsNew = () =>
    run(async () => {
      const list = await client.listBoards();
      setBoards(list);
      setBoard(null);
      setLatest([]);
      for (const entry of list.filter(({ postCount }) => postCount > 0)) {
        const page = await client.readBoardPage(entry.id, 1, undefined, { preview: true });
        setLatest((found) => [...found, { board: entry, posts: page.entries }]);
      }
    });

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-2">
        <Load busy={busy} onClick={() => (board ? open(board, posts?.page) : load())} />
        <Button type="button" size="sm" variant="outline" disabled={busy} onClick={whatsNew}>
          {t('bbsWhatsNew')}
        </Button>
      </div>
      <Empty show={boards?.length === 0} />
      <div className="flex flex-wrap gap-1">
        {boards?.map((entry) => (
          <Button
            key={entry.id}
            type="button"
            size="sm"
            variant={board?.id === entry.id ? 'default' : 'outline'}
            disabled={busy}
            onClick={() => open(entry)}
          >
            {entry.name} ({entry.postCount})
          </Button>
        ))}
      </div>
      {latest.map((entry) => (
        <div key={entry.board.id} className="text-sm">
          <p className="font-medium">{entry.board.name}</p>
          {entry.posts.map((post) => (
            <p key={post.seq}>
              <span className="font-semibold">{post.author}</span> {post.text}
            </p>
          ))}
        </div>
      ))}
      {board && posts && (
        <>
          <Empty show={posts.entries.length === 0} />
          {posts.entries.map((post) => (
            <div key={post.seq} className="flex items-start gap-2 text-sm">
              <p className="min-w-0 flex-1 break-words">
                <span className="font-semibold">{post.author}</span> {post.pinned && '📌 '}
                <span className="whitespace-pre-wrap">{post.text}</span>
              </p>
              {post.author === hello.handle && (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  disabled={busy}
                  onClick={async () => {
                    if (!window.confirm(t('bbsConfirmDeletePost'))) return;
                    const deleted = await run(
                      // SysOp deletion uses a text command, which this link does not carry.
                      () =>
                        client.deleteBoardPost(board.id, post.seq, undefined, { asSysOp: false }),
                      { write: true }
                    );
                    if (deleted) void open(board, posts.page);
                  }}
                >
                  {t('remove')}
                </Button>
              )}
            </div>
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
            maxBytes={textBudget(`POST:${board.id}:`, POST_MAX)}
            onSend={async (text) => {
              const sent = await run(() => client.postBoard(board.id, text), { write: true });
              if (sent) {
                toast.success(t('bbsSent'));
                void open(board, posts.page);
              }
              return sent;
            }}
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
  useFirstLoad(load);

  return (
    <div className="space-y-2">
      <Load busy={busy} onClick={() => load(list?.page ?? 1)} />
      <Empty show={list?.entries.length === 0} />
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
          <p className="whitespace-pre-wrap break-words">{mail.body}</p>
          <div className="flex gap-2">
            <Button type="button" size="sm" variant="outline" onClick={() => setTo(mail.from)}>
              {t('bbsReply')}
            </Button>
            <Button
              type="button"
              size="sm"
              variant="destructive"
              disabled={busy}
              onClick={async () => {
                if (!window.confirm(t('bbsConfirmDelete'))) return;
                if (!(await run(() => client.deleteMail(mail.id), { write: true }))) return;
                setMail(null);
                void load(list?.page ?? 1);
              }}
            >
              {t('remove')}
            </Button>
          </div>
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
        busy={busy || !to.trim() || to.includes(':') || utf8Length(to.trim()) > 31}
        maxBytes={textBudget(`MAIL_SEND:${to.trim()}:`, POST_MAX)}
        onSend={async (text) => {
          const sent = await run(() => client.sendMail(to.trim(), text), { write: true });
          if (sent) toast.success(t('bbsSent'));
          return sent;
        }}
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
  useFirstLoad(load);

  return (
    <div className="space-y-2">
      <Load busy={busy} onClick={() => load(users?.page ?? 1)} />
      <Empty show={users?.entries.length === 0} />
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
  useFirstLoad(load);

  return (
    <div className="space-y-2">
      <Load busy={busy} onClick={() => load(list?.page ?? 1)} />
      <Empty show={list?.entries.length === 0} />
      <div className="flex flex-wrap gap-1">
        {list?.entries.map((entry) => (
          <Button
            key={entry.id}
            type="button"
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
  const { t } = useLang();
  const [feeds, setFeeds] = useState<BbsFeedsSnapshot | null>(null);
  const load = () => run(async () => setFeeds(await client.feeds()));
  useFirstLoad(load);
  return (
    <div className="space-y-2">
      <Load busy={busy} onClick={load} />
      <Empty
        show={
          !!feeds && !feeds.weather.valid && !feeds.solar.valid && feeds.news.headlines.length === 0
        }
      />
      {feeds?.weather.valid && (
        <p className="text-sm">
          {feeds.weather.location}: {(feeds.weather.tempTenthsC / 10).toFixed(1)} °C ·{' '}
          {feeds.weather.humidity}% · {(feeds.weather.windTenthsKmh / 10).toFixed(1)} km/h · ☔{' '}
          {feeds.weather.precipPct}%{feeds.weather.old && ` (${t('bbsOldData')})`}
        </p>
      )}
      {feeds?.solar.valid && (
        <p className="text-sm">
          SFI {feeds.solar.sfi} · SN {feeds.solar.sunspots} · A {feeds.solar.aIndex} · K{' '}
          {feeds.solar.kIndex} · X {feeds.solar.xray} · 80m {feeds.solar.band80m} · 20m{' '}
          {feeds.solar.band20m} · 15m {feeds.solar.band15m}
          {feeds.solar.old && ` (${t('bbsOldData')})`}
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
  useFirstLoad(load);
  const loadPoll = () =>
    run(async () => {
      const latest = await community.latestPoll();
      setPoll(latest);
      if (!latest) toast.info(t('bbsNoPoll'));
    });

  return (
    <div className="space-y-2">
      <div className="flex gap-2">
        <Load busy={busy} onClick={() => load(wall?.page ?? 1)} />
        <Button size="sm" variant="outline" disabled={busy} onClick={loadPoll}>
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
              onClick={async () => {
                if (await run(() => community.vote(poll.id, option.id), { write: true })) {
                  toast.success(t('bbsVoted'));
                  void loadPoll();
                }
              }}
            >
              {option.label} ({option.votes})
            </Button>
          ))}
        </div>
      )}
      <Empty show={wall?.entries.length === 0} />
      {wall?.entries.map((entry) => (
        <p key={entry.id} className="text-sm">
          <span className="font-semibold">{entry.author}</span> {entry.text}
        </p>
      ))}
      {wall && <Pager page={wall.page} totalPages={wall.totalPages} busy={busy} onPage={load} />}
      <Compose
        label={t('bbsNewPost')}
        busy={busy}
        maxBytes={textBudget('WALL_POST', WALL_MAX)}
        onSend={async (text) => {
          const sent = await run(() => community.postWall(text), { write: true });
          if (sent) {
            toast.success(t('bbsSent'));
            void load(wall?.page ?? 1);
          }
          return sent;
        }}
      />
    </div>
  );
}
