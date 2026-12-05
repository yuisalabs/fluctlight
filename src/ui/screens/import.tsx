import { Show, createSignal, createUniqueId, onCleanup } from 'solid-js'
import { send } from '../../background/client'
import { draftToWire } from '../../background/protocol'
import { t } from '../i18n'
import { onlyCancelled, runImport } from '../import-run'
import { Alert, Busy, Field } from '../parts'
import type { Outcome } from './add-review'

const ACCEPT = '.json,.txt,.xml,.2fas,.mafile,application/json,text/plain,text/xml'

type Prompt = { file: string; wrong: boolean; answer: (password: string | null) => void }

// chooseInTask: in the toolbar popup a file dialog would close it, so choosing continues in the task window.
export function ImportForm(props: { done: (o: Outcome) => void; chooseInTask?: () => void }) {
  const [running, setRunning] = createSignal(false)
  const [prompt, setPrompt] = createSignal<Prompt | null>(null)
  const [password, setPassword] = createSignal('')
  const [checking, setChecking] = createSignal(false)
  const [error, setError] = createSignal<string | null>(null)
  const errorId = createUniqueId()
  let input!: HTMLInputElement
  let gone = false
  onCleanup(() => {
    gone = true
    setPassword('')
    prompt()?.answer(null)
  })

  const ask = (file: string, wrong: boolean) =>
    new Promise<string | null>((answer) => {
      setChecking(false)
      setPrompt({ file, wrong, answer })
    })

  const answer = (value: string | null) => {
    const p = prompt()
    if (!p) return
    setPassword('')
    if (value === null) setPrompt(null)
    else setChecking(true)
    p.answer(value)
  }

  const run = async (files: File[]) => {
    if (running() || !files.length) return
    setRunning(true)
    setError(null)
    try {
      const r = await runImport(
        files.map((f) => ({ name: f.name, size: f.size, bytes: async () => new Uint8Array(await f.arrayBuffer()) })),
        ask,
      )
      setPrompt(null)
      if (gone || onlyCancelled(files.length, r)) return
      const saved = r.drafts.length ? await send({ t: 'add', drafts: r.drafts.map(draftToWire) }) : { added: 0, duplicates: 0 }
      if (!gone) props.done({ ...saved, failures: r.failures, capped: false })
    } catch {
      setPrompt(null)
      setError(t('review.saveFailed'))
    } finally {
      setRunning(false)
      setChecking(false)
    }
  }

  return (
    <div class="screen">
      <p class="hint">{t('import.label')}</p>
      <input
        ref={input}
        class="sr-only"
        type="file"
        accept={ACCEPT}
        multiple
        tabindex={-1}
        aria-hidden="true"
        onChange={(e) => {
          const files = [...(e.currentTarget.files ?? [])]
          e.currentTarget.value = ''
          void run(files)
        }}
      />
      <button class="primary" type="button" disabled={running()} aria-busy={running() || undefined} onClick={() => (props.chooseInTask ? props.chooseInTask() : input.click())}>
        {running() ? t('import.reading') : t('import.choose')}
      </button>
      <Alert text={error()} />
      {/* Keyed: each prompt is a fresh form, so the field is focused again after a wrong password. */}
      <Show when={prompt()} keyed>
        {(p) => (
          <form
            class="screen"
            novalidate
            onSubmit={(e) => {
              e.preventDefault()
              if (password() && !checking()) answer(password())
            }}
          >
            <p>{t('import.encrypted', { file: p.file })}</p>
            <Field label={t('import.password')} value={password()} onInput={setPassword} autocomplete="off" autofocus invalid={p.wrong && !checking()} describedBy={errorId} />
            <Alert id={errorId} text={p.wrong && !checking() ? t('import.wrong') : null} />
            <div class="actions">
              <Busy busy={checking()} disabled={!password()} label={t('import.submit')} busyLabel={t('import.reading')} />
              <button type="button" disabled={checking()} onClick={() => answer(null)}>
                {t('common.cancel')}
              </button>
            </div>
          </form>
        )}
      </Show>
    </div>
  )
}
