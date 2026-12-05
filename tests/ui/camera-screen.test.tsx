import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { render } from 'solid-js/web'

const loopStop = vi.fn()
const scanLoop = vi.fn((..._: unknown[]) => loopStop)
vi.mock('../../src/ui/camera', () => ({ scanLoop: (...a: unknown[]) => scanLoop(...a) }))
const { CameraScan } = await import('../../src/ui/screens/camera')

const track = { stop: vi.fn() }
const stream = { getTracks: () => [track] }
let releasePlay: () => void
let root: HTMLDivElement
let dispose: (() => void) | undefined

const settle = async (n = 5) => {
  for (let i = 0; i < n; i++) await new Promise((r) => setTimeout(r, 0))
}
const button = (text: string) => [...root.querySelectorAll('button')].find((b) => b.textContent === text)
const hide = () => {
  Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true })
  document.dispatchEvent(new Event('visibilitychange'))
}

beforeEach(() => {
  vi.clearAllMocks()
  Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true })
  Object.defineProperty(navigator, 'mediaDevices', {
    value: { getUserMedia: vi.fn(async () => stream), enumerateDevices: vi.fn(async () => []) },
    configurable: true,
  })
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(() => new Promise<void>((r) => (releasePlay = r)))
  root = document.body.appendChild(document.createElement('div'))
  dispose = render(() => <CameraScan next={() => {}} />, root)
})
afterEach(() => {
  dispose?.()
  root.remove()
  vi.restoreAllMocks()
})

it('camera: unmounting while the video starts never starts a scan loop and releases the camera', async () => {
  await settle()
  dispose!()
  dispose = undefined
  releasePlay()
  await settle()
  expect(scanLoop).not.toHaveBeenCalled()
  expect(track.stop).toHaveBeenCalled()
})

it('camera: the page hiding while the video starts leaves it stopped, with no loop', async () => {
  await settle()
  hide()
  releasePlay()
  await settle()
  expect(scanLoop).not.toHaveBeenCalled()
  expect(track.stop).toHaveBeenCalled()
  expect(button('Start camera')).toBeTruthy()
  expect(root.textContent).not.toContain('Hold the QR code up')
})

it('camera: once running, hiding the page stops the loop and the stream', async () => {
  await settle()
  releasePlay()
  await settle()
  expect(scanLoop).toHaveBeenCalledTimes(1)
  expect(root.textContent).toContain('Hold the QR code up')
  hide()
  expect(loopStop).toHaveBeenCalled()
  expect(track.stop).toHaveBeenCalled()
  expect(button('Start camera')).toBeTruthy()
})
