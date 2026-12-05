import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { render } from 'solid-js/web'
import { createStore, type SetStoreFunction } from 'solid-js/store'
import type { Request, ViewState, WireAccount } from '../../src/background/protocol'

const send = vi.fn()
let onEvent: (e: unknown) => void = () => {}
vi.mock('../../src/background/client', async (orig) => ({
  ...(await orig<typeof import('../../src/background/client')>()),
  send: (r: unknown) => send(r),
  connectView: (f: (e: unknown) => void) => ((onEvent = f), { activity: () => {} }),
}))

const { RequestError } = await import('../../src/background/client')
const { ViewContext } = await import('../../src/ui/view')
const { List } = await import('../../src/ui/screens/list')
const { Edit } = await import('../../src/ui/screens/edit')
const { Trash } = await import('../../src/ui/screens/trash')
const { ConfirmChip } = await import('../../src/ui/screens/confirm')
const { App } = await import('../../src/ui/app')

const wire = (id: string, over: Partial<WireAccount> = {}): WireAccount => ({
  id,
  kind: 'totp',
  issuer: id,
  name: `${id}@mail.test`,
  secret: 'SGVsbG8hIQ==',
  hash: 'SHA-1',
  digits: 6,
  period: 30,
  note: '',
  pinned: false,
  sites: [],
  createdAt: 0,
  updatedAt: 0,
  ...over,
})

let replies: Record<string, (r: Request & Record<string, unknown>) => unknown>
let root: HTMLDivElement
let dispose: (() => void) | undefined
type Changes = { vault: number; settings: number; history: number; clock: number; tab: number }
let setChanges: SetStoreFunction<Changes>
const mount = (f: () => unknown, kind: 'popup' | 'window' = 'popup') => {
  root = document.body.appendChild(document.createElement('div'))
  dispose = render(() => {
    const [changes, set] = createStore<Changes>({ vault: 0, settings: 0, history: 0, clock: 0, tab: 0 })
    setChanges = set
    return <ViewContext.Provider value={{ kind, changes }}>{f() as never}</ViewContext.Provider>
  }, root)
}
const settle = async () => {
  for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0))
}
const button = (text: string) => [...root.querySelectorAll('button')].find((b) => b.textContent === text) as HTMLButtonElement | undefined
const input = (label: string) => [...root.querySelectorAll('label')].find((l) => l.textContent === label)!.control as HTMLInputElement
const type = (el: HTMLInputElement, v: string) => {
  el.value = v
  el.dispatchEvent(new InputEvent('input', { bubbles: true }))
}
const alerts = () => [...root.querySelectorAll('[role=alert]')].map((a) => a.textContent).filter(Boolean)
const sent = (t: string) => send.mock.calls.map(([r]) => r).filter((r) => r.t === t)

beforeEach(() => {
  send.mockReset()
  replies = {
    accounts: () => [],
    settings: () => ({ lookalikeWarning: true }),
    history: () => ({ hosts: {}, trust: {} }),
    clock: () => 0,
    'current-tab': () => ({ tabId: 7, windowId: 1, url: 'https://github.com/login' }),
  }
  send.mockImplementation(async (r: Request & Record<string, unknown>) => {
    const f = replies[r.t]
    if (!f) throw new Error(`unexpected ${r.t}`)
    return f(r)
  })
})
afterEach(() => {
  dispose?.()
  dispose = undefined
  root.remove()
  vi.restoreAllMocks()
})

