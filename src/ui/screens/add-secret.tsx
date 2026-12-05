import { For, Show, createSignal, createUniqueId, onCleanup } from 'solid-js'
import type { OtpHash } from '../../otp/account'
import { reasonText, typedBatch, type Advanced, type Batch } from '../add-logic'
import { t } from '../i18n'
import { Alert, Field, focusNow } from '../parts'

function Select<T extends string>(props: { label: string; value: T; options: [T, string][]; onChange: (v: T) => void }) {
  const id = createUniqueId()
  return (
    <div class="field">
      <label for={id}>{props.label}</label>
      <select id={id} value={props.value} onChange={(e) => props.onChange(e.currentTarget.value as T)}>
        <For each={props.options}>{([v, text]) => <option value={v}>{text}</option>}</For>
      </select>
    </div>
  )
}

export function SecretForm(props: { next: (b: Batch) => void }) {
  const [text, setText] = createSignal('')
  const [adv, setAdv] = createSignal<Advanced>({ kind: 'totp', hash: 'SHA-1', digits: '6', period: '30', counter: '0' })
  const [error, setError] = createSignal<string | null>(null)
  const id = createUniqueId()
  const hintId = createUniqueId()
  const errorId = createUniqueId()
  const set = (patch: Partial<Advanced>) => setAdv({ ...adv(), ...patch })
  onCleanup(() => setText(''))

  const submit = (e: SubmitEvent) => {
    e.preventDefault()
    const r = typedBatch(text(), adv())
    if (typeof r === 'string') return void setError(reasonText({ source: '', reason: r }))
    setError(null)
    setText('')
    props.next(r)
  }

  return (
    <form class="screen" onSubmit={submit} novalidate>
      <div class="field">
        <label for={id}>{t('secret.label')}</label>
        <textarea
          id={id}
          ref={focusNow}
          class="mono"
          rows={3}
          value={text()}
          onInput={(e) => setText(e.currentTarget.value)}
          autocomplete="off"
          spellcheck={false}
          autocapitalize="off"
          aria-invalid={!!error() || undefined}
          aria-describedby={`${hintId} ${errorId}`}
        />
      </div>
      <p id={hintId} class="hint">
        {t('secret.hint')}
      </p>
      <Alert id={errorId} text={error()} />
      <details>
        <summary>{t('secret.advanced')}</summary>
        <div class="screen">
          <p class="hint">{t('secret.advancedNote')}</p>
          <Select label={t('secret.type')} value={adv().kind} options={[['totp', t('secret.totp')], ['hotp', t('secret.hotp')]]} onChange={(kind) => set({ kind })} />
          <Select<OtpHash> label={t('secret.algorithm')} value={adv().hash} options={[['SHA-1', 'SHA-1'], ['SHA-256', 'SHA-256'], ['SHA-512', 'SHA-512']]} onChange={(hash) => set({ hash })} />
          <Select label={t('secret.digits')} value={adv().digits} options={[['6', '6'], ['7', '7'], ['8', '8']]} onChange={(digits) => set({ digits })} />
          <Show
            when={adv().kind === 'hotp'}
            fallback={<Field type="text" label={t('secret.period')} value={adv().period} onInput={(period) => set({ period })} />}
          >
            <Field type="text" label={t('secret.counter')} value={adv().counter} onInput={(counter) => set({ counter })} />
          </Show>
        </div>
      </details>
      <button class="primary" type="submit" disabled={!text().trim()}>
        {t('secret.next')}
      </button>
    </form>
  )
}
