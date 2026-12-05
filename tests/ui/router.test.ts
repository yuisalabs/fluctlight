import { describe, expect, it } from 'vitest'
import type { ViewState } from '../../src/background/protocol'
import { confirmParkId, resolve, viewKind } from '../../src/ui/router'

const state = (s: Partial<ViewState>): ViewState => ({ hasVault: true, locked: false, hasRecoveryCode: false, lockTiming: { minutes: 15 }, ...s })

describe('resolve', () => {
  it('router opens setup when no vault, unlock when locked, list when unlocked', () => {
    expect(resolve(null, null).screen).toBe('loading')
    expect(resolve(state({ hasVault: false, locked: true }), null).screen).toBe('setup')
    expect(resolve(state({ locked: true }), null).screen).toBe('unlock')
    expect(resolve(state({}), null).screen).toBe('list')
  })

  it('keeps the setup screen while this view creates the vault, then walks recovery and chip steps', () => {
    expect(resolve(state({}), 'setup-creating').screen).toBe('setup')
    expect(resolve(state({}), 'setup-recovery').screen).toBe('recovery')
    expect(resolve(state({}), 'setup-chip').screen).toBe('chip')
  })

  it('a vault created by another view sends the setup screen to the list', () => {
    expect(resolve(state({}), null).screen).toBe('list')
  })

  it('the recovery step stays open when the vault locks, so it can explain the failed save', () => {
    expect(resolve(state({ locked: true }), 'setup-recovery').screen).toBe('recovery')
    expect(resolve(state({ locked: true }), 'forgot-recovery').screen).toBe('recovery')
  })

  it('forgot password: code while locked, new password once unlocked, unlock screen if it locks again', () => {
    expect(resolve(state({ locked: true }), 'forgot-code')).toEqual({ screen: 'forgot', flow: 'forgot-code' })
    expect(resolve(state({}), 'forgot-code')).toEqual({ screen: 'new-password', flow: 'forgot-password' })
    expect(resolve(state({}), 'forgot-password').screen).toBe('new-password')
    expect(resolve(state({ locked: true }), 'forgot-password')).toEqual({ screen: 'unlock', flow: null })
  })

  it('a locked chip step goes on to the unlock screen afterwards, never back to setup', () => {
    expect(resolve(state({ locked: true }), 'setup-chip').screen).toBe('chip')
    expect(resolve(state({ locked: true }), null).screen).toBe('unlock')
  })
})

describe('viewKind', () => {
  const at = (path: string) => new URL(`chrome-extension://id/${path}`)
  it('reads the view parameter; no parameter is the toolbar popup', () => {
    expect(viewKind(at('src/pages/popup.html'))).toBe('popup')
    expect(viewKind(at('src/pages/popup.html?view=window'))).toBe('window')
    expect(viewKind(at('src/pages/popup.html?view=sidepanel'))).toBe('sidepanel')
    expect(viewKind(at('src/pages/popup.html?view=task'))).toBe('task')
    expect(viewKind(at('src/pages/popup.html?view=confirm#confirm-chip/abc'))).toBe('confirm')
    expect(viewKind(at('src/pages/capture.html#123'))).toBe('capture')
  })

  it('an unknown view parameter falls back to the popup, the most restricted kind', () => {
    expect(viewKind(at('src/pages/popup.html?view=evil'))).toBe('popup')
  })

  it('reads the park id of a chip confirmation', () => {
    expect(confirmParkId('#confirm-chip/abc123')).toBe('abc123')
    expect(confirmParkId('#other')).toBeNull()
    expect(confirmParkId('')).toBeNull()
  })
})
