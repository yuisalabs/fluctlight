import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { render } from 'solid-js/web'
import { createStore } from 'solid-js/store'
import type { Request } from '../../src/background/protocol'

const send = vi.fn()
const takeCapture = vi.fn()
const decodeQr = vi.fn()
const pixels = vi.fn((..._: unknown[]) => ({ width: 1, height: 1 }))
vi.mock('../../src/background/client', async (orig) => ({
  ...(await orig<typeof import('../../src/background/client')>()),
  send: (r: unknown) => send(r),
}))
vi.mock('../../src/background/capture', () => ({ takeCapture: (id: string) => takeCapture(id) }))
vi.mock('../../src/qr/decode', () => ({ decodeQrYielding: async (...a: unknown[]) => decodeQr(...a) }))
vi.mock('../../src/ui/image', () => ({ whole: () => ({ width: 1000, height: 500 }), pixels: (...a: unknown[]) => pixels(...a) }))

const { RequestError } = await import('../../src/background/client')
const { ViewContext } = await import('../../src/ui/view')
const { CapturePage } = await import('../../src/ui/screens/capture')

const LINK = 'otpauth://totp/Mail:me?secret=JBSWY3DPEHPK3PXP'
const tabs = { update: vi.fn(async () => ({})), getCurrent: vi.fn(async () => ({ id: 99 })), remove: vi.fn(async () => {}) }
const bitmap = { width: 1000, height: 500, close: vi.fn() }
let root: HTMLDivElement
let dispose: (() => void) | undefined

const mount = () => {
  root = document.body.appendChild(document.createElement('div'))
  dispose = render(() => {
    const [changes] = createStore({ vault: 0, settings: 0, history: 0, clock: 0, tab: 0 })
    return (
      <ViewContext.Provider value={{ kind: 'capture', changes }}>
        <CapturePage id="abc" />
      </ViewContext.Provider>
    )
  }, root)
}
const settle = async (n = 6) => {
  for (let i = 0; i < n; i++) await new Promise((r) => setTimeout(r, 0))
}
const button = (text: string) => [...root.querySelectorAll('button')].find((b) => b.textContent === text) as HTMLButtonElement
const status = () => root.querySelector('[role=status]')?.textContent
const drag = (x0: number, y0: number, x1: number, y1: number) => {
  const shot = root.querySelector('.shot')!
  shot.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, clientX: x0, clientY: y0 }))
  shot.dispatchEvent(new MouseEvent('pointermove', { bubbles: true, clientX: x1, clientY: y1 }))
  shot.dispatchEvent(new MouseEvent('pointerup', { bubbles: true, clientX: x1, clientY: y1 }))
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.stubGlobal('chrome', { tabs })
  vi.stubGlobal('createImageBitmap', async () => bitmap)
  vi.stubGlobal('fetch', async () => ({ blob: async () => new Blob() }))
  vi.spyOn(HTMLImageElement.prototype, 'getBoundingClientRect').mockReturnValue({ left: 0, top: 0, width: 500, height: 250 } as DOMRect)
  takeCapture.mockResolvedValue({ image: 'data:image/png;base64,AAAA', token: 'tok', tabId: 5 })
  send.mockImplementation(async (r: Request) => {
    if (r.t === 'accounts') throw new RequestError('LockedError')
    if (r.t === 'add-with-one-time-key' || r.t === 'add') return { added: r.drafts.length, duplicates: 0 }
    throw new Error(`unexpected ${r.t}`)
  })
})
afterEach(() => {
  dispose?.()
  root.remove()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

it('capture: finds the code, drops the screenshot, saves with the one-time key and returns to the tab', async () => {
  decodeQr.mockReturnValue([LINK])
  mount()
  await settle()
  expect(takeCapture).toHaveBeenCalledWith('abc')
  expect(decodeQr).toHaveBeenCalledWith({ width: 1000, height: 500 })
  expect(bitmap.close).toHaveBeenCalled()
  expect(root.querySelector('img')).toBeNull()
  button('Add account').closest('form')!.requestSubmit()
  await settle()
  expect(send).toHaveBeenCalledWith(expect.objectContaining({ t: 'add-with-one-time-key', token: 'tok' }))
  expect(tabs.update).toHaveBeenCalledWith(5, { active: true })
  expect(tabs.remove).toHaveBeenCalledWith(99)
})

it('capture: a missing screenshot asks to close and scan again', async () => {
  takeCapture.mockResolvedValue(null)
  mount()
  await settle()
  expect(root.querySelector('[role=alert]')!.textContent).toMatch(/no longer available/)
  button('Close').click()
  await settle()
  expect(tabs.remove).toHaveBeenCalledWith(99)
})

it('capture: nothing found → drag a region; tiny ones are ignored, others decode at 2x; statuses change', async () => {
  decodeQr.mockReturnValueOnce([])
  mount()
  await settle()
  expect(status()).toMatch(/Drag a rectangle over the QR code/)
  drag(10, 10, 15, 100)
  await settle()
  expect(decodeQr).toHaveBeenCalledTimes(1)
  decodeQr.mockReturnValueOnce(['msauth://x'])
  drag(10, 20, 60, 70)
  await settle()
  expect(pixels).toHaveBeenCalledWith(bitmap, { x: 20, y: 40, w: 100, h: 100 }, 200, 200)
  expect(status()).toMatch(/only works in Microsoft/)
  decodeQr.mockReturnValueOnce([])
  drag(10, 20, 60, 70)
  await settle()
  expect(status()).toMatch(/No QR code in that area/)
  decodeQr.mockReturnValueOnce(['otpauth-migration://offline?data=AAAA'])
  drag(10, 20, 60, 70)
  await settle()
  expect(status()).toMatch(/damaged or incomplete/)
})

it('capture: a save with duplicates or failures keeps the result up; a retry after the key is spent uses the vault', async () => {
  decodeQr.mockReturnValue([LINK, 'otpauth://totp/x?secret=JBSWY3DPEHPK3PXP&digits=99'])
  send.mockImplementation(async (r: Request) => {
    if (r.t === 'add-with-one-time-key') throw new RequestError('VaultWriteError')
    if (r.t === 'add') return { added: 1, duplicates: 0 }
    throw new RequestError('LockedError')
  })
  mount()
  await settle()
  const add = button('Add account')
  add.closest('form')!.requestSubmit()
  await settle()
  expect(root.querySelector('[role=alert]')!.textContent).toMatch(/Could not save/)
  add.closest('form')!.requestSubmit()
  await settle()
  expect(send).toHaveBeenLastCalledWith(expect.objectContaining({ t: 'add' }))
  expect(tabs.remove).not.toHaveBeenCalled()
  expect(button('Close')).toBeUndefined()
  expect(root.textContent).toContain('number of digits is out of range')
  button('Done').click()
  await settle()
  expect(tabs.update).toHaveBeenCalledWith(5, { active: true })
})
