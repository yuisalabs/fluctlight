import { Show, createSignal, createUniqueId, onCleanup } from 'solid-js'
import { send } from '../../background/client'
import type { ViewState } from '../../background/protocol'
import { lockRule, reason } from '../forms'
import { t } from '../i18n'
import { Alert, Busy, Field, LockIcon } from '../parts'

export function Unlock(props: { state: ViewState; forgot: () => void }) {
  const [password, setPassword] = createSignal('')
  const [error, setError] = createSignal<string | null>(null)
  const [busy, setBusy] = createSignal(false)
  const errorId = createUniqueId()
  onCleanup(() => setPassword(''))

  const submit = async (e: SubmitEvent) => {
    e.preventDefault()
    const p = password()
    if (!p || busy()) return
    setPassword('')
    setError(null)
    setBusy(true)
    try {
      await send({ t: 'unlock', password: p })
    } catch (err) {
      setError(t(reason(err) === 'BadSecretError' ? 'unlock.wrong' : 'unlock.failed'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <form class="screen" onSubmit={submit} novalidate>
      <LockIcon />
      <h1>{t('unlock.title')}</h1>
      <p>{t('unlock.hint')}</p>
      <Field label={t('unlock.password')} value={password()} onInput={setPassword} autocomplete="current-password" autofocus invalid={!!error()} describedBy={errorId} />
      <Alert id={errorId} text={error()} />
      <Busy busy={busy()} label={t('unlock.submit')} busyLabel={t('unlock.busy')} />
      <Show when={props.state.hasRecoveryCode}>
        <button type="button" class="link" onClick={props.forgot}>
          {t('unlock.forgot')}
        </button>
      </Show>
      <p class="footer">{lockRule(props.state.lockTiming)}</p>
    </form>
  )
}
