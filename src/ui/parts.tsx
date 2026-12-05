import { Show, createSignal, createUniqueId, onCleanup } from 'solid-js'
import { passwordError } from './forms'
import { MIN_PASSWORD_LENGTH } from '../vault/password'
import { t } from './i18n'

export const focusNow = (el: HTMLElement) => queueMicrotask(() => el.focus())

export function Field(props: {
  label: string
  value: string
  onInput: (v: string) => void
  type?: 'password' | 'text'
  autocomplete?: string
  invalid?: boolean
  describedBy?: string
  autofocus?: boolean
  mono?: boolean
  list?: string
  placeholder?: string
  onKeyDown?: (e: KeyboardEvent) => void
  onBlur?: () => void
}) {
  const id = createUniqueId()
  return (
    <div class="field">
      <label for={id}>{props.label}</label>
      <input
        id={id}
        ref={(el) => props.autofocus && focusNow(el)}
        classList={{ mono: props.mono }}
        type={props.type ?? 'password'}
        value={props.value}
        onInput={(e) => props.onInput(e.currentTarget.value)}
        autocomplete={props.autocomplete ?? 'off'}
        spellcheck={false}
        autocapitalize="off"
        aria-invalid={props.invalid || undefined}
        aria-describedby={props.describedBy}
        list={props.list}
        placeholder={props.placeholder}
        onKeyDown={(e) => props.onKeyDown?.(e)}
        onBlur={() => props.onBlur?.()}
      />
    </div>
  )
}

export const Alert = (props: { id?: string; text: string | null }) => (
  <p id={props.id} class="alert" role="alert">
    {props.text ?? ''}
  </p>
)

export function Busy(props: { busy: boolean; label: string; busyLabel: string; disabled?: boolean }) {
  return (
    <button class="primary" type="submit" disabled={props.busy || props.disabled} aria-busy={props.busy || undefined}>
      {props.busy ? props.busyLabel : props.label}
    </button>
  )
}

export const LockIcon = () => (
  <svg class="icon" aria-hidden="true" viewBox="0 0 24 24" width="32" height="32" fill="none" stroke="currentColor" stroke-width="1.8">
    <rect x="5" y="10" width="14" height="10" rx="2" />
    <path d="M8 10V7a4 4 0 0 1 8 0v3" />
  </svg>
)

// Shared by setup and the forgot-password flow; save returns an error message or nothing on success.
export function NewPasswordForm(props: {
  title: string
  intro: string
  label: string
  submit: string
  busyLabel: string
  save: (password: string) => Promise<string | void>
}) {
  const [password, setPassword] = createSignal('')
  const [confirm, setConfirm] = createSignal('')
  const [error, setError] = createSignal<string | null>(null)
  const [busy, setBusy] = createSignal(false)
  const errorId = createUniqueId()
  const ruleId = createUniqueId()
  onCleanup(() => (setPassword(''), setConfirm('')))

  const submit = async (e: SubmitEvent) => {
    e.preventDefault()
    if (busy()) return
    const p = password()
    const problem = passwordError(p, confirm())
    setPassword('')
    setConfirm('')
    setError(null)
    if (problem) return void setError(problem === 'short' ? t('password.short', { n: MIN_PASSWORD_LENGTH }) : t('password.mismatch'))
    setBusy(true)
    try {
      setError((await props.save(p)) ?? null)
    } finally {
      setBusy(false)
    }
  }

  return (
    <form class="screen" onSubmit={submit} novalidate>
      <h1>{props.title}</h1>
      <p>{props.intro}</p>
      <Field label={props.label} value={password()} onInput={setPassword} autocomplete="new-password" autofocus invalid={!!error()} describedBy={`${ruleId} ${errorId}`} />
      <Field label={t('setup.confirm')} value={confirm()} onInput={setConfirm} autocomplete="new-password" invalid={!!error()} describedBy={errorId} />
      <p id={ruleId} class="hint">
        {t('setup.rule', { n: MIN_PASSWORD_LENGTH })}
      </p>
      <Alert id={errorId} text={error()} />
      <Busy busy={busy()} label={props.submit} busyLabel={props.busyLabel} />
    </form>
  )
}

export const Status = (props: { text: string | null }) => (
  <p class="status" role="status">
    <Show when={props.text}>{props.text}</Show>
  </p>
)
