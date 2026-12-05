// @vitest-environment-options {"url": "https://examp1e.com/login"}
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PAGE_SENDER, installChromeFake } from '../support/chrome-fake'
import { PASSWORD, account } from '../support/vault'
import { installRouter } from '../../src/background/messages'
import { installMenus } from '../../src/background/menus'
import { installOpenMode } from '../../src/background/open-mode'
import { installPendingFill } from '../../src/background/pending'
import { CLEAR_ALARM } from '../../src/background/clipboard'
import { generateCode } from '../../src/otp/codes'
import { lock } from '../../src/vault/session'
import { readAccounts, setupVault, updateAccounts } from '../../src/vault/store'

vi.mock('../../src/crypto/kdf', async (orig) => ({
  ...(await orig<typeof import('../../src/crypto/kdf')>()),
  KDF_DEFAULT: { m: 8, t: 1, p: 1 },
}))
vi.mock('../../src/background/clock', () => ({ clockOffset: async () => 0 }))

const URL = 'https://examp1e.com/login'
const T0 = 1_700_000_005_000
let fake: ReturnType<typeof installChromeFake>
const page = (msg: unknown) => fake.send(msg, PAGE_SENDER)
const fill = (extra: Record<string, unknown> = {}) => page({ t: 'fill', accountId: 'bound', tabId: 7, ...extra })
const settle = () => new Promise((r) => setTimeout(r, 0))
const fillCalls = () => fake.scriptCalls.filter((c) => (c.args?.[0] as { mode: string }).mode === 'fill')

beforeEach(async () => {
  fake = installChromeFake()
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(T0)
  document.body.innerHTML = `<form>${'<input maxlength="1">'.repeat(6)}</form>`
  delete (globalThis as Record<string, unknown>).__xthenticatorPin
  await setupVault(PASSWORD)
  await updateAccounts(() => [
    { ...account('bound'), issuer: 'Examp1e', sites: ['examp1e.com'] },
    { ...account('other'), issuer: 'Example', sites: ['example.com'] },
  ])
  fake.addWindow(1)
  fake.control.lastFocused = 1
  fake.addTab({ id: 7, url: URL, windowId: 1 })
  installRouter()
})
afterEach(() => vi.useRealTimers())

it('fills the pinned split inputs with the current code and records the fill', async () => {
  expect(await fill()).toEqual({ ok: true, value: 'filled' })
  expect([...document.querySelectorAll('input')].map((i) => i.value).join('')).toMatch(/^\d{6}$/)
  expect(fake.session.get('usage')).toMatchObject({ 'examp1e.com': { fills: { bound: 1 } } })
  expect((await readAccounts()).find((a) => a.id === 'bound')?.lastUsedAt).toBe(T0)
})

it('fill refuses when locked and injects nothing', async () => {
  await lock()
  expect(await fill()).toEqual({ ok: false, error: 'LockedError' })
  expect(fake.scriptCalls).toHaveLength(0)
})

it('fill asks for confirmation on a look-alike site, then for the unsaved address, then fills once', async () => {
  await updateAccounts((l) => l.filter((a) => a.id === 'other'))
  expect(await fill({ accountId: 'other' })).toEqual({ ok: false, error: 'LookalikeError' })
  expect(fillCalls()).toHaveLength(0)
  await page({ t: 'trust', accountId: 'other', url: URL })
  expect(await fill({ accountId: 'other' })).toEqual({ ok: false, error: 'SiteMismatchError' })
  expect(await fill({ accountId: 'other', once: 'examp1e.com' })).toEqual({ ok: true, value: 'filled' })
  expect((fillCalls()[0].args?.[0] as { autoSubmit: boolean }).autoSubmit).toBe(false)
})

it('the look-alike check is skipped when the warning setting is off', async () => {
  await page({ t: 'set-settings', patch: { lookalikeWarning: false } })
  expect(await fill({ accountId: 'other' })).toEqual({ ok: false, error: 'SiteMismatchError' })
})

it('auto-submit is allowed only for a bound host', async () => {
  await fill()
  expect((fillCalls()[0].args?.[0] as { autoSubmit: boolean }).autoSubmit).toBe(true)
})

