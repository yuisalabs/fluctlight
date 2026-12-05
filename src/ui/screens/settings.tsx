import { For, Show, createEffect, createSignal, createUniqueId, onCleanup, type JSX } from 'solid-js'
import { send } from '../../background/client'
import { hasPanel } from '../../background/platform'
import { CLEAR_DELAYS, OPEN_MODES, type Settings as Prefs } from '../../settings'
import type { LockTiming } from '../../vault/autolock'
import { MIN_PASSWORD_LENGTH } from '../../vault/password'
import { fetched } from '../data'
import { passwordError } from '../forms'
import { t } from '../i18n'
import { Alert, Busy, Field, Status } from '../parts'
import { CUSTOM_DEFAULT, LOCK_PRESETS, lockChoice, parseMinutes } from '../settings-logic'
import { useView } from '../view'
import type { Page } from './list'
import { RecoveryStep } from './recovery-step'

const siteOrigins = () => chrome.runtime.getManifest().optional_host_permissions ?? []

function Toggle(props: { label: string; text?: string; checked: boolean; onChange: (on: boolean, el: HTMLInputElement) => void }) {
  const textId = createUniqueId()
  return (
    <div class="setting">
      <label class="check">
        <input
          type="checkbox"
          checked={props.checked}
          aria-describedby={props.text ? textId : undefined}
          onChange={(e) => props.onChange(e.currentTarget.checked, e.currentTarget)}
        />
        {props.label}
      </label>
      <Show when={props.text}>
        <p id={textId} class="hint">
          {props.text}
        </p>
      </Show>
    </div>
  )
}

function Radios(props: {
  legend: string
  name: string
  value: string
  options: { value: string; label: string }[]
  onPick: (v: string) => void
  children?: JSX.Element
}) {
  return (
    <fieldset class="choices">
      <legend>{props.legend}</legend>
      <For each={props.options}>
        {(o) => (
          <label class="check">
            <input type="radio" name={props.name} value={o.value} checked={props.value === o.value} onChange={() => props.onPick(o.value)} />
            {o.label}
          </label>
        )}
      </For>
      {props.children}
    </fieldset>
  )
}

function AutoLock(props: { timing: LockTiming; fail: () => void }) {
  const choice = () => lockChoice(props.timing)
  const saved = () => (typeof props.timing === 'object' ? props.timing.minutes : CUSTOM_DEFAULT)
  const [text, setText] = createSignal(String(saved()))
  const [error, setError] = createSignal<string | null>(null)
  const errorId = createUniqueId()
  createEffect(() => setText(String(saved())))

  const save = (timing: LockTiming) => {
    setError(null)
    send({ t: 'set-lock-timing', timing }).catch(props.fail)
  }
  const pick = (v: string) => save(v === 'on-close' || v === 'never' ? v : { minutes: v === 'custom' ? CUSTOM_DEFAULT : Number(v) })
  const commit = () => {
    const n = parseMinutes(text())
    if (n === null) {
      setText(String(saved()))
      return setError(t('settings.minutesInvalid'))
    }
    if (n !== saved()) save({ minutes: n })
    else setError(null)
  }
  const options = [
    { value: 'on-close', label: t('settings.lock.on-close') },
    ...LOCK_PRESETS.map((m) => ({ value: String(m), label: t(`settings.lock.${m}`) })),
    { value: 'never', label: t('settings.lock.never') },
    { value: 'custom', label: t('settings.lock.custom') },
  ]
  return (
    <Radios legend={t('settings.autoLock')} name="autolock" value={choice()} options={options} onPick={pick}>
      <Show when={choice() === 'never'}>
        <p class="hint">{t('settings.lockNeverNote')}</p>
      </Show>
      <Show when={choice() === 'custom'}>
        <Field
          label={t('settings.minutes')}
          type="text"
          value={text()}
          onInput={setText}
          invalid={!!error()}
          describedBy={errorId}
          onKeyDown={(e) => e.key === 'Enter' && (e.preventDefault(), commit())}
          onBlur={commit}
        />
        <Alert id={errorId} text={error()} />
      </Show>
    </Radios>
  )
}