it('list: matches for the current site come first; a search hides them and filters the rest', async () => {
  replies.accounts = () => [wire('Alpha', { note: 'blue' }), wire('GitHub', { sites: ['github.com'] }), wire('Beta', { pinned: true }), wire('Gone', { trashedAt: 1 })]
  mount(() => <List hasRecoveryCode={false} go={() => {}} />)
  await settle()
  const headings = () => [...root.querySelectorAll('h2')].map((h) => h.textContent)
  expect(headings()).toEqual(['Matches github.com', 'Pinned', 'All accounts'])
  expect(root.querySelector('.row.highlight')!.textContent).toContain('GitHub')
  expect(root.textContent).toContain('no recovery code')
  expect(root.textContent).not.toContain('Gone')
  expect(root.querySelector('.row-code')!.textContent).toMatch(/^\d{3} \d{3}$/)
  type(input('Search accounts'), 'BLUE')
  expect(headings()).toEqual(['All accounts'])
  expect(root.querySelectorAll('.row')).toHaveLength(1)
  type(input('Search accounts'), 'nothing here')
  expect(root.textContent).toContain('No accounts match your search.')
})

it('list: a look-alike site warns before copying; cancel is focused and nothing is copied', async () => {
  const write = vi.fn(async () => {})
  Object.defineProperty(navigator, 'clipboard', { value: { writeText: write }, configurable: true })
  replies.accounts = () => [wire('GitHub', { sites: ['github.com'] })]
  replies['current-tab'] = () => ({ tabId: 7, windowId: 1, url: 'https://github-login-secure.com/' })
  mount(() => <List hasRecoveryCode go={() => {}} />)
  await settle()
  ;(root.querySelector('.row-copy') as HTMLButtonElement).click()
  await settle()
  expect(root.querySelector('.warn')!.textContent).toContain('github-login-secure.com')
  expect(document.activeElement).toBe(button('Do not copy'))
  expect(write).not.toHaveBeenCalled()
  replies.trust = () => null
  replies['schedule-clear'] = () => null
  replies['record-copy'] = () => null
  button('This site is real')!.click()
  await settle()
  expect(sent('trust')).toEqual([{ t: 'trust', accountId: 'GitHub', url: 'https://github-login-secure.com/' }])
  expect(write).toHaveBeenCalledWith(expect.stringMatching(/^\d{6}$/))
  expect(root.querySelector('.row-code')!.textContent).toBe('Copied')
})

it('list: site access needed parks the fill, asks for exactly that origin and runs the pending fill once', async () => {
  replies.accounts = () => [wire('GitHub', { sites: ['github.com'] })]
  replies.fill = () => {
    throw new RequestError('SiteAccessError')
  }
  replies['park-fill'] = () => null
  replies['run-pending-fill'] = () => 'filled'
  const request = vi.fn(async () => true)
  ;(globalThis as { chrome?: unknown }).chrome = { permissions: { request } }
  const close = vi.spyOn(window, 'close').mockImplementation(() => {})
  mount(() => <List hasRecoveryCode go={() => {}} />)
  await settle()
  ;(root.querySelector('[aria-haspopup=menu]') as HTMLButtonElement).click()
  button('Fill code on this page')!.click()
  await settle()
  expect(alerts()).toContain('Fluctlight needs access to this site to fill the code.')
  button('Allow on github.com')!.click()
  expect(request).toHaveBeenCalledWith({ origins: ['https://github.com/*'] })
  expect(sent('park-fill')).toEqual([{ t: 'park-fill', accountId: 'GitHub', tabId: 7, url: 'https://github.com/login' }])
  await settle()
  expect(sent('run-pending-fill')).toHaveLength(1)
  expect(close).toHaveBeenCalled()
})

it('edit: invalid site, long group and background errors map to messages; a valid save sends normalized data', async () => {
  replies.accounts = () => [wire('acc', { group: 'Work', sites: ['old.test'] })]
  const back = vi.fn()
  mount(() => <Edit id="acc" back={back} />)
  await settle()
  const submit = () => root.querySelector('form')!.dispatchEvent(new SubmitEvent('submit', { bubbles: true, cancelable: true }))
  type(input('Add a site address'), 'not a host')
  submit()
  expect(alerts()).toEqual(['Enter a site address, such as example.com.'])
  type(input('Add a site address'), 'https://WWW.Example.com./login')
  button('Add')!.click()
  expect(root.querySelector('.sites')!.textContent).toContain('example.com')
  type(input('Group'), 'g'.repeat(65))
  submit()
  expect(alerts()).toEqual(['The group name can have at most 64 characters.'])
  type(input('Group'), 'Home')
  replies.edit = () => {
    throw new RequestError('VaultWriteError')
  }
  submit()
  await settle()
  expect(alerts()).toEqual(['Could not save. Try again in a moment.'])
  replies.edit = () => null
  submit()
  await settle()
  expect(sent('edit').at(-1)).toEqual({
    t: 'edit',
    id: 'acc',
    patch: { issuer: 'acc', name: 'acc@mail.test', group: 'Home', pinned: false, sites: ['old.test', 'example.com'], note: '' },
  })
  expect(back).toHaveBeenCalled()
})

