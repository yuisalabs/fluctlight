import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { CONTENT_SENDER, PAGE_SENDER, installChromeFake } from '../support/chrome-fake'
import { PASSWORD } from '../support/vault'
import { installViewPorts } from '../../src/background/ports'
import { connectView } from '../../src/background/client'
import { AUTOLOCK_ALARM, setLockTiming } from '../../src/vault/autolock'
import { issueOneTimeKey, isLocked } from '../../src/vault/session'
import { setupVault } from '../../src/vault/store'

vi.mock('../../src/crypto/kdf', async (orig) => ({
  ...(await orig<typeof import('../../src/crypto/kdf')>()),
  KDF_DEFAULT: { m: 8, t: 1, p: 1 },
}))

const T0 = 10_000_000
const MIN = 60_000
let fake: ReturnType<typeof installChromeFake>
const settle = () => new Promise((r) => setTimeout(r, 20))

beforeEach(async () => {
  fake = installChromeFake()
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(T0)
  await setupVault(PASSWORD)
  installViewPorts()
})
afterEach(() => {
  vi.useRealTimers()
})

it('opening a view counts as activity, a reconnect after a worker restart does not', async () => {
  vi.setSystemTime(T0 + MIN)
  fake.connect('view', PAGE_SENDER)
  await settle()
  expect(fake.session.get('lastActivity')).toBe(T0 + MIN)
  vi.setSystemTime(T0 + 2 * MIN)
  fake.connect('view-reconnect', PAGE_SENDER)
  await settle()
  expect(fake.session.get('lastActivity')).toBe(T0 + MIN)
})

it('a reconnect past the deadline locks instead of extending it', async () => {
  vi.setSystemTime(T0 + 16 * MIN)
  fake.connect('view-reconnect', PAGE_SENDER)
  await settle()
  expect(await isLocked()).toBe(true)
})

it('opening a view past a missed deadline locks before counting activity', async () => {
  vi.setSystemTime(T0 + 16 * MIN)
  fake.connect('view', PAGE_SENDER)
  await settle()
  expect(await isLocked()).toBe(true)
})

it('content scripts cannot open a view port', async () => {
  vi.setSystemTime(T0 + MIN)
  const port = fake.connect('view', CONTENT_SENDER) as chrome.runtime.Port & { disconnected: boolean }
  await settle()
  expect(port.disconnected).toBe(true)
  expect(fake.session.get('lastActivity')).toBe(T0)
})

it('the last view closing under on-close locks and keeps one-time keys', async () => {
  await setLockTiming('on-close')
  const a = fake.connect('view', PAGE_SENDER)
  const b = fake.connect('view', PAGE_SENDER)
  await settle()
  const token = await issueOneTimeKey()
  a.disconnect()
  await settle()
  expect(await isLocked()).toBe(false)
  b.disconnect()
  await settle()
  expect(await isLocked()).toBe(true)
  expect(Object.keys(fake.session.get('oneTimeKeys') as object)).toEqual([token])
})

it('the last view closing under a minutes rule only counts as activity', async () => {
  const a = fake.connect('view', PAGE_SENDER)
  await settle()
  vi.setSystemTime(T0 + 3 * MIN)
  a.disconnect()
  await settle()
  expect(await isLocked()).toBe(false)
  expect(fake.alarms.get(AUTOLOCK_ALARM)?.scheduledTime).toBe(T0 + 18 * MIN)
})

it('activity reports on the port push the deadline out', async () => {
  const a = fake.connect('view', PAGE_SENDER)
  await settle()
  vi.setSystemTime(T0 + 5 * MIN)
  a.postMessage({ t: 'activity' })
  await settle()
  expect(fake.alarms.get(AUTOLOCK_ALARM)?.scheduledTime).toBe(T0 + 20 * MIN)
})