function ChangePassword() {
  const [password, setPassword] = createSignal('')
  const [confirm, setConfirm] = createSignal('')
  const [error, setError] = createSignal<string | null>(null)
  const [status, setStatus] = createSignal<string | null>(null)
  const [busy, setBusy] = createSignal(false)
  const errorId = createUniqueId()
  onCleanup(() => (setPassword(''), setConfirm('')))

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
      await send({ t: 'change-password', password: p })
      setStatus(t('settings.changeSaved'))
    } catch {
      setError(t('settings.changeFailed'))
    } finally {
      setBusy(false)
    }
  }
  return (
    <form class="screen" onSubmit={submit} novalidate>
      <h3>{t('settings.changePassword')}</h3>
      <Field label={t('settings.newPassword')} value={password()} onInput={setPassword} autocomplete="new-password" invalid={!!error()} describedBy={errorId} />
      <Field label={t('setup.confirm')} value={confirm()} onInput={setConfirm} autocomplete="new-password" invalid={!!error()} describedBy={errorId} />
      <p class="hint">{t('setup.rule', { n: MIN_PASSWORD_LENGTH })}</p>
      <Alert id={errorId} text={error()} />
      <Status text={status()} />
      <Busy busy={busy()} label={t('settings.changePassword')} busyLabel={t('newPassword.saving')} />
    </form>
  )
}

function Recovery(props: { has: boolean }) {
  const { kind } = useView()
  const [mode, setMode] = createSignal<'idle' | 'warn' | 'step'>('idle')
  const [saved, setSaved] = createSignal(false)
  const start = () => {
    setSaved(false)
    setMode(props.has ? 'warn' : 'step')
  }
  return (
    <Show
      when={mode() !== 'step'}
      fallback={<RecoveryStep kind={kind} done={() => (setSaved(true), setMode('idle'))} unlock={() => setMode('idle')} cancel={() => setMode('idle')} />}
    >
      <div class="screen">
        <h3>{t('settings.recovery')}</h3>
        <p>{props.has ? t('settings.recoverySet') : t('settings.recoveryNone')}</p>
        <Status text={saved() ? t('settings.recoverySaved') : null} />
        <Show
          when={mode() === 'warn'}
          fallback={
            <button type="button" onClick={start}>
              {props.has ? t('settings.recoveryReplace') : t('settings.recoveryCreate')}
            </button>
          }
        >
          <div class="warn" role="alertdialog">
            <p>{t('settings.recoveryWarning')}</p>
            <div class="actions">
              <button type="button" onClick={() => setMode('idle')}>
                {t('common.cancel')}
              </button>
              <button type="button" class="primary" onClick={() => setMode('step')}>
                {t('settings.recoveryContinue')}
              </button>
            </div>
          </div>
        </Show>
      </div>
    </Show>
  )
}