it('edit: an account deleted elsewhere shows that it no longer exists', async () => {
  mount(() => <Edit id="missing" back={() => {}} />)
  await settle()
  expect(alerts()).toEqual(['This account no longer exists. It may have been deleted in another window.'])
  expect(root.querySelector('form')).toBeNull()
})

it('trash: restore refused for a duplicate shows why; empty trash confirms only the shown accounts', async () => {
  replies.accounts = () => [wire('one', { trashedAt: Date.now() - 86_400_000 * 2.5 }), wire('two', { trashedAt: Date.now() })]
  replies.restore = (r) => ({ refused: r.ids })
  replies['empty-trash'] = () => null
  mount(() => <Trash back={() => {}} />)
  await settle()
  expect(root.textContent).toContain('28 days left')
  expect(root.textContent).toContain('30 days left')
  button('Restore')!.click()
  await settle()
  expect(alerts()).toEqual(['Another account already uses this secret key, so this one was not restored.'])
  button('Empty trash (2)')!.click()
  const dialog = root.querySelector('[role=alertdialog]')!
  expect(document.getElementById(dialog.getAttribute('aria-labelledby')!)!.textContent).toContain('Delete 2 accounts')
  await settle()
  expect(document.activeElement).toBe(button('Cancel'))
  button('Delete 2')!.click()
  await settle()
  expect(sent('empty-trash')).toEqual([{ t: 'empty-trash', ids: ['one', 'two'] }])
})

const PICK = { host: 'example.com', issuer: 'Zeta', name: 'z@mail.test', topLevel: true, tabId: 4, accountId: 'z' }

it('confirm: fills once, then asks to remember the site with Yes focused', async () => {
  replies['get-chip-confirm'] = () => PICK
  replies['confirm-chip-fill'] = () => 'filled'
  replies['remember-chip-site'] = () => true
  const close = vi.spyOn(window, 'close').mockImplementation(() => {})
  mount(() => <ConfirmChip parkId="p1" />)
  await settle()
  expect(root.textContent).toContain('Zeta – z@mail.test on example.com')
  button('Fill code')!.click()
  await settle()
  expect(sent('confirm-chip-fill')).toEqual([{ t: 'confirm-chip-fill', parkId: 'p1' }])
  expect(root.textContent).toContain('Remember example.com for Zeta – z@mail.test?')
  expect(document.activeElement).toBe(button('Yes'))
  button('Yes')!.click()
  await settle()
  expect(sent('remember-chip-site')).toEqual([{ t: 'remember-chip-site', tabId: 4, accountId: 'z' }])
  expect(close).toHaveBeenCalled()
})

it('confirm: cancel drops the pick and closes; a stale or expired pick says so; a failed fill explains', async () => {
  const close = vi.spyOn(window, 'close').mockImplementation(() => {})
  replies['get-chip-confirm'] = () => PICK
  replies['cancel-chip-fill'] = () => null
  mount(() => <ConfirmChip parkId="p1" />)
  await settle()
  button('Cancel')!.click()
  await settle()
  expect(sent('cancel-chip-fill')).toEqual([{ t: 'cancel-chip-fill', parkId: 'p1' }])
  expect(sent('confirm-chip-fill')).toEqual([])
  expect(close).toHaveBeenCalled()
  dispose!()
  root.remove()

  // A newer pick replaced this one after the window opened.
  let current: typeof PICK | null = PICK
  replies['get-chip-confirm'] = () => current
  mount(() => <ConfirmChip parkId="p1" />)
  await settle()
  current = null
  button('Fill code')!.click()
  await settle()
  expect(alerts()).toEqual(['This request expired. Pick the account on the page again.'])
  expect(sent('confirm-chip-fill')).toEqual([])
  dispose!()
  root.remove()

  replies['get-chip-confirm'] = () => PICK
  replies['confirm-chip-fill'] = () => 'locked'
  mount(() => <ConfirmChip parkId="p2" />)
  await settle()
  button('Fill code')!.click()
  await settle()
  expect(alerts()).toEqual(['Fluctlight locked, so the code was not filled. Pick the account on the page again.'])
})

