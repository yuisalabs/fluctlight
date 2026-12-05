import { Match, Show, Switch, createEffect, createMemo, createSignal, onCleanup } from 'solid-js'
import { createStore } from 'solid-js/store'
import { connectView, send } from '../background/client'
import type { ViewState } from '../background/protocol'
import { t } from './i18n'
import { Alert } from './parts'
import { confirmParkId, resolve, type Flow, type ViewKind } from './router'
import { Add, type AddOption } from './screens/add'
import { Backup } from './screens/backup'
import { ConfirmChip } from './screens/confirm'
import { Edit } from './screens/edit'
import { List, type Page } from './screens/list'
import { Forgot, NewPassword } from './screens/recover'
import { RecoveryStep } from './screens/recovery-step'
import { Settings } from './screens/settings'
import { ChipStep, Setup } from './screens/setup'
import { Trash } from './screens/trash'
import { Unlock } from './screens/unlock'
import { ViewContext, type Changes } from './view'

const TASK_OPTIONS: AddOption[] = ['image', 'camera', 'import']

// The task window opens straight on the option the popup handed over.
function firstPage(kind: ViewKind): Page {
  const task = new URL(location.href).searchParams.get('task')
  if (kind === 'task' && task === 'backup') return { name: 'backup' }
  if (kind === 'task' && task === 'clipboard') return { name: 'settings' }
  return kind === 'task' && task && TASK_OPTIONS.includes(task as AddOption) ? { name: 'add', option: task as AddOption } : { name: 'list' }
}

export function App(props: { kind: ViewKind }) {
  const [state, setState] = createSignal<ViewState | null>(null)
  const [failed, setFailed] = createSignal(false)
  const [flow, setFlow] = createSignal<Flow>(null)
  const [page, setPage] = createSignal<Page>(firstPage(props.kind))
  const [changes, setChanges] = createStore<Changes>({ vault: 0, settings: 0, history: 0, clock: 0, tab: 0 })

  // Replies can arrive out of order when changes come in quick succession; only the newest request counts.
  let seq = 0
  const refresh = () => {
    const mine = ++seq
    send({ t: 'state' }).then(
      (s) => mine === seq && (setState(s), setFailed(false)),
      () => mine === seq && setFailed(true),
    )
  }

  const view = connectView((e) => {
    if (e.t !== 'changed') return
    setChanges(e.what, (n) => n + 1)
    if (e.what === 'vault') refresh()
  })
  refresh()
  document.addEventListener('pointerdown', view.activity, true)
  document.addEventListener('keydown', view.activity, true)
  onCleanup(() => {
    document.removeEventListener('pointerdown', view.activity, true)
    document.removeEventListener('keydown', view.activity, true)
  })

  const route = createMemo(() => resolve(state(), flow()))
  createEffect(() => route().flow !== flow() && setFlow(route().flow))
  const screen = () => route().screen
  const unlocked = () => screen() === 'list'
  const editId = () => {
    const p = page()
    return p.name === 'edit' ? p.id : null
  }
  const addOption = () => {
    const p = page()
    return p.name === 'add' ? p : null
  }
  const toList = () => setPage({ name: 'list' })
  const Retry = () => (
    <button type="button" onClick={refresh}>
      {t('app.retry')}
    </button>
  )

  return (
    <ViewContext.Provider value={{ kind: props.kind, changes }}>
      <main>
        <Show when={failed() && state()}>
          <div class="banner">
            <Alert text={t('app.refreshFailed')} />
            <Retry />
          </div>
        </Show>
        <Switch>
          {/* Once a state is known, a failed refresh keeps the current screen and only shows the banner above. */}
          <Match when={failed() && !state()}>
            <section class="screen">
              <Alert text={t('app.loadError')} />
              <Retry />
            </section>
          </Match>
          <Match when={screen() === 'setup'}>
            <Setup setFlow={setFlow} />
          </Match>
          <Match when={screen() === 'recovery'}>
            <RecoveryStep kind={props.kind} done={() => setFlow(flow() === 'setup-recovery' ? 'setup-chip' : null)} unlock={() => setFlow(null)} />
          </Match>
          <Match when={screen() === 'chip'}>
            <ChipStep done={() => setFlow(null)} />
          </Match>
          <Match when={screen() === 'unlock' && state()}>{(s) => <Unlock state={s()} forgot={() => setFlow('forgot-code')} />}</Match>
          <Match when={screen() === 'forgot'}>
            <Forgot back={() => setFlow(null)} />
          </Match>
          <Match when={screen() === 'new-password'}>
            <NewPassword setFlow={setFlow} />
          </Match>
          <Match when={unlocked() && props.kind === 'confirm'}>
            <ConfirmChip parkId={confirmParkId(location.hash)} />
          </Match>
          <Match when={unlocked() && editId()}>{(id) => <Edit id={id()} back={toList} />}</Match>
          <Match when={unlocked() && page().name === 'trash'}>
            <Trash back={() => setPage({ name: 'settings' })} />
          </Match>
          <Match when={unlocked() && page().name === 'settings'}>
            <Show when={state()}>
              {(st) => <Settings back={toList} go={setPage} timing={st().lockTiming} hasRecoveryCode={st().hasRecoveryCode} />}
            </Show>
          </Match>
          <Match when={unlocked() && page().name === 'backup'}>
            <Backup back={() => setPage({ name: 'settings' })} go={setPage} />
          </Match>
          <Match when={unlocked() && addOption()}>{(opt) => <Add back={toList} option={opt().option} />}</Match>
          <Match when={unlocked() && state()}>{(s) => <List hasRecoveryCode={s().hasRecoveryCode} go={setPage} />}</Match>
        </Switch>
      </main>
    </ViewContext.Provider>
  )
}