it('refuses insecure and internal pages, and reports missing site access', async () => {
  fake.addTab({ id: 8, url: 'http://examp1e.com/', windowId: 1 })
  fake.addTab({ id: 9, url: 'chrome://settings', windowId: 1 })
  expect(await fill({ tabId: 8 })).toEqual({ ok: false, error: 'InsecurePageError' })
  expect(await fill({ tabId: 9 })).toEqual({ ok: false, error: 'RestrictedPageError' })
  fake.control.blockScripts = true
  expect(await fill()).toEqual({ ok: false, error: 'SiteAccessError' })
})

it('with the address hidden, the refused probe tells restricted pages from missing access', async () => {
  fake.control.blockScripts = true
  fake.control.scriptError = 'Cannot access a chrome:// URL'
  expect(await fill()).toEqual({ ok: false, error: 'RestrictedPageError' })
  fake.control.scriptError = 'Missing host permission for the tab'
  expect(await fill()).toEqual({ ok: false, error: 'SiteAccessError' })
})

it('a failing injection after the pin means the pinned document is gone', async () => {
  fake.control.failScriptAfter = 1
  expect(await fill()).toEqual({ ok: false, error: 'TabChangedError' })
})

it('HOTP: the fill and the copy item use the saved next counter and carry no expiry', async () => {
  await updateAccounts((l) => l.map((a) => (a.id === 'bound' ? { ...a, kind: 'hotp' as const, counter: 4 } : a)))
  expect(await fill()).toEqual({ ok: true, value: 'filled' })
  const hotp = { ...account('bound'), kind: 'hotp' as const }
  expect([...document.querySelectorAll('input')].map((i) => i.value).join('')).toBe(await generateCode({ ...hotp, counter: 5 }, 0))
  installMenus()
  installOpenMode()
  const write = vi.fn().mockResolvedValue(undefined)
  Object.defineProperty(navigator, 'clipboard', { value: { writeText: write }, configurable: true })
  await fake.menuClick({ menuItemId: 'copy', frameId: 0 }, await chrome.tabs.get(7))
  expect(write).toHaveBeenCalledWith(await generateCode({ ...hotp, counter: 6 }, 0))
  expect(fake.action.opened).toEqual([])
  expect((await readAccounts()).find((a) => a.id === 'bound')?.counter).toBe(6)
})

describe('pending fill after a site-access prompt', () => {
  beforeEach(async () => {
    installPendingFill()
    fake.control.blockScripts = true
    expect(await fill()).toEqual({ ok: false, error: 'SiteAccessError' })
    expect(await page({ t: 'park-fill', accountId: 'bound', tabId: 7, url: URL })).toEqual({ ok: true, value: null })
    fake.control.blockScripts = false
  })
  const filled = () => [...document.querySelectorAll('input')].map((i) => i.value).join('')

  it('runs exactly once when access is granted', async () => {
    await fake.grantOrigin('https://examp1e.com/*')
    await vi.waitFor(() => expect(filled()).toMatch(/^\d{6}$/))
    expect(await page({ t: 'run-pending-fill' })).toEqual({ ok: true, value: null })
    expect(fillCalls()).toHaveLength(1)
  })

  it('the view can run it when the grant returns, and then the permission event finds nothing', async () => {
    expect(await page({ t: 'run-pending-fill' })).toEqual({ ok: true, value: 'filled' })
    await fake.grantOrigin('https://examp1e.com/*')
    await settle()
    expect(fillCalls()).toHaveLength(1)
  })

  it('is dropped when the tab navigates or the address changed', async () => {
    fake.tabUpdated(7, { status: 'loading' })
    await settle()
    expect(fake.session.has('pendingFill')).toBe(false)
    await page({ t: 'park-fill', accountId: 'bound', tabId: 7, url: URL })
    fake.addTab({ id: 7, url: 'https://examp1e.com/other', windowId: 1 })
    expect(await page({ t: 'run-pending-fill' })).toEqual({ ok: true, value: null })
    expect(fillCalls()).toHaveLength(0)
  })

  it('is dropped once 2 minutes have passed', async () => {
    vi.setSystemTime(T0 + 120_001)
    await fake.grantOrigin('https://examp1e.com/*')
    await settle()
    expect(fillCalls()).toHaveLength(0)
    expect(fake.session.has('pendingFill')).toBe(false)
  })

  it('is cleared when access is refused', async () => {
    expect(await page({ t: 'drop-pending-fill' })).toEqual({ ok: true, value: null })
    expect(fake.session.has('pendingFill')).toBe(false)
    expect(await page({ t: 'run-pending-fill' })).toEqual({ ok: true, value: null })
  })
})

