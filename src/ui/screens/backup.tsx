import { Show, createSignal, createUniqueId, onCleanup } from 'solid-js'
import { send } from '../../background/client'
import { fromWire } from '../../background/protocol'
import { backupFileName, exportEncrypted } from '../../backup/encrypted'
import { MIN_PASSWORD_LENGTH } from '../../vault/password'
import { passwordError } from '../forms'
import { t } from '../i18n'
import { Alert, Busy, Field, Status } from '../parts'
import { useView } from '../view'
import type { Page } from './list'

function save(name: string, json: string) {
  const url = URL.createObjectURL(new Blob([json], { type: 'application/json' }))
  Object.assign(document.createElement('a'), { href: url, download: name }).click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export function Backup(props: { back: () => void; go: (p: Page) => void }) {
  const { kind } = useView()
  const [password, setPassword] = createSignal('')
  const [confirm, setConfirm] = createSignal('')
  const [error, setError] = createSignal<string | null>(null)
  const [status, setStatus] = createSignal<string | null>(null)
  const [busy, setBusy] = createSignal(false)
  const errorId = createUniqueId()
  onCleanup(() => (setPassword(''), setConfirm('')))

  const handOff = () => {
    setError(null)
    send({ t: 'open-task', task: 'backup' }).then(
      () => window.close(),
      () => setError(t('add.taskFailed')),
    )
  }

  const submit = async (e: SubmitEvent) => {
    e.preventDefault()
    if (busy()) return
    const [p, c] = [password(), confirm()]
    setPassword('')
    setConfirm('')
    setError(null)
    setStatus(null)
    const problem = passwordError(p, c)
    if (problem) return setError(problem === 'short' ? t('password.short', { n: MIN_PASSWORD_LENGTH }) : t('password.mismatch'))
    setBusy(true)
    try {
      const accounts = (await send({ t: 'accounts' })).map(fromWire)
      const name = backupFileName(new Date())
      save(name, await exportEncrypted(accounts, p))
      setStatus(t('backup.done', { file: name }))
    } catch {
      setError(t('backup.failed'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <section class="screen">
      <header class="bar">
        <button type="button" onClick={props.back}>
          {t('common.back')}
        </button>
        <h1>{t('backup.title')}</h1>
      </header>
      <h2>{t('backup.create')}</h2>
      <p>{t('backup.intro')}</p>
      <Show
        when={kind !== 'popup'}
        fallback={
          <>
            <p>{t('backup.popup')}</p>
            <Alert text={error()} />
            <button type="button" class="primary" onClick={handOff}>
              {t('backup.open')}
            </button>
          </>
        }
      >
        <form class="screen" onSubmit={submit} novalidate>
          <Field label={t('backup.password')} value={password()} onInput={setPassword} autocomplete="new-password" invalid={!!error()} describedBy={errorId} />
          <Field label={t('backup.confirm')} value={confirm()} onInput={setConfirm} autocomplete="new-password" invalid={!!error()} describedBy={errorId} />
          <p class="hint">{t('setup.rule', { n: MIN_PASSWORD_LENGTH })}</p>
          <Alert id={errorId} text={error()} />
          <Status text={status()} />
          <Busy busy={busy()} label={t('backup.submit')} busyLabel={t('backup.busy')} />
        </form>
      </Show>
      <p class="warn">{t('backup.notice')}</p>
      <h2>{t('backup.restore')}</h2>
      <p>{t('backup.restoreText')}</p>
      <button type="button" onClick={() => props.go({ name: 'add', option: 'import' })}>
        {t('backup.restoreButton')}
      </button>
    </section>
  )
}