export function Settings(props: { back: () => void; go: (p: Page) => void; timing: LockTiming; hasRecoveryCode: boolean }) {
  const view = useView()
  const prefs = fetched(
    () => view.changes.settings,
    () => send({ t: 'settings' }),
  )
  const [error, setError] = createSignal<string | null>(null)
  const fail = () => setError(t('settings.saveFailed'))
  const [access, setAccess] = createSignal(false)

  const checkAccess = () => chrome.permissions.contains({ origins: siteOrigins() }).then(setAccess, () => setAccess(false))
  createEffect(() => (view.changes.settings, void checkAccess()))
  chrome.permissions.onAdded.addListener(checkAccess)
  chrome.permissions.onRemoved.addListener(checkAccess)
  onCleanup(() => {
    chrome.permissions.onAdded.removeListener(checkAccess)
    chrome.permissions.onRemoved.removeListener(checkAccess)
  })

  // The stored value never changed when a save fails, so the box goes back to it.
  const save = (patch: Partial<Prefs>, el?: HTMLInputElement) => {
    setError(null)
    send({ t: 'set-settings', patch }).catch(() => (el && (el.checked = !el.checked), fail()))
  }
  const toggle = (key: 'chip' | 'lookalikeWarning' | 'clockCorrection') => (on: boolean, el: HTMLInputElement) => save({ [key]: on }, el)
  // The permission prompt needs the click's own user gesture, so the request is the first call.
  const clipboard = (on: boolean, el: HTMLInputElement) => {
    if (!on) return save({ clipboardClear: false }, el)
    // The prompt can close the toolbar popup, so it is answered in the task window (spec 14.5).
    if (view.kind === 'popup') {
      el.checked = false
      return void send({ t: 'open-task', task: 'clipboard' }).then(
        () => window.close(),
        () => setError(t('add.taskFailed')),
      )
    }
    const denied = () => ((el.checked = false), setError(t('settings.clipboardDenied')))
    chrome.permissions.request({ permissions: ['clipboardRead'] }).then((granted) => (granted ? save({ clipboardClear: true }, el) : denied()), denied)
  }
  const allow = () => void chrome.permissions.request({ origins: siteOrigins() }).then(checkAccess, () => {})
  const delay = (n: number) => (n < 60 ? t('settings.seconds', { n }) : n === 60 ? t('settings.minute') : t('settings.minutesN', { n: n / 60 }))

  return (
    <section class="screen">
      <header class="bar">
        <button type="button" onClick={props.back}>
          {t('common.back')}
        </button>
        <h1>{t('settings.title')}</h1>
      </header>
      <Alert text={error()} />
      <Show when={prefs.failed() && !prefs.value()}>
        <Alert text={t('settings.loadError')} />
      </Show>
      <button type="button" onClick={() => props.go({ name: 'trash' })}>
        {t('settings.trash')}
      </button>
      <button type="button" onClick={() => props.go({ name: 'backup' })}>
        {t('settings.backup')}
      </button>
      <Show when={prefs.value()}>
        {(s) => (
          <>
            <h2>{t('settings.security')}</h2>
            <button type="button" onClick={() => send({ t: 'lock' }).catch(() => {})}>
              {t('settings.lock')}
            </button>
            <AutoLock timing={props.timing} fail={fail} />
            <ChangePassword />
            <Recovery has={props.hasRecoveryCode} />

            <h2>{t('settings.chipSection')}</h2>
            <Toggle label={t('settings.chip')} checked={s().chip} onChange={toggle('chip')} />
            <p class="hint">{t('settings.chipAccess', { state: access() ? t('settings.chipAllowed') : t('settings.chipNotAllowed') })}</p>
            <Show when={s().chip && !access()}>
              <p class="hint">{t('settings.chipNeedsAccess')}</p>
            </Show>
            <Show when={!access()}>
              <button type="button" onClick={allow}>
                {t('settings.chipAllow')}
              </button>
            </Show>
            <Toggle label={t('settings.lookalike')} text={t('settings.lookalikeText')} checked={s().lookalikeWarning} onChange={toggle('lookalikeWarning')} />

            <h2>{t('settings.privacy')}</h2>
            <Toggle label={t('settings.clipboard')} text={t('settings.clipboardText')} checked={s().clipboardClear} onChange={clipboard} />
            <Show when={s().clipboardClear}>
              <Radios
                legend={t('settings.clearAfter')}
                name="clear-after"
                value={String(s().clipboardClearSeconds)}
                options={CLEAR_DELAYS.map((n) => ({ value: String(n), label: delay(n) }))}
                onPick={(v) => save({ clipboardClearSeconds: Number(v) as Prefs['clipboardClearSeconds'] })}
              />
            </Show>
            <Toggle label={t('settings.clock')} text={t('settings.clockText')} checked={s().clockCorrection} onChange={toggle('clockCorrection')} />

            <h2>{t('settings.display')}</h2>
            <Radios
              legend={t('settings.openMode')}
              name="open-mode"
              value={s().openMode}
              options={OPEN_MODES.filter((m) => m !== 'sidepanel' || hasPanel() || s().openMode === m).map((m) => ({
                value: m,
                label: t(`settings.mode.${m}`),
              }))}
              onPick={(v) => save({ openMode: v as Prefs['openMode'] })}
            />
          </>
        )}
      </Show>
    </section>
  )
}
