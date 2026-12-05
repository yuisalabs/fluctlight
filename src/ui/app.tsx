import { Match, Switch, createContext, createEffect, createMemo, createSignal, onCleanup, useContext } from 'solid-js'
import { createStore } from 'solid-js/store'
import { connectView, send } from '../background/client'
import type { ViewEvent, ViewState } from '../background/protocol'
import { t } from './i18n'
import { Alert } from './parts'
import { resolve, type Flow, type ViewKind } from './router'
import { Forgot, NewPassword } from './screens/recover'
import { RecoveryStep } from './screens/recovery-step'
import { ChipStep, Setup } from './screens/setup'
import { Unlock } from './screens/unlock'

type Changes = Record<ViewEvent['what'], number>
const ViewContext = createContext<{ kind: ViewKind; changes: Changes }>()

// Later screens re-fetch their data by tracking the counter for what they show.
export const useView = () => useContext(ViewContext)!

export function App(props: { kind: ViewKind }) {
  const [state, setState] = createSignal<ViewState | null>(null)
  const [failed, setFailed] = createSignal(false)
  const [flow, setFlow] = createSignal<Flow>(null)
  const [changes, setChanges] = createStore<Changes>({ vault: 0, settings: 0, history: 0, clock: 0 })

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

  return (
    <ViewContext.Provider value={{ kind: props.kind, changes }}>
      <main>
        <Switch>
          <Match when={failed()}>
            <section class="screen">
              <Alert text={t('app.loadError')} />
              <button type="button" onClick={refresh}>
                {t('app.retry')}
              </button>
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
          <Match when={screen() === 'list'}>
            <section class="screen">
              <p>{t('list.unlocked')}</p>
              <button type="button" onClick={() => send({ t: 'lock' }).catch(() => {})}>
                {t('list.lock')}
              </button>
            </section>
          </Match>
        </Switch>
      </main>
    </ViewContext.Provider>
  )
}
