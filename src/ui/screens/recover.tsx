import { createSignal, createUniqueId, onCleanup } from 'solid-js'
import { send } from '../../background/client'
import type { Flow } from '../router'
import { MIN_PASSWORD_LENGTH } from '../../vault/password'
import { reason } from '../forms'
import { t } from '../i18n'
import { Alert, Busy, Field, NewPasswordForm } from '../parts'

// On success the vault unlocks and the router moves this view on to the new-password step.
export function Forgot(props: { back: () => void }) {
  const [code, setCode] = createSignal('')
  const [error, setError] = createSignal<string | null>(null)
  const [busy, setBusy] = createSignal(false)
  const errorId = createUniqueId()
  onCleanup(() => setCode(''))

  const submit = async (e: SubmitEvent) => {
    e.preventDefault()
    if (!code().trim() || busy()) return
    setError(null)
    setBusy(true)
    try {
      await send({ t: 'unlock-recovery', code: code() })
      setCode('')
    } catch (err) {
      setError(t(['BadSecretError', 'bad-request'].includes(reason(err)) ? 'forgot.wrong' : 'unlock.failed'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <form class="screen" onSubmit={submit} novalidate>
      <h1>{t('forgot.title')}</h1>
      <p>{t('forgot.hint')}</p>
      <Field label={t('forgot.code')} type="text" mono value={code()} onInput={setCode} autofocus invalid={!!error()} describedBy={errorId} />
      <Alert id={errorId} text={error()} />
      <div class="actions">
        <Busy busy={busy()} label={t('unlock.submit')} busyLabel={t('unlock.busy')} />
        <button type="button" onClick={props.back}>
          {t('common.back')}
        </button>
      </div>
    </form>
  )
}

export function NewPassword(props: { setFlow: (f: Flow) => void }) {
  const save = async (password: string) => {
    try {
      await send({ t: 'change-password', password })
      props.setFlow('forgot-recovery')
    } catch (e) {
      return reason(e) === 'WeakPasswordError' ? t('password.short', { n: MIN_PASSWORD_LENGTH }) : t('common.generic')
    }
  }
  return (
    <NewPasswordForm
      title={t('newPassword.title')}
      intro={t('newPassword.hint')}
      label={t('newPassword.password')}
      submit={t('newPassword.save')}
      busyLabel={t('newPassword.saving')}
      save={save}
    />
  )
}
