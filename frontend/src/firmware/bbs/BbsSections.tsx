import { useId, useState } from 'react';
import { toast } from '../../components/ui/sonner';
import { useLang } from '../i18n';
import type { BbsBoardSummary, BbsMailItem, BbsPostItem } from './core/client';
import { BbsCommunity } from './core/community';
import { boardName } from './BbsHome';
import { useBbs, useBbsData, useBbsPages, useWrite, type Screen } from './session';
import {
  Btn,
  Compose,
  ConfirmBtn,
  Icon,
  Loaded,
  Meter,
  Pager,
  Panel,
  Row,
  TextField,
  WritePanel,
  textBudget,
  utf8Length,
} from './ui';

// Sizes the firmware stores (BbsTypes.h)
const POST_MAX = 128;
const WALL_MAX = 100;
const RECIPIENT_MAX = 31;

function Post({ post, onDelete }: { post: BbsPostItem; onDelete?: () => void }) {
  const { t } = useLang();
  return (
    <article className="bbs-post">
      <header>
        <span className="bbs-key">@{post.author}</span>
        {post.pinned && (
          <span className="bbs-accent" title={t('bbsPinned')}>
            <Icon name="pin" />
          </span>
        )}
        <span className="bbs-leader" />
        <span className="bbs-dim">#{post.seq}</span>
        {onDelete && (
          <ConfirmBtn
            kind="quiet"
            icon="trash"
            aria-label={t('remove')}
            title={t('remove')}
            question={t('bbsConfirmDeletePost')}
            onConfirm={onDelete}
          />
        )}
      </header>
      <p>{post.text}</p>
    </article>
  );
}

export function Board({ screen }: { screen: Screen }) {
  const { t } = useLang();
  const { client, hello, forget, setData } = useBbs();
  const [, write] = useWrite();
  const id = Number(screen.id);
  const key = `board:${id}`;
  const posts = useBbsPages(key, (page) => client.readBoardPage(id, page));
  const changed = () => {
    forget('boards');
    forget(`latest:${id}`);
    forget(`${key}:`);
  };

  return (
    <>
      <WritePanel
        title={t('bbsNewPost')}
        maxBytes={textBudget(`POST:${id}:`, POST_MAX)}
        onSend={async (text) => {
          const sent = await write(() => client.postBoard(id, text));
          if (sent) {
            toast.success(t('bbsSent'));
            setData(`page:${key}`, 1);
            changed();
          }
          return sent;
        }}
      />
      <Panel title={screen.title ?? t('bbsBoards')}>
        <Loaded data={posts} empty={(list) => list.entries.length === 0}>
          {(list) => (
            <>
              {list.entries.map((post) => (
                <Post
                  key={post.seq}
                  post={post}
                  onDelete={
                    post.author === hello.handle
                      ? async () => {
                          // SysOp deletion uses a text command, which this link does not carry.
                          const deleted = await write(() =>
                            client.deleteBoardPost(id, post.seq, undefined, { asSysOp: false })
                          );
                          if (deleted) changed();
                        }
                      : undefined
                  }
                />
              ))}
              <Pager page={posts.page} totalPages={list.totalPages} onPage={posts.setPage} />
            </>
          )}
        </Loaded>
      </Panel>
    </>
  );
}

/** The start of the last posts of every board: one short reply per board. */
export function Latest() {
  const { client } = useBbs();
  const boards = useBbsData('boards', () => client.listBoards());
  return (
    <Loaded data={boards} empty={(list) => list.every(({ postCount }) => postCount === 0)}>
      {(list) => (
        <>
          {list
            .filter(({ postCount }) => postCount > 0)
            .map((board) => (
              <LatestOf key={board.id} board={board} />
            ))}
        </>
      )}
    </Loaded>
  );
}

function LatestOf({ board }: { board: BbsBoardSummary }) {
  const { t } = useLang();
  const { client, open } = useBbs();
  const posts = useBbsData(`latest:${board.id}`, () =>
    client.readBoardPage(board.id, 1, undefined, { preview: true })
  );
  const title = boardName(board.name);
  return (
    <Panel title={title}>
      <Loaded data={posts} empty={(list) => list.entries.length === 0}>
        {(list) => (
          <>
            {list.entries.map((post) => (
              <Post key={post.seq} post={post} />
            ))}
          </>
        )}
      </Loaded>
      <Row
        label={t('bbsOpenBoard')}
        onClick={() => open({ name: 'board', id: String(board.id), title })}
      />
    </Panel>
  );
}

export function Bulletin({ screen }: { screen: Screen }) {
  const { t } = useLang();
  const { client } = useBbs();
  const bulletin = useBbsData(`bulletin:${screen.id}`, () =>
    client.readBulletin(Number(screen.id))
  );
  return (
    <Panel title={screen.title ?? t('bbsBulletins')}>
      <Loaded data={bulletin}>
        {({ body }) => <p className="bbs-text bbs-body-text bbs-hi">{body}</p>}
      </Loaded>
    </Panel>
  );
}