it('broadcasts change events to every view', async () => {
  const seen: unknown[] = []
  const a = fake.connect('view', PAGE_SENDER)
  const b = fake.connect('view', PAGE_SENDER)
  a.onMessage.addListener((m) => seen.push(['a', m]))
  b.onMessage.addListener((m) => seen.push(['b', m]))
  await settle()
  seen.length = 0
  await chrome.storage.local.set({ settings: { chip: false } })
  expect(seen).toEqual([
    ['a', { t: 'changed', what: 'settings' }],
    ['b', { t: 'changed', what: 'settings' }],
  ])
})

it('the view client throttles activity to one report per second and keeps the last', async () => {
  vi.useRealTimers()
  vi.useFakeTimers()
  vi.setSystemTime(T0)
  const reports: number[] = []
  chrome.runtime.onConnect.addListener((port) => port.onMessage.addListener(() => reports.push(Date.now())))
  const view = connectView(() => {})
  view.activity()
  vi.advanceTimersByTime(300)
  view.activity()
  vi.advanceTimersByTime(300)
  view.activity()
  expect(reports).toEqual([T0])
  vi.advanceTimersByTime(400)
  expect(reports).toEqual([T0, T0 + 1000])
  vi.advanceTimersByTime(5000)
  expect(reports).toHaveLength(2)
})

it('the view client reconnects as a reconnect after the worker drops the port', async () => {
  const names: string[] = []
  const ports: chrome.runtime.Port[] = []
  chrome.runtime.onConnect.addListener((p) => {
    names.push(p.name)
    ports.push(p)
  })
  const events: unknown[] = []
  connectView((e) => events.push(e))
  ports.at(-1)!.disconnect()
  ports.at(-1)!.postMessage({ t: 'changed', what: 'vault' })
  expect(names).toEqual(['view', 'view-reconnect'])
  expect(events).toEqual([{ t: 'changed', what: 'vault' }])
})

it('on-close still locks when recording the closing activity fails', async () => {
  await setLockTiming('on-close')
  const a = fake.connect('view', PAGE_SENDER)
  await settle()
  vi.spyOn(chrome.storage.session, 'set').mockRejectedValueOnce(new Error('quota'))
  a.disconnect()
  await settle()
  expect(await isLocked()).toBe(true)
})

it('on-close does not lock when a view reopened while the close was handled', async () => {
  await setLockTiming('on-close')
  const a = fake.connect('view', PAGE_SENDER)
  await settle()
  a.disconnect()
  fake.connect('view', PAGE_SENDER)
  await settle()
  expect(await isLocked()).toBe(false)
})

it('a failing activity write does not surface as an unhandled rejection', async () => {
  const a = fake.connect('view', PAGE_SENDER)
  await settle()
  vi.spyOn(chrome.storage.session, 'set').mockRejectedValue(new Error('quota'))
  a.postMessage({ t: 'activity' })
  await settle()
  vi.restoreAllMocks()
})

it('the view client stops reconnecting once the extension context is gone', async () => {
  const names: string[] = []
  const ports: chrome.runtime.Port[] = []
  chrome.runtime.onConnect.addListener((p) => {
    names.push(p.name)
    ports.push(p)
  })
  const view = connectView(() => {})
  ;(chrome.runtime as { id?: string }).id = undefined
  ports.at(-1)!.disconnect()
  expect(names).toEqual(['view'])
  expect(() => view.activity()).not.toThrow()
})

it('broadcasts a tab change on tab activation, completed or navigated tab updates, and window focus', async () => {
  const seen: unknown[] = []
  fake.connect('view', PAGE_SENDER).onMessage.addListener((m) => seen.push(m))
  await settle()
  seen.length = 0
  fake.tabActivated(5)
  fake.tabUpdated(5, { status: 'complete' })
  fake.tabUpdated(5, { url: 'https://example.org/' })
  fake.tabUpdated(5, { status: 'loading' })
  await fake.focusWindow(2)
  expect(seen).toEqual(Array(4).fill({ t: 'changed', what: 'tab' }))
})
