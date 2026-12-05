import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { startChip } from '../../src/content/chip'

const roots: { mode: string; root: ShadowRoot }[] = []
let send: ReturnType<typeof vi.fn>
let stop: () => void

const LIST = { locked: false, matches: [{ id: 'a1', issuer: 'GitHub', name: 'me@example.com' }], others: null }
const hosts = () => [...document.documentElement.children].filter((c) => c.localName === 'div' && c.hasAttribute('style'))
const key = (k: string) => document.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true }))
const input = () => document.getElementById('c') as HTMLInputElement
const dwell = () => new Promise((r) => setTimeout(r, 520))
const panelRoot = () => roots[roots.length - 1].root

beforeEach(() => {
  roots.length = 0
  const attach = Element.prototype.attachShadow
  vi.spyOn(Element.prototype, 'attachShadow').mockImplementation(function (this: Element, init) {
    const root = attach.call(this, init)
    roots.push({ mode: init.mode, root })
    return root
  })
  send = vi.fn(async (m: { t: string }) => ({ ok: true, value: m.t === 'chip-list' ? LIST : 'filled' }))
  vi.stubGlobal('chrome', { runtime: { id: 'ext', sendMessage: send }, i18n: { getMessage: (k: string) => k } })
  document.body.innerHTML = '<form><input id="c" autocomplete="one-time-code"></form>'
})

afterEach(() => {
  stop?.()
  vi.restoreAllMocks()
  vi.useRealTimers()
  document.documentElement.removeAttribute('style')
  Reflect.deleteProperty(document, 'fullscreenElement')
})

it('closed shadow root', () => {
  stop = startChip(() => true)
  expect(hosts()).toHaveLength(1)
  expect(roots.every((r) => r.mode === 'closed')).toBe(true)
  expect((hosts()[0] as HTMLElement).shadowRoot).toBeNull()
  expect(document.body.querySelector('button')).toBeNull()
})

it('list message carries ids and names only', async () => {
  stop = startChip(() => true)
  input().focus()
  await vi.waitFor(() => expect(roots).toHaveLength(2))
  expect(send).toHaveBeenCalledTimes(1)
  expect(send).toHaveBeenCalledWith({ t: 'chip-list' })
  const row = panelRoot().querySelector('li')!
  expect(row.textContent).toContain('GitHub')
  expect(row.textContent).toContain('me@example.com')
  expect(row.dataset.id).toBe('a1')
  await dwell()
  row.click()
  await vi.waitFor(() => expect(send).toHaveBeenCalledWith({ t: 'chip-fill', id: 'a1' }))
  for (const [m] of send.mock.calls) expect(Object.keys(m).sort()).toEqual(m.t === 'chip-fill' ? ['id', 't'] : ['t'])
  await vi.waitFor(() => expect(hosts()).toHaveLength(1))
})

it('Esc closes', async () => {
  stop = startChip(() => true)
  input().focus()
  await vi.waitFor(() => expect(hosts()).toHaveLength(2))
  key('Escape')
  expect(hosts()).toHaveLength(1)
})

it('synthetic key presses are ignored by default', async () => {
  stop = startChip()
  input().focus()
  await vi.waitFor(() => expect(hosts()).toHaveLength(2))
  key('Escape')
  expect(hosts()).toHaveLength(2)
})

it('others list: search filters, and a pick shows that confirmation happens elsewhere', async () => {
  send.mockImplementation(async (m: { t: string }) => ({
    ok: true,
    value:
      m.t === 'chip-list'
        ? { locked: false, matches: [], others: [{ id: 'x', issuer: 'Alpha', name: '' }, { id: 'y', issuer: 'Beta', name: '' }] }
        : 'needs-confirm',
  }))
  stop = startChip(() => true)
  input().focus()
  await vi.waitFor(() => expect(roots).toHaveLength(2))
  const search = panelRoot().querySelector('input')!
  search.value = 'bet'
  search.dispatchEvent(new Event('input'))
  expect([...panelRoot().querySelectorAll('li')].map((l) => l.textContent)).toEqual(['BBeta'])
  await dwell()
  panelRoot().querySelector('li')!.click()
  await vi.waitFor(() => expect(send).toHaveBeenCalledWith({ t: 'chip-fill', id: 'y' }))
  await vi.waitFor(() => expect((panelRoot().querySelector('[role=alert]') as HTMLElement).textContent).toBe('chipConfirm'))
  expect(hosts()).toHaveLength(2)
})