export function Mail() {
  const { t } = useLang();
  const { client, open } = useBbs();
  const mail = useBbsPages('mail', (page) => client.listMailPage(page));
  return (
    <>
      <div>
        <Btn kind="main" icon="compose" onClick={() => open({ name: 'mailNew' })}>
          {t('bbsWriteMail')}
        </Btn>
      </div>
      <Panel title={t('bbsInbox')}>
        <Loaded data={mail} empty={(list) => list.entries.length === 0}>
          {(list) => (
            <>
              {list.entries.map((entry) => (
                <Row
                  key={entry.id}
                  icon="mail"
                  label={`@${entry.from}`}
                  detail={entry.preview}
                  value={
                    entry.unread ? <span className="bbs-badge">{t('bbsNew')}</span> : undefined
                  }
                  onClick={() => open({ name: 'mailItem', id: String(entry.id) })}
                />
              ))}
              <Pager page={mail.page} totalPages={list.totalPages} onPage={mail.setPage} />
            </>
          )}
        </Loaded>
      </Panel>
    </>
  );
}

export function MailItem({ screen }: { screen: Screen }) {
  const { t } = useLang();
  const { client, hello, setHello, data, setData, forget, open, back } = useBbs();
  const [writing, write] = useWrite();
  const id = Number(screen.id);
  const mail = useBbsData(`mailItem:${id}`, async () => {
    const read = await client.readMail(id);
    // Reading marks it as read on the BBS
    for (const [key, page] of Object.entries(data).filter(([k]) => k.startsWith('mail:'))) {
      const list = page as { entries: BbsMailItem[] };
      if (!list.entries.some((entry) => entry.id === id && entry.unread)) continue;
      setHello({ unreadMail: Math.max(0, hello.unreadMail - 1) });
      setData(key, {
        ...list,
        entries: list.entries.map((e) => (e.id === id ? { ...e, unread: false } : e)),
      });
    }
    return read;
  });
  return (
    <Panel title={t('bbsMail')}>
      <Loaded data={mail}>
        {({ from, body }) => (
          <>
            <p className="bbs-text">
              {t('bbsFrom')} <span className="bbs-key">@{from}</span>
            </p>
            <p className="bbs-text bbs-body-text bbs-hi">{body}</p>
            <div className="bbs-actions">
              <Btn kind="main" icon="compose" onClick={() => open({ name: 'mailNew', id: from })}>
                {t('bbsReply')}
              </Btn>
              <ConfirmBtn
                kind="danger"
                icon="trash"
                disabled={writing}
                question={t('bbsConfirmDelete')}
                onConfirm={async () => {
                  if (!(await write(() => client.deleteMail(id)))) return;
                  forget('mail:');
                  back();
                }}
              >
                {t('remove')}
              </ConfirmBtn>
            </div>
          </>
        )}
      </Loaded>
    </Panel>
  );
}

export function MailNew({ screen }: { screen: Screen }) {
  const { t } = useLang();
  const { client, data, back, open } = useBbs();
  const [, write] = useWrite();
  const [to, setTo] = useState(screen.id ?? '');
  const recipient = to.trim().replace(/^@/, '');
  const invalid = recipient.includes(':') || utf8Length(recipient) > RECIPIENT_MAX;
  const names = useId();
  // Suggestions cost nothing: only the users already read from the directory
  const known = Object.entries(data)
    .filter(([key]) => key.startsWith('users:'))
    .flatMap(([, page]) => (page as { entries: { handle: string }[] }).entries);
  return (
    <Panel title={t('bbsWriteMail')}>
      <TextField
        label={t('bbsRecipient')}
        value={to}
        onChange={setTo}
        autoFocus={!screen.id}
        aria-invalid={invalid}
        list={names}
      />
      <datalist id={names}>
        {known.map(({ handle }) => (
          <option key={handle} value={handle} />
        ))}
      </datalist>
      <Compose
        label={t('bbsText')}
        lines={4}
        autoFocus={!!screen.id}
        disabled={!recipient || invalid}
        maxBytes={textBudget(`MAIL_SEND:${recipient}:`, POST_MAX)}
        onSend={async (text) => {
          const sent = await write(() => client.sendMail(recipient, text));
          if (sent) {
            toast.success(t('bbsSent'));
            back();
          }
          return sent;
        }}
      >
        <Btn icon="users" onClick={() => open({ name: 'directory' })}>
          {t('bbsDirectory')}
        </Btn>
      </Compose>
    </Panel>
  );
}

