import { send } from '../../background/client'
import type { Flow } from '../router'
import { MIN_PASSWORD_LENGTH } from '../../vault/password'
import { reason } from '../forms'
import { t } from '../i18n'
import { NewPasswordForm, focusNow } from '../parts'

export function Setup(props: { setFlow: (f: Flow) => void }) {
  const save = async (password: string) => {
    // Holds this screen while the vault appears, so the change event cannot jump straight to the list.
    props.setFlow('setup-creating')
    try {
      await send({ t: 'setup', password })
      props.setFlow('setup-recovery')
    } catch (e) {
      props.setFlow(null)
      if (reason(e) === 'VaultExistsError') return
      return reason(e) === 'WeakPasswordError' ? t('password.short', { n: MIN_PASSWORD_LENGTH }) : t('common.generic')
    }
  }
  return (
    <NewPasswordForm
      title={t('setup.title')}
      intro={t('setup.intro')}
      label={t('setup.password')}
      submit={t('setup.create')}
      busyLabel={t('setup.creating')}
      save={save}
    />
  )
}

export function ChipStep(props: { done: () => void }) {
  // The request must run inside the click itself, or the browser refuses to show the prompt.
  const allow = () => {
    const origins = chrome.runtime.getManifest().optional_host_permissions ?? []
    chrome.permissions.request({ origins }).catch(() => false).finally(props.done)
  }
  return (
    <section class="screen">
      <h1>{t('chip.title')}</h1>
      <p>{t('chip.intro')}</p>
      <div class="actions">
        <button class="primary" type="button" ref={focusNow} onClick={allow}>
          {t('chip.allow')}
        </button>
        <button type="button" onClick={props.done}>
          {t('chip.later')}
        </button>
      </div>
    </section>
  )
}
