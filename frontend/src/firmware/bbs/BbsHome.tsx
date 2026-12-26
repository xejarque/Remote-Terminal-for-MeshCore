import { useLang } from '../i18n';
import type { BbsNodeTelemetry } from './core/client';
import { formatUptime } from './core/station-meters';
import { Logo } from './art';
import { useBbs, useBbsData, useRefresh } from './session';
import { Loaded, Meter, Panel, Row } from './ui';

export const boardName = (name: string) => `#${name.replace(/\*$/, '')}`;

/** The state of the node that hosts the BBS. */
export function Signal() {
  const { client } = useBbs();
  const node = useBbsData('node', () => client.nodeInfo(), { priority: 3 });
  return <Loaded data={node}>{(value) => <Meters node={value} />}</Loaded>;
}

function Meters({ node }: { node: BbsNodeTelemetry }) {
  const { t } = useLang();
  const snr = Number(node.snrDb);
  return (
    <div>
      {/* On mains power it reports no battery, and before hearing anyone no signal */}
      {node.batteryMv > 0 && (
        <Meter
          label={t('bbsBattery')}
          value={`${(node.batteryMv / 1000).toFixed(2)} V`}
          fill={(node.batteryMv - 3300) / 850}
        />
      )}
      <Meter label="SNR" value={`${node.snrDb} dB`} fill={(snr + 20) / 30} />
      {node.rssiDbm < 0 && (
        <Meter label="RSSI" value={`${node.rssiDbm} dBm`} fill={(node.rssiDbm + 130) / 70} />
      )}
      <Meter label={t('bbsNeighbors')} value={node.neighbors} />
      <Meter label={t('bbsHops')} value={node.hops} />
      <Meter label={t('bbsUptime')} value={formatUptime(node.uptimeSecs)} />
    </div>
  );
}

export function Home({ station }: { station: string }) {
  const { t } = useLang();
  const { client, hello, setHello, run, open } = useBbs();
  const boards = useBbsData('boards', () => client.listBoards(), { priority: 1 });
  const bulletins = useBbsData('bulletins', () => client.listBulletinsPage(1), { priority: 2 });
  useRefresh(() => void run(async () => setHello(await client.hello()), { priority: 1 }));

  return (
    <>
      <div className="bbs-column">
        <Panel title={t('bbsStation')}>
          <div className="bbs-text space-y-1">
            <div className="bbs-narrow pb-2">
              <Logo />
            </div>
            <p className="bbs-hi">{station}</p>
            {hello.motd && <p>{hello.motd}</p>}
            <p className="bbs-key">
              {t('bbsHandle')}: @{hello.handle}
            </p>
          </div>
          {hello.unreadMail > 0 && (
            <Row
              icon="mail"
              label={t('bbsUnread')}
              value={hello.unreadMail}
              onClick={() => open({ name: 'mail' })}
            />
          )}
          {hello.pendingTurns > 0 && (
            <Row
              icon="games"
              label={t('bbsPendingTurns')}
              value={hello.pendingTurns}
              onClick={() => open({ name: 'games' })}
            />
          )}
          <div className="bbs-narrow">
            <Signal />
          </div>
        </Panel>
        <Panel title={t('bbsBoards')}>
          <Loaded data={boards} empty={(list) => list.length === 0}>
            {(list) => (
              <>
                {list.map((board, i) => (
                  <Row
                    key={board.id}
                    mark={i + 1}
                    label={boardName(board.name)}
                    detail={board.name.endsWith('*') ? t('bbsShared') : undefined}
                    value={`${board.postCount} ${t(board.postCount === 1 ? 'bbsMessage' : 'bbsMessages')}`}
                    onClick={() =>
                      open({ name: 'board', id: String(board.id), title: boardName(board.name) })
                    }
                  />
                ))}
              </>
            )}
          </Loaded>
        </Panel>
      </div>
      <div className="bbs-column">
        <Panel title={t('bbsWhatsNew')}>
          <Row
            icon="news"
            label={t('bbsLatest')}
            detail={t('bbsLatestHelp')}
            onClick={() => open({ name: 'latest' })}
          />
        </Panel>
        <Panel title={t('bbsBulletins')}>
          <Loaded data={bulletins} empty={(list) => list.entries.length === 0}>
            {(list) => (
              <>
                {list.entries.map((entry) => (
                  <Row
                    key={entry.id}
                    icon="bulletin"
                    label={entry.title}
                    onClick={() =>
                      open({ name: 'bulletin', id: String(entry.id), title: entry.title })
                    }
                  />
                ))}
              </>
            )}
          </Loaded>
        </Panel>
        <Panel title={t('bbsCommunity')}>
          <Row
            icon="wall"
            label={t('bbsWall')}
            detail={t('bbsWallHelp')}
            onClick={() => open({ name: 'wall' })}
          />
          <Row
            icon="poll"
            label={t('bbsPoll')}
            detail={t('bbsPollHelp')}
            onClick={() => open({ name: 'poll' })}
          />
          <Row
            icon="door"
            label={t('bbsRoom')}
            detail={t('bbsRoomHelp')}
            onClick={() => open({ name: 'room' })}
          />
          <Row
            icon="users"
            label={t('bbsDirectory')}
            detail={t('bbsDirectoryHelp')}
            onClick={() => open({ name: 'directory' })}
          />
          <Row
            icon="profile"
            label={t('bbsProfile')}
            detail={t('bbsProfileHelp')}
            onClick={() => open({ name: 'profile' })}
          />
        </Panel>
      </div>
    </>
  );
}
