import { For, Match, Switch, createSignal, type JSX } from 'solid-js'
import { send } from '../../background/client'
import { draftToWire } from '../../background/protocol'
import type { Task } from '../../background/open-mode'
import type { AccountDraft } from '../../otp/account'
import type { Batch } from '../add-logic'
import { t, type Key } from '../i18n'
import { Alert, Status } from '../parts'
import { useView } from '../view'
import { ImageForm } from './add-image'
import { Back, Result, Review, type Outcome } from './add-review'
import { SecretForm } from './add-secret'
import { CameraScan } from './camera'
import { ImportForm } from './import'

export type AddOption = 'camera' | 'image' | 'secret' | 'import'

const icon = (d: string) => (
  <svg class="icon" aria-hidden="true" viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="1.8">
    <path d={d} />
  </svg>
)
const MENU: { id: AddOption | 'tab'; title: Key; hint: Key; icon: JSX.Element }[] = [
  { id: 'tab', title: 'add.tab', hint: 'add.tabHint', icon: icon('M4 8V4h4M16 4h4v4M20 16v4h-4M8 20H4v-4M9 9h6v6H9z') },
  { id: 'camera', title: 'add.camera', hint: 'add.cameraHint', icon: icon('M3 8h4l2-3h6l2 3h4v11H3zM12 16a3 3 0 1 0 0-6 3 3 0 0 0 0 6') },
  { id: 'image', title: 'add.image', hint: 'add.imageHint', icon: icon('M4 4h16v16H4zM4 16l5-5 4 4 3-3 4 4M15 9h.01') },
  { id: 'secret', title: 'add.secret', hint: 'add.secretHint', icon: icon('M14 10a4 4 0 1 0-4 4h1l1 1h2v2h2v2h3v-3l-5-5z') },
  { id: 'import', title: 'add.import', hint: 'add.importHint', icon: icon('M12 3v12M7 10l5 5 5-5M4 19h16') },
]

async function cameraGranted(): Promise<boolean> {
  try {
    return (await navigator.permissions.query({ name: 'camera' as PermissionName })).state === 'granted'
  } catch {
    return false
  }
}

export function Add(props: { back: () => void; option?: AddOption }) {
  const { kind } = useView()
  const popup = kind === 'popup'
  const [option, setOption] = createSignal<AddOption | null>(props.option ?? null)
  const [batch, setBatch] = createSignal<Batch | null>(null)
  const [outcome, setOutcome] = createSignal<Outcome | null>(null)
  const [error, setError] = createSignal<string | null>(null)
  const [busy, setBusy] = createSignal(false)

  const openTask = (task: Task) => {
    setError(null)
    send({ t: 'open-task', task }).then(
      () => popup && window.close(),
      () => setError(t('add.taskFailed')),
    )
  }

  const next = (b: Batch) => {
    if (b.drafts.length) setBatch(b)
    else if (b.failures.length) setOutcome({ added: 0, duplicates: 0, failures: b.failures, capped: b.capped })
  }

  // Spec 8.2: the capture page takes over; the popup closes itself so Firefox does not keep it on top.
  const scanTab = async () => {
    setBusy(true)
    setError(null)
    try {
      await send({ t: 'capture', token: await send({ t: 'issue-one-time-key' }) })
      if (popup) window.close()
    } catch {
      setError(t('add.captureFailed'))
    } finally {
      setBusy(false)
    }
  }

  const pick = async (id: AddOption | 'tab') => {
    if (id === 'tab') return scanTab()
    // The popup cannot reliably show the camera prompt, so a first camera use moves to the task window.
    if (id === 'camera' && popup && !(await cameraGranted())) return openTask('camera')
    setError(null)
    setOption(id)
  }

  const title = () => MENU.find((m) => m.id === option())?.title ?? 'add.title'
  const save = (drafts: AccountDraft[]) => send({ t: 'add', drafts: drafts.map(draftToWire) })

  return (
    <Switch>
      <Match when={outcome()}>{(o) => <Result outcome={o()} done={props.back} />}</Match>
      <Match when={batch()}>{(b) => <Review batch={b()} save={save} done={(o) => (setBatch(null), setOutcome(o))} back={() => setBatch(null)} />}</Match>
      <Match when={option()}>
        {(opt) => (
          <section class="screen">
            <header class="bar">
              <Back onClick={() => setOption(null)} />
              <h1>{t(title())}</h1>
            </header>
            <Alert text={error()} />
            <Switch>
              <Match when={opt() === 'secret'}>
                <SecretForm next={next} />
              </Match>
              <Match when={opt() === 'image'}>
                <ImageForm next={next} chooseInTask={popup ? () => openTask('image') : undefined} />
              </Match>
              <Match when={opt() === 'camera'}>
                <CameraScan next={next} />
              </Match>
              <Match when={opt() === 'import'}>
                <ImportForm done={setOutcome} chooseInTask={popup ? () => openTask('import') : undefined} />
              </Match>
            </Switch>
          </section>
        )}
      </Match>
      <Match when={true}>
        <section class="screen">
          <header class="bar">
            <Back onClick={props.back} />
            <h1>{t('add.title')}</h1>
          </header>
          <Alert text={error()} />
          <Status text={busy() ? t('add.scanning') : null} />
          <ul class="menu-list">
            <For each={MENU}>
              {(m) => (
                <li>
                  <button type="button" class="option" disabled={busy()} onClick={() => void pick(m.id)}>
                    {m.icon}
                    <span class="option-text">
                      <span class="option-title">{t(m.title)}</span>
                      <span class="option-hint">{t(m.hint)}</span>
                    </span>
                  </button>
                </li>
              )}
            </For>
          </ul>
        </section>
      </Match>
    </Switch>
  )
}
