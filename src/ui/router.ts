import type { ViewState } from '../background/protocol'

export type ViewKind = 'popup' | 'window' | 'sidepanel' | 'task' | 'confirm' | 'capture'
export type Flow = 'setup-creating' | 'setup-recovery' | 'setup-chip' | 'forgot-code' | 'forgot-password' | 'forgot-recovery' | null
export type Screen = 'loading' | 'setup' | 'recovery' | 'chip' | 'unlock' | 'forgot' | 'new-password' | 'list'

const KINDS: ViewKind[] = ['window', 'sidepanel', 'task', 'confirm']

// The popup hides actions that would close it (save dialogs), so an unknown kind is treated as the popup.
export function viewKind(url: URL): ViewKind {
  if (url.pathname.endsWith('/capture.html')) return 'capture'
  const v = url.searchParams.get('view') as ViewKind | null
  return v && KINDS.includes(v) ? v : 'popup'
}

export const confirmParkId = (hash: string): string | null => /^#confirm-chip\/([\w-]+)$/.exec(hash)?.[1] ?? null

// A flow is a multi-step screen sequence this view started; the vault state alone cannot tell where it stands.
export function resolve(state: ViewState | null, flow: Flow): { screen: Screen; flow: Flow } {
  if (!state) return { screen: 'loading', flow }
  if (flow === 'setup-creating') return { screen: 'setup', flow }
  if (flow === 'setup-recovery' || flow === 'forgot-recovery') return { screen: 'recovery', flow }
  if (flow === 'setup-chip') return { screen: 'chip', flow }
  if (!state.hasVault) return { screen: 'setup', flow: null }
  if (flow === 'forgot-code' || flow === 'forgot-password') {
    if (!state.locked) return { screen: 'new-password', flow: 'forgot-password' }
    if (flow === 'forgot-code') return { screen: 'forgot', flow }
  }
  return { screen: state.locked ? 'unlock' : 'list', flow: null }
}
