import { render } from 'solid-js/web'
import { App } from './app'
import { viewKind } from './router'
import './theme.css'

const kind = viewKind(new URL(location.href))
document.documentElement.dataset.view = kind
render(() => <App kind={kind} />, document.getElementById('root')!)