const STATE: ViewState = { hasVault: true, locked: false, hasRecoveryCode: true, lockTiming: { minutes: 15 } }

it('confirm window while locked shows the unlock screen first', async () => {
  replies.state = () => ({ ...STATE, locked: true })
  root = document.body.appendChild(document.createElement('div'))
  dispose = render(() => <App kind="confirm" />, root)
  await settle()
  expect(root.querySelector('h1')!.textContent).toBe('Fluctlight is locked')
  expect(sent('get-chip-confirm')).toEqual([])
})

it('a failed state refresh after the first load keeps the screen and shows a banner', async () => {
  replies.state = () => STATE
  root = document.body.appendChild(document.createElement('div'))
  dispose = render(() => <App kind="popup" />, root)
  await settle()
  expect(root.querySelector('h1')!.textContent).toBe('Fluctlight')
  replies.state = () => {
    throw new RequestError('no-reply')
  }
  onEvent({ t: 'changed', what: 'vault' })
  await settle()
  expect(root.querySelector('h1')!.textContent).toBe('Fluctlight')
  expect(alerts()).toContain('Could not refresh. What you see may be out of date.')
  replies.state = () => STATE
  button('Try again')!.click()
  await settle()
  expect(alerts()).not.toContain('Could not refresh. What you see may be out of date.')
})

it('row menu: first item focused on open, arrows wrap, Escape returns focus to the trigger', async () => {
  replies.accounts = () => [wire('Solo')]
  mount(() => <List hasRecoveryCode go={() => {}} />)
  await settle()
  const trigger = root.querySelector('[aria-haspopup=menu]') as HTMLButtonElement
  expect(trigger.getAttribute('aria-label')).toBe('More actions for Solo – Solo@mail.test')
  trigger.click()
  await settle()
  expect(trigger.getAttribute('aria-expanded')).toBe('true')
  expect(document.activeElement).toBe(button('Fill code on this page'))
  const key = (k: string) => document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true }))
  key('ArrowUp')
  expect(document.activeElement).toBe(button('Move to trash'))
  key('ArrowDown')
  expect(document.activeElement).toBe(button('Fill code on this page'))
  key('Escape')
  expect(document.activeElement).toBe(trigger)
  expect(root.querySelector('[role=menu]')).toBeNull()
})

it('row menu opens upward only when it would overflow the bottom and there is more room above', async () => {
  replies.accounts = () => [wire('Solo')]
  mount(() => <List hasRecoveryCode go={() => {}} />)
  await settle()
  const trigger = root.querySelector('[aria-haspopup=menu]') as HTMLButtonElement
  const open = async (menuTop: number) => {
    const rect = vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
      return (this.getAttribute('role') === 'menu' ? { top: menuTop, bottom: menuTop + 160 } : { height: 36 }) as unknown as DOMRect
    })
    trigger.click()
    await settle()
    const up = root.querySelector('[role=menu]')!.classList.contains('up')
    rect.mockRestore()
    trigger.click()
    await settle()
    return up
  }
  vi.stubGlobal('innerHeight', 600)
  expect(await open(100)).toBe(false)
  expect(await open(520)).toBe(true)
  vi.stubGlobal('innerHeight', 200)
  expect(await open(90)).toBe(false)
  vi.unstubAllGlobals()
})

