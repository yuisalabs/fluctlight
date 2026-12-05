import { beforeEach, expect, it, vi } from 'vitest'
import { PAGE_SENDER, installChromeFake } from '../support/chrome-fake'
import { PASSWORD } from '../support/vault'
import { takeCapture } from '../../src/background/capture'
import { installRouter } from '../../src/background/messages'
import { issueOneTimeKey } from '../../src/vault/session'
import { setupVault } from '../../src/vault/store'

vi.mock('../../src/crypto/kdf', async (orig) => ({
  ...(await orig<typeof import('../../src/crypto/kdf')>()),
  KDF_DEFAULT: { m: 8, t: 1, p: 1 },
}))

let fake: ReturnType<typeof installChromeFake>
const page = (msg: unknown) => fake.send(msg, PAGE_SENDER)

beforeEach(async () => {
  fake = installChromeFake()
  await setupVault(PASSWORD)
  fake.addWindow(1)
  fake.control.lastFocused = 1
  fake.addTab({ id: 7, url: 'https://example.com/', windowId: 1 })
  installRouter()
})

it('captures the active tab and hands the image and one-time key to the capture page once', async () => {
  const token = await issueOneTimeKey()
  expect(await page({ t: 'capture', token })).toEqual({ ok: true, value: null })
  const url = fake.created.tabs[0].url!
  expect(url).toMatch(/^chrome-extension:\/\/test-extension-id\/src\/pages\/capture\.html#[0-9a-f]{32}$/)
  const id = url.split('#')[1]
  expect(await takeCapture(id)).toEqual({ image: 'data:image/png;base64,AAAA', token, tabId: 7 })
  expect(await takeCapture(id)).toBeNull()
})

it('a failed capture reports CaptureError and stores nothing', async () => {
  fake.control.captureFails = true
  expect(await page({ t: 'capture', token: 'x' })).toEqual({ ok: false, error: 'CaptureError' })
  expect([...fake.session.keys()].some((k) => k.startsWith('capture:'))).toBe(false)
})

it('when the capture page cannot open, the screenshot and the one-time key are deleted', async () => {
  const token = await issueOneTimeKey()
  vi.spyOn(chrome.tabs, 'create').mockRejectedValue(new Error('no'))
  expect(await page({ t: 'capture', token })).toEqual({ ok: false, error: 'CaptureError' })
  expect([...fake.session.keys()].some((k) => k.startsWith('capture:'))).toBe(false)
  expect(fake.session.get('oneTimeKeys')).toBeUndefined()
})

it('current-tab reports the active tab of the last focused normal window', async () => {
  expect(await page({ t: 'current-tab' })).toEqual({ ok: true, value: { tabId: 7, windowId: 1, url: 'https://example.com/' } })
})
