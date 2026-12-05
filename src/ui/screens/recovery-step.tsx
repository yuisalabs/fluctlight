import { Show, createSignal, createUniqueId, onCleanup } from 'solid-js'
import { send } from '../../background/client'
import { sha256Hex } from '../../crypto/aead'
import { newRecoveryCode } from '../../crypto/recovery-code'
import type { ViewKind } from '../router'
import { lastFourMatches, reason } from '../forms'
import { t } from '../i18n'
import { Alert, Busy, Field, Status, focusNow } from '../parts'

const localDate = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`

// Used at setup, after a forgotten password, and from Settings (which passes cancel).
export function RecoveryStep(props: { kind: ViewKind; done: () => void; unlock: () => void; cancel?: () => void }) {
  const [code, setCode] = createSignal(newRecoveryCode())
  const [last4, setLast4] = createSignal('')
  const [busy, setBusy] = createSignal(false)
  const [locked, setLocked] = createSignal(false)
  const [error, setError] = createSignal<string | null>(null)
  const [status, setStatus] = createSignal<string | null>(null)
  const errorId = createUniqueId()
  onCleanup(() => (setCode(''), setLast4('')))

  const copy = async () => {
    setError(null)
    try {
      await navigator.clipboard.writeText(code())
    } catch {
      return void setError(t('recovery.copyFailed'))
    }
    setStatus(t('recovery.copied'))
    send({ t: 'schedule-clear', hash: await sha256Hex(new TextEncoder().encode(code())) }).catch(() => {})
  }

  const download = () => {
    const now = new Date()
    const text = [t('recovery.fileTitle'), '', code(), '', t('recovery.fileCreated', { date: now.toLocaleString() }), t('recovery.fileHelp'), ''].join('\n')
    const url = URL.createObjectURL(new Blob([text], { type: 'text/plain' }))
    const a = Object.assign(document.createElement('a'), { href: url, download: `xthenticator-recovery-code-${localDate(now)}.txt` })
    a.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }

  const submit = async (e: SubmitEvent) => {
    e.preventDefault()
    if (busy() || !lastFourMatches(code(), last4())) return
    setError(null)
    setBusy(true)
    try {
      await send({ t: 'commit-recovery', code: code() })
      props.done()
    } catch (err) {
      if (reason(err) !== 'LockedError') return void setError(t('recovery.failed'))
      setCode('')
      setLast4('')
      setLocked(true)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Show
      when={!locked()}
      fallback={
        <section class="screen">
          <h1>{t('recovery.title')}</h1>
          <Alert text={t('recovery.locked')} />
          <button class="primary" type="button" ref={focusNow} onClick={props.unlock}>
            {t('recovery.unlock')}
          </button>
        </section>
      }
    >
      <form class="screen" onSubmit={submit} novalidate>
        <h1>{t('recovery.title')}</h1>
        <p>{t('recovery.intro')}</p>
        <p class="label">{t('recovery.codeLabel')}</p>
        <p class="code mono" translate="no">
          {code()}
        </p>
        <div class="actions">
          <button type="button" ref={focusNow} onClick={copy}>
            {t('recovery.copy')}
          </button>
          <Show when={props.kind !== 'popup'}>
            <button type="button" onClick={download}>
              {t('recovery.download')}
            </button>
          </Show>
        </div>
        <Status text={status()} />
        <Field label={t('recovery.last4')} type="text" mono value={last4()} onInput={setLast4} describedBy={errorId} />
        <Alert id={errorId} text={error()} />
        <div class="actions">
          <Busy busy={busy()} disabled={!lastFourMatches(code(), last4())} label={t('recovery.confirm')} busyLabel={t('recovery.saving')} />
          <Show when={props.cancel}>
            <button type="button" disabled={busy()} onClick={() => props.cancel?.()}>
              {t('common.cancel')}
            </button>
          </Show>
        </div>
      </form>
    </Show>
  )
}
