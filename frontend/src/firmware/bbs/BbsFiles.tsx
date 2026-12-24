import { useRef, useState } from 'react';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { toast } from '../../components/ui/sonner';
import { useLang } from '../i18n';
import { Empty, Load, Pager, useFirstLoad } from './common';
import { ansiArtLines } from './core/ansi-art';
import type { BbsMediaDownload, BbsMediaSummary } from './core/client';
import { mediaPreviewSource } from './core/media-preview';
import { MEDIA_CHUNK_BYTES, MEDIA_MAX_BYTES, type MediaKindName } from './core/protocol';
import type { SectionProps } from './types';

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
      <pre className="overflow-x-auto bg-black p-2 text-xs leading-tight">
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
  if (!source) return <p className="text-xs text-muted-foreground">{t('bbsNoPreview')}</p>;
  return file.info.kind === 'img' ? (
    <img
      src={source}
      alt={file.info.title}
      className="max-h-64 min-w-24"
      style={{ imageRendering: 'pixelated' }}
    />
  ) : (
    <audio controls src={source} />
  );
}

export function BbsFiles({ client, hello, run, busy }: SectionProps) {
  const { t } = useLang();
  const [list, setList] = useState<{
    page: number;
    totalPages: number;
    items: BbsMediaSummary[];
  } | null>(null);
  const [file, setFile] = useState<BbsMediaDownload | null>(null);
  const [title, setTitle] = useState('');
  const picker = useRef<HTMLInputElement>(null);

  const load = (page = 1) => run(async () => setList(await client.mediaListPage(page)));
  useFirstLoad(load);

  const upload = async (picked: File) => {
    if (picked.size < 1 || picked.size > MEDIA_MAX_BYTES) {
      toast.error(t('bbsFileSize'));
      return;
    }
    const bytes = new Uint8Array(await picked.arrayBuffer());
    const kind = kindOf(picked.name, bytes);
    if (!kind) {
      toast.error(t('bbsFileKind'));
      return;
    }
    if (!window.confirm(`${t('bbsConfirmUpload')} ${duration(bytes.length)}`)) return;
    const name = title.trim() || picked.name.replace(/\.[^.]+$/, '');
    if (await run(() => client.mediaUpload(kind, name, bytes), { write: true })) {
      toast.success(t('bbsSent'));
      setTitle('');
      void load();
    }
  };

  return (
    <div className="space-y-2">
      <Load busy={busy} onClick={() => load(list?.page ?? 1)} />
      <Empty show={list?.items.length === 0} />
      {list?.items.map((item) => (
        <button
          key={item.id}
          type="button"
          className="block w-full rounded border border-border px-2 py-1 text-left text-sm hover:bg-accent"
          disabled={busy}
          onClick={() => run(async () => setFile(await client.mediaDownload(item.id)))}
        >
          {item.title}{' '}
          <span className="text-xs text-muted-foreground">
            {item.kind} · {item.sizeBytes} B · {duration(item.sizeBytes)}
          </span>
        </button>
      ))}
      {list && <Pager page={list.page} totalPages={list.totalPages} busy={busy} onPage={load} />}
      {file && (
        <div className="space-y-2 rounded border border-border p-2 text-sm">
          <p>
            <span className="font-semibold">{file.info.title}</span> · {file.info.author}
          </p>
          <Preview file={file} />
          <div className="flex gap-2">
            <Button type="button" size="sm" variant="outline" onClick={() => save(file)}>
              {t('bbsDownload')}
            </Button>
            {file.info.author === hello.handle && (
              <Button
                type="button"
                size="sm"
                variant="destructive"
                disabled={busy}
                onClick={async () => {
                  if (!window.confirm(t('bbsConfirmDeleteFile'))) return;
                  if (!(await run(() => client.mediaDelete(file.info.id), { write: true }))) return;
                  setFile(null);
                  void load(list?.page ?? 1);
                }}
              >
                {t('remove')}
              </Button>
            )}
          </div>
        </div>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <Input
          className="h-8 w-48"
          aria-label={t('bbsFileTitle')}
          placeholder={t('bbsFileTitle')}
          value={title}
          onChange={(e) => setTitle(e.target.value)}
        />
        <Button type="button" size="sm" disabled={busy} onClick={() => picker.current?.click()}>
          {t('bbsUpload')}
        </Button>
        <input
          ref={picker}
          type="file"
          className="hidden"
          aria-label={t('bbsUpload')}
          accept=".ans,.asc,.txt,.nfo,.bmp,.wav"
          onChange={(e) => {
            const picked = e.target.files?.[0];
            e.target.value = '';
            if (picked) void upload(picked);
          }}
        />
        <span className="text-xs text-muted-foreground">{t('bbsFileHelp')}</span>
      </div>
    </div>
  );
}