it('locked vault shows one open button', async () => {
  send.mockImplementation(async (m: { t: string }) => ({ ok: true, value: m.t === 'chip-list' ? { locked: true } : null }))
  stop = startChip(() => true)
  input().focus()
  await vi.waitFor(() => expect(roots).toHaveLength(2))
  const b = panelRoot().querySelectorAll('button')
  expect(b).toHaveLength(1)
  await dwell()
  b[0].click()
  expect(send).toHaveBeenCalledWith({ t: 'chip-open' })
  expect(hosts()).toHaveLength(1)
})

it('rescans after DOM changes, throttled to 300 ms', async () => {
  vi.useFakeTimers()
  stop = startChip(() => true)
  document.body.insertAdjacentHTML('beforeend', '<input name="otp2">')
  await Promise.resolve()
  vi.advanceTimersByTime(299)
  expect(hosts()).toHaveLength(1)
  vi.advanceTimersByTime(1)
  expect(hosts()).toHaveLength(2)
})

it('removes everything when the extension context is invalidated', async () => {
  vi.useFakeTimers()
  stop = startChip(() => true)
  ;(chrome.runtime as { id?: string }).id = undefined
  document.body.insertAdjacentHTML('beforeend', '<input name="otp2">')
  await Promise.resolve()
  vi.advanceTimersByTime(300)
  expect(hosts()).toHaveLength(0)
})

const fills = () => send.mock.calls.filter(([m]) => m.t === 'chip-fill')
const openPanel = async () => {
  stop = startChip(() => true)
  input().focus()
  await vi.waitFor(() => expect(roots).toHaveLength(2))
  await dwell()
}
const panelHost = () => document.documentElement.lastElementChild as HTMLElement

it('a click on a panel hidden by the page does nothing', async () => {
  await openPanel()
  panelHost().style.opacity = '0'
  panelRoot().querySelector('li')!.click()
  expect(fills()).toHaveLength(0)
  await vi.waitFor(() => expect(hosts().length).toBeLessThanOrEqual(1))
})

it('a click while the page dims the document does nothing', async () => {
  await openPanel()
  document.documentElement.style.opacity = '.01'
  panelRoot().querySelector('li')!.click()
  expect(fills()).toHaveLength(0)
  expect(hosts()).toHaveLength(1)
  document.documentElement.style.opacity = ''
})

it('a page element placed on top makes the click do nothing', async () => {
  await openPanel()
  document.documentElement.append(document.createElement('div'))
  panelRoot().querySelector('li')!.click()
  expect(fills()).toHaveLength(0)
})

it('a click right after the panel is drawn is ignored, a later one fills', async () => {
  stop = startChip(() => true)
  input().focus()
  await vi.waitFor(() => expect(roots).toHaveLength(2))
  panelRoot().querySelector('li')!.click()
  expect(fills()).toHaveLength(0)
  await dwell()
  panelRoot().querySelector('li')!.click()
  await vi.waitFor(() => expect(fills()).toHaveLength(1))
})

it('a click is refused while an element is fullscreen or the browser cannot tell what covers the panel', async () => {
  await openPanel()
  Object.defineProperty(document, 'fullscreenElement', { configurable: true, get: () => document.body })
  panelRoot().querySelector('li')!.click()
  expect(fills()).toHaveLength(0)
  expect(hosts()).toHaveLength(1)
})

it('a thrown selector counts as covered', async () => {
  await openPanel()
  const query = document.querySelector.bind(document)
  vi.spyOn(document, 'querySelector').mockImplementation((s: string) => {
    if (s === ':popover-open') throw new SyntaxError('unsupported')
    return query(s)
  })
  panelRoot().querySelector('li')!.click()
  expect(fills()).toHaveLength(0)
})

it('a mask or transform on the document makes the click do nothing', async () => {
  await openPanel()
  document.documentElement.style.setProperty('mask-image', 'linear-gradient(transparent, transparent)')
  document.documentElement.style.setProperty('transform', 'translateZ(1px)')
  panelRoot().querySelector('li')!.click()
  expect(fills()).toHaveLength(0)
})
