import { useState } from 'react';
import { toast } from '../../components/ui/sonner';
import { useLang } from '../i18n';
import { ROOM_TEXT_MAX } from './core/protocol';
import { BbsRooms } from './core/rooms';
import { useBbs, useBbsData, useBbsPages, useWrite } from './session';
import { Btn, Loaded, Pager, Panel, Row, TextField, WritePanel, textBudget } from './ui';

const PASSWORD_MAX = 19;

/** The chat room of the BBS node, and the other rooms it hears. */
export function Room() {
  const { t } = useLang();
  const { client, forget, setData } = useBbs();
  const [writing, write] = useWrite();
  const [password, setPassword] = useState('');
  const rooms = new BbsRooms(client);
  const room = useBbsData('room', () => rooms.info());
  const heard = useBbsData('heardRooms', () => rooms.list(), { auto: false });
  const info = room.value;

  return (
    <>
      {info?.on && info.canPost && (
        <WritePanel
          title={t('bbsNewPost')}
          maxBytes={textBudget('ROOM_POST', ROOM_TEXT_MAX)}
          onSend={async (text) => {
            const sent = await write(() => rooms.post(text));
            if (sent) {
              toast.success(t('bbsSent'));
              setData('page:roomPosts', 1);
              forget('roomPosts:');
            }
            return sent;
          }}
        />
      )}
      <Panel title={info?.on ? info.name : t('bbsRoom')}>
        <Loaded data={room}>
          {({ on, canRead }) =>
            !on ? (
              <p className="bbs-text bbs-dim">{t('bbsRoomOff')}</p>
            ) : canRead ? (
              <RoomPosts rooms={rooms} />
            ) : (
              <p className="bbs-text bbs-dim">{t('bbsRoomClosed')}</p>
            )
          }
        </Loaded>
        {info?.on && info.access !== 'open' && !(info.canRead && info.canPost) && (
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              if (await write(() => rooms.signIn(password))) {
                setPassword('');
                void room.load();
              }
            }}
          >
            <TextField
              label={t('bbsRoomPassword')}
              type="password"
              maxLength={PASSWORD_MAX}
              value={password}
              onChange={setPassword}
            />
            <div className="bbs-actions">
              <Btn type="submit" kind="main" icon="lock" disabled={writing || !password}>
                {t('bbsLogin')}
              </Btn>
            </div>
          </form>
        )}
      </Panel>
      <Panel title={t('bbsHeardRooms')}>
        {heard.value === undefined && !heard.loading && (
          <Row icon="door" label={t('bbsHeardRoomsAsk')} onClick={() => void heard.load()} />
        )}
        <Loaded data={heard} empty={(list) => list.length === 0}>
          {(list) => (
            <>
              {list.map((entry) => (
                <Row key={entry.pkHex} icon="door" label={entry.name} value={entry.pkHex} />
              ))}
            </>
          )}
        </Loaded>
      </Panel>
    </>
  );
}

function RoomPosts({ rooms }: { rooms: BbsRooms }) {
  const posts = useBbsPages('roomPosts', (page) => rooms.read(page));
  return (
    <Loaded data={posts} empty={(list) => list.messages.length === 0}>
      {(list) => (
        <>
          {list.messages.map((message, i) => (
            <article key={`${message.timestamp}-${i}`} className="bbs-post">
              <header>
                <span className="bbs-key">@{message.author}</span>
                <span className="bbs-leader" />
                <span className="bbs-dim">
                  {new Date(message.timestamp * 1000).toLocaleString([], {
                    dateStyle: 'short',
                    timeStyle: 'short',
                  })}
                </span>
              </header>
              <p>{message.text}</p>
            </article>
          ))}
          <Pager page={posts.page} totalPages={list.totalPages} onPage={posts.setPage} />
        </>
      )}
    </Loaded>
  );
}
