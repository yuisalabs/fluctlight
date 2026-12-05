import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { PAGE_SENDER, installChromeFake } from '../support/chrome-fake'
import { CLEAR_ALARM, hashText, installClipboard, scheduleClear } from '../../src/background/clipboard'
import { installRouter } from '../../src/background/messages'
import { installOffscreenClipboard } from '../../src/offscreen/clipboard'

const T0 = 50_000_000
let fake: ReturnType<typeof installChromeFake>
let clip = ''

// jsdom has no clipboard: paste inserts the fake clipboard into the focused field, copy fires a copy event.
function fakeClipboard() {
  document.execCommand = (cmd: string) => {
    if (cmd === 'paste') (document.activeElement as HTMLTextAreaElement).value = clip
    if (cmd === 'copy') {
      const e = Object.assign(new Event('copy', { cancelable: true }), { clipboardData: { setData: (_: string, v: string) => (clip = v) } })
      document.dispatchEvent(e)
    }
    return true
  }
}

beforeEach(async () => {
  fake = installChromeFake()
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(T0)
  fakeClipboard()
  installClipboard()
  installOffscreenClipboard()
  fake.granted.add('clipboardRead')
  await chrome.storage.local.set({ settings: { clipboardClear: true, clipboardClearSeconds: 60 } })
})
afterEach(() => vi.useRealTimers())

it('clears the clipboard after N seconds through a short-lived offscreen document', async () => {
  clip = '123456'
  await scheduleClear(await hashText('123456'))
  expect(fake.alarms.get(CLEAR_ALARM)?.scheduledTime).toBe(T0 + 60_000)
  vi.setSystemTime(T0 + 60_000)
  await fake.fireAlarm(CLEAR_ALARM)
  expect(clip).toBe('')
  expect(fake.offscreen).toEqual({ open: false, created: 1 })
  expect(fake.session.has('clipboard')).toBe(false)
})

it('leaves the clipboard alone when the user copied something else meanwhile', async () => {
  await scheduleClear(await hashText('123456'))
  clip = 'something the user copied'
  vi.setSystemTime(T0 + 60_000)
  await fake.fireAlarm(CLEAR_ALARM)
  expect(clip).toBe('something the user copied')
})

it('an alarm that fires before a newer copy is due reschedules for the remaining time', async () => {
  clip = '111111'
  await scheduleClear(await hashText('000000'))
  vi.setSystemTime(T0 + 30_000)
  await scheduleClear(await hashText('111111'))
  vi.setSystemTime(T0 + 60_000)
  await fake.fireAlarm(CLEAR_ALARM)
  expect(clip).toBe('111111')
  expect(fake.alarms.get(CLEAR_ALARM)?.scheduledTime).toBe(T0 + 90_000)
  vi.setSystemTime(T0 + 90_000)
  await fake.fireAlarm(CLEAR_ALARM)
  expect(clip).toBe('')
})

it('does nothing when clearing is off or clipboard-read is not granted', async () => {
  clip = '123456'
  await chrome.storage.local.set({ settings: { clipboardClear: false } })
  await scheduleClear(await hashText('123456'))
  expect(fake.alarms.has(CLEAR_ALARM)).toBe(false)
  await chrome.storage.local.set({ settings: { clipboardClear: true } })
  await scheduleClear(await hashText('123456'))
  fake.granted.delete('clipboardRead')
  vi.setSystemTime(T0 + 30_000)
  await fake.fireAlarm(CLEAR_ALARM)
  expect(clip).toBe('123456')
  expect(fake.offscreen.created).toBe(0)
})

it('Firefox clears in the background page itself, without an offscreen document', async () => {
  vi.spyOn(chrome.runtime, 'getURL').mockImplementation((p: string) => `moz-extension://x/${p}`)
  clip = '123456'
  await scheduleClear(await hashText('123456'))
  vi.setSystemTime(T0 + 60_000)
  await fake.fireAlarm(CLEAR_ALARM)
  expect(clip).toBe('')
  expect(fake.offscreen.created).toBe(0)
})

it('views schedule clearing with a hash only, which is validated', async () => {
  installRouter()
  const hash = await hashText('123456')
  expect(await fake.send({ t: 'schedule-clear', hash }, PAGE_SENDER)).toEqual({ ok: true, value: null })
  expect(fake.session.get('clipboard')).toEqual({ hash, due: T0 + 60_000 })
  expect(await fake.send({ t: 'schedule-clear', hash: '123456' }, PAGE_SENDER)).toEqual({ ok: false, error: 'bad-request' })
})
