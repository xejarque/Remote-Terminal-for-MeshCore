import { toast } from '../../components/ui/sonner';
import { useLang } from '../i18n';
import { BbsCommunity, type ProfileField } from './core/community';
import { useBbs, useWrite } from './session';
import { Btn, Compose, Panel } from './ui';
import { BIO_MAX } from './core/protocol';

// Sizes the firmware stores (BbsTypes.h)
const NICK_MAX = 16;

/** The caller's profile on this BBS. */
export function Profile() {
  const { t } = useLang();
  const { client, hello, setHello } = useBbs();
  const [writing, write] = useWrite();
  const community = new BbsCommunity(client);

  const save = async (field: ProfileField, value: string) => {
    const saved = await write(async () => {
      const kept = await community.updateProfile(field, value);
      if (field === 'nick') setHello({ handle: kept });
      if (field === 'lang') setHello({ lang: value });
    });
    if (saved) toast.success(t('applied'));
    return saved;
  };

  return (
    <>
      <Panel title={`@${hello.handle}`}>
        <Compose
          label={t('bbsNewHandle')}
          action={t('apply')}
          lines={1}
          maxBytes={NICK_MAX}
          onSend={(text) => save('nick', text)}
        />
        <Compose
          label={t('bbsBio')}
          action={t('apply')}
          lines={2}
          maxBytes={BIO_MAX}
          allowEmpty
          onSend={(text) => save('bio', text)}
        />
      </Panel>
      <Panel title={t('bbsReplyLanguage')}>
        <p className="bbs-text bbs-dim">{t('bbsReplyLanguageHelp')}</p>
        <div className="bbs-actions">
          {(['es', 'en'] as const).map((lang) => (
            <Btn
              key={lang}
              aria-pressed={hello.lang === lang}
              disabled={writing}
              onClick={() => void save('lang', lang)}
            >
              {lang === 'es' ? 'Español' : 'English'}
            </Btn>
          ))}
        </div>
      </Panel>
      <Panel title={t('bbsNotify')}>
        <p className="bbs-text bbs-dim">{t('bbsNotifyHelp')}</p>
        <div className="bbs-actions">
          <Btn disabled={writing} onClick={() => void save('notify', 'on')}>
            {t('bbsOn')}
          </Btn>
          <Btn disabled={writing} onClick={() => void save('notify', 'off')}>
            {t('bbsOff')}
          </Btn>
        </div>
      </Panel>
    </>
  );
}
