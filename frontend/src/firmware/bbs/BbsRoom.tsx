import { useState } from 'react';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { toast } from '../../components/ui/sonner';
import { useLang } from '../i18n';
import { Compose, Empty, Load, Pager, textBudget, useFirstLoad } from './common';
import {
  BbsRooms,
  ROOM_TEXT_MAX,
  type KnownRoom,
  type LocalRoom,
  type RoomMessage,
} from './core/rooms';
import type { SectionProps } from './types';

/** The chat room of the BBS node, and the other rooms it hears. */
export function BbsRoom({ client, run, busy }: SectionProps) {
  const { t } = useLang();
  const [room, setRoom] = useState<LocalRoom | null>(null);
  const [messages, setMessages] = useState<{
    page: number;
    totalPages: number;
    messages: RoomMessage[];
  } | null>(null);
  const [heard, setHeard] = useState<KnownRoom[] | null>(null);
  const [password, setPassword] = useState('');
  const rooms = new BbsRooms(client);

  const load = (page = 1) =>
    run(async () => {
      const info = await rooms.info();
      setRoom(info);
      setMessages(info.on && info.canRead ? await rooms.read(page) : null);
    });
  useFirstLoad(load);

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-2">
        <Load busy={busy} onClick={() => load(messages?.page ?? 1)} />
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={busy}
          onClick={() => run(async () => setHeard(await rooms.list()))}
        >
          {t('bbsHeardRooms')}
        </Button>
      </div>
      {room && !room.on && <p className="text-sm text-muted-foreground">{t('bbsRoomOff')}</p>}
      {room?.on && (
        <>
          <p className="text-sm font-medium">
            {room.name} ({room.posts})
          </p>
          <Empty show={messages?.messages.length === 0} />
          {messages?.messages.map((message, i) => (
            <p key={`${message.timestamp}-${i}`} className="break-words text-sm">
              <span className="text-xs text-muted-foreground">
                {new Date(message.timestamp * 1000).toLocaleString()}
              </span>{' '}
              <span className="font-semibold">{message.author}</span> {message.text}
            </p>
          ))}
          {messages && (
            <Pager
              page={messages.page}
              totalPages={messages.totalPages}
              busy={busy}
              onPage={load}
            />
          )}
          {!(room.canRead && room.canPost) && room.access !== 'open' && (
            <form
              className="flex gap-2"
              onSubmit={async (e) => {
                e.preventDefault();
                if (await run(() => rooms.signIn(password))) {
                  setPassword('');
                  void load();
                }
              }}
            >
              <Input
                className="h-8 w-48"
                type="password"
                autoComplete="off"
                maxLength={19}
                aria-label={t('bbsRoomPassword')}
                placeholder={t('bbsRoomPassword')}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
              <Button type="submit" size="sm" disabled={busy || !password}>
                {t('bbsLogin')}
              </Button>
            </form>
          )}
          {room.canPost && (
            <Compose
              label={t('bbsNewPost')}
              busy={busy}
              maxBytes={textBudget('ROOM_POST', ROOM_TEXT_MAX)}
              onSend={async (text) => {
                const sent = await run(() => rooms.post(text), { write: true });
                if (sent) {
                  toast.success(t('bbsSent'));
                  void load();
                }
                return sent;
              }}
            />
          )}
        </>
      )}
      <Empty show={heard?.length === 0} />
      {heard && heard.length > 0 && (
        <ul className="list-disc pl-4 text-sm">
          {heard.map((entry) => (
            <li key={entry.pkHex}>
              {entry.name} <span className="text-xs text-muted-foreground">{entry.pkHex}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
