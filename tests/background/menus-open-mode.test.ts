import { beforeEach, expect, it, vi } from 'vitest'
import { installChromeFake } from '../support/chrome-fake'
import { installMenus } from '../../src/background/menus'
import { installOpenMode, lastNormalWindow, openWindow } from '../../src/background/open-mode'
import { UI_PAGE } from '../../src/background/platform'

let fake: ReturnType<typeof installChromeFake>
const settle = () => new Promise((r) => setTimeout(r, 0))
const setMode = async (openMode: string) => {
  await chrome.storage.local.set({ settings: { openMode } })
  await settle()
}
const firefox = () => vi.spyOn(chrome.runtime, 'getURL').mockImplementation((p: string) => `moz-extension://x/${p}`)

beforeEach(() => {
  vi.restoreAllMocks()
  fake = installChromeFake()
  localStorage.clear()
  delete (globalThis as { browser?: unknown }).browser
})

it('menus are rebuilt on install and on browser start', async () => {
  installMenus()
  await fake.installed()
  expect(fake.menus.map((m) => m.id)).toEqual(['fill', 'copy', 'open-window'])
  expect(fake.menus[0]).toMatchObject({ contexts: ['editable'], documentUrlPatterns: ['https://*/*', 'http://*/*'] })
  expect(fake.menus[2].contexts).toEqual(['action'])
  await fake.startup()
  expect(fake.menus).toHaveLength(3)
})

it('on Firefox the fill item is also offered on password fields', async () => {
  firefox()
  installMenus()
  await fake.installed()
  expect(fake.menus[0].contexts).toEqual(['editable', 'password'])
})

it('the open-in-window menu item opens the detached window', async () => {
  installMenus()
  await fake.menuClick({ menuItemId: 'open-window' })
  expect(fake.created.windows).toEqual([expect.objectContaining({ type: 'popup', width: 400, height: 640 })])
})

it('popup mode keeps the toolbar popup; window mode opens a single window even on a double click', async () => {
  installOpenMode()
  await settle()
  expect(fake.action.popup).toBe(UI_PAGE)
  await setMode('window')
  expect(fake.action.popup).toBe('')
  fake.click({} as chrome.tabs.Tab)
  fake.click({} as chrome.tabs.Tab)
  await settle()
  await settle()
  expect(fake.created.windows).toHaveLength(1)
  const id = fake.session.get('detachedWindow') as number
  fake.windows.get(id)!.focused = false
  await openWindow()
  expect(fake.created.windows).toHaveLength(1)
  expect(fake.windows.get(id)!.focused).toBe(true)
})

it('the detached window remembers its size and position in the normal state', async () => {
  installOpenMode()
  await openWindow()
  const id = fake.session.get('detachedWindow') as number
  await fake.boundsChanged({ id, state: 'normal', left: 10, top: 20, width: 500, height: 700 } as chrome.windows.Window)
  await fake.boundsChanged({ id, state: 'maximized', left: 0, top: 0, width: 2000, height: 1000 } as chrome.windows.Window)
  await settle()
  fake.windows.delete(id)
  await openWindow()
  expect(fake.created.windows[1]).toMatchObject({ left: 10, top: 20, width: 500, height: 700 })
})

it('Chromium side panel mode lets the browser open the panel on toolbar click', async () => {
  installOpenMode()
  await setMode('sidepanel')
  expect(fake.sidePanel.openOnClick).toBe(true)
  expect(fake.action.popup).toBe('')
  await setMode('popup')
  expect(fake.sidePanel.openOnClick).toBe(false)
})

it('Firefox opens the sidebar synchronously on the first click after waking, from the mirrored mode', async () => {
  firefox()
  const open = vi.fn().mockResolvedValue(undefined)
  ;(globalThis as { browser?: unknown }).browser = { sidebarAction: { open } }
  ;(chrome as { sidePanel?: unknown }).sidePanel = undefined
  installOpenMode()
  await setMode('sidepanel')
  expect(localStorage.getItem('openMode')).toBe('sidepanel')

  vi.resetModules()
  fake = installChromeFake()
  ;(chrome as { sidePanel?: unknown }).sidePanel = undefined
  firefox()
  const fresh = await import('../../src/background/open-mode')
  fresh.installOpenMode()
  fake.click({} as chrome.tabs.Tab)
  expect(open).toHaveBeenCalledOnce()
})

it('Firefox tracks the last focused normal window and refuses to guess among several', async () => {
  firefox()
  installOpenMode()
  fake.addWindow(1)
  fake.addWindow(2)
  fake.addWindow(3, 'popup')
  expect(await lastNormalWindow()).toBeNull()
  await fake.focusWindow(2)
  await fake.focusWindow(3)
  await settle()
  expect(await lastNormalWindow()).toBe(2)
})