export function Directory() {
  const { t } = useLang();
  const { client, hello, open } = useBbs();
  const users = useBbsPages('users', (page) => client.listUsersPage(page));
  return (
    <Panel title={t('bbsDirectory')}>
      <Loaded data={users} empty={(list) => list.entries.length === 0}>
        {(list) => (
          <>
            {list.entries.map((user) => (
              <Row
                key={user.handle}
                icon="profile"
                label={`@${user.handle}`}
                value={
                  user.isSysOp ? 'SysOp' : user.handle === hello.handle ? t('bbsYou') : undefined
                }
                onClick={
                  user.handle === hello.handle
                    ? undefined
                    : () => open({ name: 'mailNew', id: user.handle })
                }
              />
            ))}
            <Pager page={users.page} totalPages={list.totalPages} onPage={users.setPage} />
          </>
        )}
      </Loaded>
    </Panel>
  );
}

export function News() {
  const { t } = useLang();
  const { client } = useBbs();
  const feeds = useBbsData('feeds', () => client.feeds());
  return (
    <Loaded
      data={feeds}
      empty={({ weather, solar, news }) =>
        !weather.valid && !solar.valid && news.headlines.length === 0
      }
    >
      {({ weather, solar, news }) => (
        <>
          {weather.valid && (
            <Panel title={`${t('bbsWeather')} · ${weather.location}`}>
              <Meter
                label={t('bbsTemperature')}
                value={`${(weather.tempTenthsC / 10).toFixed(1)} °C`}
              />
              <Meter label={t('bbsHumidity')} value={`${weather.humidity} %`} />
              <Meter
                label={t('bbsWind')}
                value={`${(weather.windTenthsKmh / 10).toFixed(1)} km/h`}
              />
              <Meter label={t('bbsRain')} value={`${weather.precipPct} %`} />
              {weather.old && <p className="bbs-text bbs-dim">{t('bbsOldData')}</p>}
            </Panel>
          )}
          {solar.valid && (
            <Panel title={t('bbsSolar')}>
              <Meter label="SFI" value={solar.sfi} />
              <Meter label="SN" value={solar.sunspots} />
              <Meter label="A / K" value={`${solar.aIndex} / ${solar.kIndex}`} />
              <Meter label="X-Ray" value={solar.xray} />
              <Meter label="80 m" value={solar.band80m} />
              <Meter label="20 m" value={solar.band20m} />
              <Meter label="15 m" value={solar.band15m} />
              {solar.old && <p className="bbs-text bbs-dim">{t('bbsOldData')}</p>}
            </Panel>
          )}
          {news.headlines.length > 0 && (
            <Panel title={t('bbsHeadlines')}>
              {news.headlines.map((headline) => (
                <Row key={headline.id} icon="news" label={headline.title} detail=" " />
              ))}
            </Panel>
          )}
        </>
      )}
    </Loaded>
  );
}

export function Wall() {
  const { t } = useLang();
  const { client, forget, setData } = useBbs();
  const [, write] = useWrite();
  const community = new BbsCommunity(client);
  const wall = useBbsPages('wall', (page) => community.listWall(page));
  return (
    <>
      <WritePanel
        title={t('bbsSignWall')}
        maxBytes={textBudget('WALL_POST', WALL_MAX)}
        onSend={async (text) => {
          const sent = await write(() => community.postWall(text));
          if (sent) {
            toast.success(t('bbsSent'));
            setData('page:wall', 1);
            forget('wall:');
          }
          return sent;
        }}
      />
      <Panel title={t('bbsWall')}>
        <Loaded data={wall} empty={(list) => list.entries.length === 0}>
          {(list) => (
            <>
              {list.entries.map((entry) => (
                <Post
                  key={entry.id}
                  post={{ seq: entry.id, author: entry.author, text: entry.text, pinned: false }}
                />
              ))}
              <Pager page={wall.page} totalPages={list.totalPages} onPage={wall.setPage} />
            </>
          )}
        </Loaded>
      </Panel>
    </>
  );
}

export function Poll() {
  const { t } = useLang();
  const { client } = useBbs();
  const [writing, write] = useWrite();
  const community = new BbsCommunity(client);
  // Null when there is none, which is something read
  const poll = useBbsData('poll', () => community.latestPoll());
  return (
    <Panel title={t('bbsPoll')}>
      <Loaded data={poll}>
        {(value) => {
          if (!value) return <p className="bbs-text bbs-dim">{t('bbsNoPoll')}</p>;
          const total = value.options.reduce((sum, option) => sum + option.votes, 0);
          return (
            <>
              <p className="bbs-text bbs-hi">{value.question}</p>
              {value.options.map((option) => (
                <div key={option.id}>
                  <div className="bbs-actions">
                    <Btn
                      disabled={writing}
                      onClick={async () => {
                        if (await write(() => community.vote(value.id, option.id))) {
                          toast.success(t('bbsVoted'));
                          void poll.load();
                        }
                      }}
                    >
                      {option.label}
                    </Btn>
                    <span className="bbs-gauge bbs-ok flex-1" aria-hidden="true">
                      <span style={{ width: `${total ? (option.votes / total) * 100 : 0}%` }} />
                    </span>
                    <span className="bbs-hi">{option.votes}</span>
                  </div>
                </div>
              ))}
            </>
          );
        }}
      </Loaded>
    </Panel>
  );
}
