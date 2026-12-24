import { setLang, useLang, type Lang } from '../i18n';
import { LOOKS, useAppearance, type Look } from './look';
import { Btn, Panel } from './ui';

const NAMES: Record<Look, readonly [string, string]> = {
  phosphor: ['Fósforo', 'Phosphor'],
  amber: ['Ámbar', 'Amber'],
  ansi: ['SysOp ANSI', 'SysOp ANSI'],
  micro: ['Micro 64', 'Micro 64'],
  teletext: ['Teletexto', 'Teletext'],
  paper: ['Papel continuo', 'Fan-fold paper'],
  synth: ['Synthwave', 'Synthwave'],
};

export function Appearance() {
  const { t, lang } = useLang();
  const [{ look, crt, smooth }, change] = useAppearance();
  const option = (on: boolean, label: string, detail: string, toggle: () => void) => (
    <button type="button" className="bbs-row" role="switch" aria-checked={on} onClick={toggle}>
      <span className="bbs-accent" aria-hidden="true">
        {on ? '[x]' : '[ ]'}
      </span>
      <span>
        <span className="bbs-hi">{label}</span>
        <span className="bbs-dim block">{detail}</span>
      </span>
    </button>
  );
  return (
    <>
      <Panel title={t('bbsTheme')}>
        <div className="bbs-tiles">
          {LOOKS.map((id) => (
            <button
              key={id}
              type="button"
              data-look={id}
              className="text-left"
              aria-pressed={look === id}
              style={{
                padding: 10,
                background: 'var(--bbs-surface)',
                border: '2px solid var(--bbs-line)',
                outline: look === id ? '3px solid var(--bbs-sel)' : undefined,
              }}
              onClick={() => change({ look: id })}
            >
              <span
                className="block px-1"
                style={{ background: 'var(--bbs-bar)', color: 'var(--bbs-barink)' }}
              >
                {NAMES[id][lang === 'es' ? 0 : 1]}
              </span>
              <span className="block pt-2" style={{ color: 'var(--bbs-ink)' }}>
                ABC 123
              </span>
              <span className="block" style={{ color: 'var(--bbs-accent)' }}>
                █▓▒░
              </span>
            </button>
          ))}
        </div>
      </Panel>
      <Panel title={t('bbsScreen')}>
        {option(crt, t('bbsCrt'), t('bbsCrtHelp'), () => change({ crt: !crt }))}
        {option(smooth, t('bbsSmooth'), t('bbsSmoothHelp'), () => change({ smooth: !smooth }))}
      </Panel>
      <Panel title={t('language')}>
        <div className="bbs-actions">
          {(['es', 'en'] as Lang[]).map((id) => (
            <Btn key={id} aria-pressed={lang === id} onClick={() => setLang(id)}>
              {id === 'es' ? 'Español' : 'English'}
            </Btn>
          ))}
        </div>
      </Panel>
    </>
  );
}
