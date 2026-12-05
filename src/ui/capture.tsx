import { render } from 'solid-js/web'
import { createStore } from 'solid-js/store'
import { connectView } from '../background/client'
import { CapturePage } from './screens/capture'
import { ViewContext, type Changes } from './view'
import './theme.css'

// The capture page is an open view too: it holds a port and reports activity like the popup does.
const [changes, setChanges] = createStore<Changes>({ vault: 0, settings: 0, history: 0, clock: 0, tab: 0 })
const view = connectView((e) => e.t === 'changed' && setChanges(e.what, (n) => n + 1))
document.addEventListener('pointerdown', view.activity, true)
document.addEventListener('keydown', view.activity, true)
document.documentElement.dataset.view = 'capture'
render(
  () => (
    <ViewContext.Provider value={{ kind: 'capture', changes }}>
      <CapturePage id={location.hash.slice(1)} />
    </ViewContext.Provider>
  ),
  document.getElementById('root')!,
)
