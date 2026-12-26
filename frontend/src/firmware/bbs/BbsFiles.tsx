import { useRef, useState } from 'react';
import { toast } from '../../components/ui/sonner';
import { useLang } from '../i18n';
import { ansiArtLines } from './core/ansi-art';
import type { BbsMediaDownload } from './core/client';
import { mediaPreviewSource } from './core/media-preview';
import { MEDIA_CHUNK_BYTES, MEDIA_MAX_BYTES, type MediaKindName } from './core/protocol';
import { useBbs, useBbsData, useBbsPages, useWrite, type Screen } from './session';
import { Btn, ConfirmBtn, Loaded, Pager, Panel, Row, TextField } from './ui';

const EXTENSION: Record<string, string> = { ansi: 'ans', img: 'bmp', aud: 'wav' };
/** The BBS answers one file request every four seconds. */
const SECONDS_PER_CHUNK = 4;
const duration = (bytes: number) => {
  const seconds = (Math.ceil(bytes / MEDIA_CHUNK_BYTES) + 2) * SECONDS_PER_CHUNK;
  return seconds < 90 ? `~${seconds} s` : `~${Math.round(seconds / 60)} min`;
};

/** The kind of a picked file, or null when the BBS clients could not show it. */
function kindOf(name: string, bytes: Uint8Array): MediaKindName | null {
  if (/\.(ans|asc|txt|nfo)$/i.test(name)) return 'ansi';
  if (mediaPreviewSource('img', bytes)) return 'img';
  return mediaPreviewSource('aud', bytes) ? 'aud' : null;
}

function save({ info, bytes }: BbsMediaDownload) {
  const url = URL.createObjectURL(new Blob([bytes.slice()]));
  const link = document.createElement('a');
  link.href = url;
  link.download = `${info.title.replace(/[^\p{L}\p{N}._-]+/gu, '_') || info.id}.${EXTENSION[info.kind] ?? 'bin'}`;
  link.click();
  URL.revokeObjectURL(url);
}

function Preview({ file }: { file: BbsMediaDownload }) {
  const { t } = useLang();
  if (file.info.kind === 'ansi') {
    return (
      <pre className="overflow-x-auto bg-black p-2 leading-none">
        {ansiArtLines(new TextDecoder().decode(file.bytes)).map((runs, i) => (
          <div key={i}>
            {runs.map((piece, j) => (
              <span key={j} style={{ color: piece.fg, backgroundColor: piece.bg }}>
                {piece.text}
              </span>
            ))}
          </div>
        ))}
      </pre>
    );
  }
  const source = mediaPreviewSource(file.info.kind, file.bytes);
  if (!source) return <p className="bbs-dim">{t('bbsNoPreview')}</p>;
  return file.info.kind === 'img' ? (
    <img
      src={source}
      alt={file.info.title}
      className="max-h-96 min-w-48"
      style={{ imageRendering: 'pixelated' }}
    />
  ) : (
    <audio controls src={source} />
  );
}

export function Files() {
  const { t } = useLang();
  const { client, forget, open } = useBbs();
  const [writing, write] = useWrite();
  const [title, setTitle] = useState('');
  const [picked, setPicked] = useState<{ name: string; kind: MediaKindName; bytes: Uint8Array }>();
  const picker = useRef<HTMLInputElement>(null);
  const files = useBbsPages('files', (page) => client.mediaListPage(page));

  const pick = async (file: File) => {
    if (file.size < 1 || file.size > MEDIA_MAX_BYTES) {
      toast.error(t('bbsFileSize'));
      return;
    }
    const bytes = new Uint8Array(await file.arrayBuffer());
    const kind = kindOf(file.name, bytes);
    if (!kind) {
      toast.error(t('bbsFileKind'));
      return;
    }
    setPicked({ name: file.name, kind, bytes });
    setTitle(file.name.replace(/\.[^.]+$/, ''));
  };

  return (
    <>
      <Panel title={t('bbsFiles')}>
        <Loaded data={files} empty={(list) => list.items.length === 0}>
          {(list) => (
            <>
              {list.items.map((item) => (
                <Row
                  key={item.id}
                  icon="files"
                  label={item.title}
                  detail={`${EXTENSION[item.kind] ?? item.kind} · ${item.sizeBytes} B`}
                  value={duration(item.sizeBytes)}
                  onClick={() => open({ name: 'file', id: String(item.id), title: item.title })}
                />
              ))}
              <Pager page={files.page} totalPages={list.totalPages} onPage={files.setPage} />
            </>
          )}
        </Loaded>
      </Panel>
      <Panel title={t('bbsUpload')}>
        <p className="bbs-text bbs-dim">{t('bbsFileHelp')}</p>
        <input
          ref={picker}
          type="file"
          className="hidden"
          aria-label={t('bbsPickFile')}
          accept=".ans,.asc,.txt,.nfo,.bmp,.wav"
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = '';
            if (file) void pick(file);
          }}
        />
        {picked && <TextField label={t('bbsFileTitle')} value={title} onChange={setTitle} />}
        <div className="bbs-actions">
          <Btn icon="files" disabled={writing} onClick={() => picker.current?.click()}>
            {picked?.name ?? t('bbsPickFile')}
          </Btn>
          {picked && (
            <Btn
              kind="main"
              icon="send"
              disabled={writing}
              onClick={async () => {
                const name = title.trim() || picked.name;
                if (await write(() => client.mediaUpload(picked.kind, name, picked.bytes))) {
                  toast.success(t('bbsSent'));
                  setPicked(undefined);
                  forget('files:');
                }
              }}
            >
              {writing ? t('bbsSending') : `${t('bbsSend')} (${duration(picked.bytes.length)})`}
            </Btn>
          )}
        </div>
      </Panel>
    </>
  );
}

export function FileItem({ screen }: { screen: Screen }) {
  const { t } = useLang();
  const { client, hello, forget, back } = useBbs();
  const [writing, write] = useWrite();
  const file = useBbsData(`file:${screen.id}`, () => client.mediaDownload(Number(screen.id)));
  return (
    <Panel title={screen.title ?? t('bbsFiles')}>
      <Loaded data={file}>
        {(value) => (
          <>
            <p className="bbs-text">
              {t('bbsFrom')} <span className="bbs-key">@{value.info.author}</span>
            </p>
            <div className="px-2">
              <Preview file={value} />
            </div>
            <div className="bbs-actions">
              <Btn kind="main" icon="files" onClick={() => save(value)}>
                {t('bbsDownload')}
              </Btn>
              {value.info.author === hello.handle && (
                <ConfirmBtn
                  kind="danger"
                  icon="trash"
                  disabled={writing}
                  question={t('bbsConfirmDeleteFile')}
                  onConfirm={async () => {
                    if (!(await write(() => client.mediaDelete(value.info.id)))) return;
                    forget('files:');
                    back();
                  }}
                >
                  {t('remove')}
                </ConfirmBtn>
              )}
            </div>
          </>
        )}
      </Loaded>
    </Panel>
  );
}