it('abandons the fill when the tab navigated while the code was computed', async () => {
  const get = chrome.tabs.get
  let n = 0
  vi.spyOn(chrome.tabs, 'get').mockImplementation(async (id: number) => {
    const t = await get(id)
    return n++ ? { ...t, url: 'https://examp1e.com/elsewhere' } : t
  })
  expect(await fill()).toEqual({ ok: false, error: 'TabChangedError' })
  expect(document.querySelector('input')!.value).toBe('')
})

it('waits for the next code when 2 seconds or less remain', async () => {
  vi.useRealTimers()
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'], shouldAdvanceTime: true })
  vi.setSystemTime(1_700_000_008_500)
  expect(await fill()).toEqual({ ok: true, value: 'filled' })
  const next = await generateCode(account('bound'), 1_700_000_010_000)
  expect([...document.querySelectorAll('input')].map((i) => i.value).join('')).toBe(next)
  expect(Date.now()).toBeGreaterThanOrEqual(1_700_000_010_250)
})

it('a copy fallback schedules clipboard clearing when it is on', async () => {
  fake.granted.add('clipboardRead')
  await page({ t: 'set-settings', patch: { clipboardClear: true } })
  document.body.innerHTML = '<input type="search">'
  Object.defineProperty(navigator, 'clipboard', { value: { writeText: vi.fn().mockResolvedValue(undefined) }, configurable: true })
  expect(await fill()).toEqual({ ok: true, value: 'copied' })
  expect(fake.alarms.get(CLEAR_ALARM)?.scheduledTime).toBe(T0 + 30_000)
  expect(fake.session.get('clipboard')).toEqual({ hash: expect.stringMatching(/^[0-9a-f]{64}$/), due: T0 + 30_000 })
})

it('the keyboard command fills the single bound account without an explicit choice', async () => {
  installMenus()
  installOpenMode()
  vi.spyOn(document, 'hasFocus').mockReturnValue(true)
  document.querySelector('input')!.focus()
  await fake.command('fill', await chrome.tabs.get(7))
  expect([...document.querySelectorAll('input')].map((i) => i.value).join('')).toMatch(/^\d{6}$/)
})

it('the keyboard command hands over to the popup of that window when locked, then restores the open mode', async () => {
  installMenus()
  installOpenMode()
  await page({ t: 'set-settings', patch: { openMode: 'window' } })
  await settle()
  await lock()
  await fake.command('fill', await chrome.tabs.get(7))
  expect(fake.action.opened).toEqual([1])
  expect(fake.action.popup).toBe('')
})

it('when the popup cannot open, the hand-over shows a toast on the page instead', async () => {
  installMenus()
  installOpenMode()
  fake.action.openFails = true
  await lock()
  await fake.command('fill', await chrome.tabs.get(7))
  expect((fake.scriptCalls.at(-1)?.args?.[0] as { mode: string }).mode).toBe('toast')
})

it('the copy menu item copies the bound account code through the page and records a copy', async () => {
  installMenus()
  installOpenMode()
  const write = vi.fn().mockResolvedValue(undefined)
  Object.defineProperty(navigator, 'clipboard', { value: { writeText: write }, configurable: true })
  await fake.menuClick({ menuItemId: 'copy', frameId: 0 }, await chrome.tabs.get(7))
  expect(write).toHaveBeenCalledWith(expect.stringMatching(/^\d{6}$/))
  expect(fake.session.get('usage')).toMatchObject({ 'examp1e.com': { copies: { bound: 1 } } })
})

it('the copy menu item hands over when no single account is bound', async () => {
  installMenus()
  installOpenMode()
  fake.addTab({ id: 10, url: 'https://unknown.example.org/', windowId: 1 })
  await fake.menuClick({ menuItemId: 'copy', frameId: 0 }, await chrome.tabs.get(10))
  expect(fake.action.opened).toEqual([1])
})