it('list: copying and refreshes update rows in place; focus stays and the code never blanks', async () => {
  Object.defineProperty(navigator, 'clipboard', { value: { writeText: async () => {} }, configurable: true })
  let used = 0
  replies.accounts = () => [wire('GitHub', { sites: ['github.com'], lastUsedAt: used }), wire('Other')]
  replies['schedule-clear'] = () => null
  replies['record-copy'] = () => ((used = Date.now()), null)
  mount(() => <List hasRecoveryCode go={() => {}} />)
  await settle()
  const btn = root.querySelector('.row-copy') as HTMLButtonElement
  const seen: string[] = []
  const watch = new MutationObserver(() => root.querySelectorAll('.row-code').forEach((c) => seen.push(c.textContent!)))
  watch.observe(root, { subtree: true, childList: true, characterData: true })
  btn.focus()
  btn.click()
  await settle()
  setChanges('vault', (n) => n + 1)
  setChanges('history', (n) => n + 1)
  window.dispatchEvent(new Event('focus'))
  await settle()
  watch.disconnect()
  expect(root.querySelector('.row-copy')).toBe(btn)
  expect(document.activeElement).toBe(btn)
  expect(seen).not.toContain('–')
})

it('list: turning clock correction off re-reads the offset, so codes use device time', async () => {
  const { generateCode } = await import('../../src/otp/codes')
  const { fromWire } = await import('../../src/background/protocol')
  const { formatCode } = await import('../../src/ui/list-logic')
  const w = wire('Solo')
  replies.accounts = () => [w]
  replies.clock = () => 3_600_000
  mount(() => <List hasRecoveryCode go={() => {}} />)
  await settle()
  const code = () => root.querySelector('.row-code')!.textContent
  expect(code()).toBe(formatCode(await generateCode(fromWire(w), Date.now() + 3_600_000)))
  replies.clock = () => 0
  setChanges('settings', (n) => n + 1)
  await settle()
  expect(code()).toBe(formatCode(await generateCode(fromWire(w), Date.now())))
})

it('list: the pending fill reports a vanished request and maps its own errors', async () => {
  replies.accounts = () => [wire('GitHub', { sites: ['github.com'] })]
  replies.fill = () => {
    throw new RequestError('SiteAccessError')
  }
  replies['park-fill'] = () => null
  replies['run-pending-fill'] = () => null
  ;(globalThis as { chrome?: unknown }).chrome = { permissions: { request: async () => true } }
  mount(() => <List hasRecoveryCode go={() => {}} />)
  await settle()
  const start = async () => {
    ;(root.querySelector('[aria-haspopup=menu]') as HTMLButtonElement).click()
    await settle()
    button('Fill code on this page')!.click()
    await settle()
    button('Allow on github.com')!.click()
    await settle()
  }
  await start()
  expect(root.querySelector('.notice [role=status]')!.textContent).toBe('The code may not have been filled. Check the page and try again if needed.')
  replies['run-pending-fill'] = () => {
    throw new RequestError('SiteAccessError')
  }
  await start()
  expect(alerts()).toContain('Fluctlight needs access to this site to fill the code.')
})

it('list: re-reads the current tab when the background reports a tab change', async () => {
  let url = 'https://github.com/login'
  replies['current-tab'] = () => ({ tabId: 7, windowId: 1, url })
  replies.accounts = () => [wire('GitHub', { sites: ['github.com'] })]
  mount(() => <List hasRecoveryCode go={() => {}} />)
  await settle()
  expect(root.textContent).toContain('Matches github.com')
  url = 'https://example.org/'
  setChanges('tab', (n) => n + 1)
  await settle()
  expect(root.textContent).not.toContain('Matches')
})

it('list: the missing recovery code reminder opens Settings', async () => {
  const go = vi.fn()
  mount(() => <List hasRecoveryCode={false} go={go} />)
  await settle()
  button('Open Settings')!.click()
  expect(go).toHaveBeenCalledWith({ name: 'settings' })
})
