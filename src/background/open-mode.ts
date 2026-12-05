import { getSettings, normalizeSettings, type Settings } from '../settings'
import { UI_PAGE, isFirefox } from './platform'

type OpenMode = Settings['openMode']
type Bounds = { left?: number; top?: number; width?: number; height?: number }
type Sidebar = { open: () => Promise<void> }

const WINDOW_SIZE = { width: 400, height: 640 }

let mode: OpenMode | undefined
let opening: Promise<void> | null = null

const sidebar = (): Sidebar | undefined =>
  ((globalThis as { browser?: { sidebarAction?: Sidebar } }).browser ?? (chrome as unknown as { sidebarAction?: Sidebar })).sidebarAction
const hasPanel = () => !!chrome.sidePanel || !!sidebar()

function stored(): OpenMode | undefined {
  try {
    return normalizeSettings({ openMode: globalThis.localStorage?.getItem('openMode') }).openMode
  } catch {
    return undefined
  }
}

// Firefox opens the sidebar only inside the click's user gesture, so the mode must be readable synchronously,
// even on the first click after the event page woke up: the page's localStorage mirrors it.
const current = (): OpenMode => mode ?? stored() ?? 'popup'

async function apply(next: OpenMode): Promise<void> {
  mode = next
  try {
    globalThis.localStorage?.setItem('openMode', next)
  } catch {
    // No page storage in a service worker; the in-memory copy is enough there.
  }
  const panel = next === 'sidepanel' && hasPanel()
  await chrome.action.setPopup({ popup: next === 'popup' || (next === 'sidepanel' && !panel) ? UI_PAGE : '' })
  await chrome.sidePanel?.setPanelBehavior({ openPanelOnActionClick: panel && !isFirefox() })
}

async function createWindow(): Promise<void> {
  const { detachedWindow } = await chrome.storage.session.get('detachedWindow')
  if (typeof detachedWindow === 'number') {
    try {
      await chrome.windows.update(detachedWindow, { focused: true })
      return
    } catch {
      // Closed without us noticing; open a new one.
    }
  }
  const saved = (await chrome.storage.local.get('windowBounds')).windowBounds as Bounds | undefined
  const base: chrome.windows.CreateData = { url: chrome.runtime.getURL(`${UI_PAGE}?view=window`), type: 'popup', focused: true, ...WINDOW_SIZE }
  let win: chrome.windows.Window | undefined
  try {
    win = await chrome.windows.create(saved ? { ...base, ...saved } : base)
  } catch {
    // A saved position that is no longer on any screen is refused; open without it.
    win = await chrome.windows.create({ ...base, width: saved?.width ?? base.width, height: saved?.height ?? base.height })
  }
  await chrome.storage.session.set({ detachedWindow: win?.id })
}

// Extension-owned confirmation for a chip pick; separate from the detached window so it never reuses or hides behind it.
export async function openConfirmWindow(parkId: string): Promise<void> {
  await chrome.windows.create({ url: chrome.runtime.getURL(`${UI_PAGE}?view=confirm#confirm-chip/${parkId}`), type: 'popup', focused: true, width: 400, height: 320 })
}

export const TASKS = ['image', 'camera', 'import'] as const
export type Task = (typeof TASKS)[number]
type TaskWindow = { windowId: number; tabId: number; task: Task }

// Spec 14.5: one task window; reopening focuses it, and only a different task navigates it, so typed input survives.
export async function openTaskWindow(task: Task): Promise<void> {
  const url = chrome.runtime.getURL(`${UI_PAGE}?view=task&task=${task}`)
  const saved = (await chrome.storage.session.get('taskWindow')).taskWindow as TaskWindow | undefined
  if (saved) {
    try {
      if (saved.task !== task) await chrome.tabs.update(saved.tabId, { url })
      await chrome.windows.update(saved.windowId, { focused: true })
      await chrome.storage.session.set({ taskWindow: { ...saved, task } })
      return
    } catch {
      // Closed meanwhile; open a new one.
    }
  }
  const win = await chrome.windows.create({ url, type: 'popup', focused: true, width: 440, height: 660 })
  const tabId = win?.tabs?.[0]?.id
  if (win?.id !== undefined && tabId !== undefined) await chrome.storage.session.set({ taskWindow: { windowId: win.id, tabId, task } })
}

// Rapid double clicks share one in-flight open, so they still produce one window.
export function openWindow(): Promise<void> {
  opening ??= createWindow().finally(() => (opening = null))
  return opening
}

// Hand-over always uses the toolbar popup, even when another open mode is set.
export async function openPopupIn(windowId?: number): Promise<void> {
  const m = current()
  if (m !== 'popup') await chrome.action.setPopup({ popup: UI_PAGE })
  try {
    await chrome.action.openPopup(windowId === undefined ? undefined : { windowId })
  } finally {
    if (m !== 'popup') await apply(m)
  }
}

// Firefox may not report the last focused normal window reliably, so it is tracked; with no history and several windows it refuses to guess.
export async function lastNormalWindow(): Promise<number | null> {
  if (!isFirefox()) return (await chrome.windows.getLastFocused({ windowTypes: ['normal'] }).catch(() => null))?.id ?? null
  const { lastWindow } = await chrome.storage.session.get('lastWindow')
  if (typeof lastWindow === 'number' && (await chrome.windows.get(lastWindow).catch(() => null))) return lastWindow
  const all = await chrome.windows.getAll({ windowTypes: ['normal'] })
  return all.length === 1 ? (all[0].id ?? null) : null
}

export async function activeTab(): Promise<chrome.tabs.Tab | null> {
  const windowId = await lastNormalWindow()
  if (windowId === null) return null
  const [tab] = await chrome.tabs.query({ active: true, windowId })
  return tab ?? null
}

export function installOpenMode(): void {
  // A change that lands while the initial read is in flight must win over that older read.
  let changed = false
  getSettings()
    .then((s) => (changed ? undefined : apply(s.openMode)))
    .catch(() => {})
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local' || !changes.settings) return
    changed = true
    apply(normalizeSettings(changes.settings.newValue).openMode).catch(() => {})
  })
  chrome.action.onClicked.addListener(() => {
    const s = current() === 'sidepanel' ? sidebar() : undefined
    if (s) s.open().catch(() => {})
    else openWindow().catch(() => {})
  })
  chrome.windows.onFocusChanged.addListener((id) => {
    if (id === chrome.windows.WINDOW_ID_NONE) return
    chrome.windows
      .get(id)
      .then((w) => (w.type === 'normal' ? chrome.storage.session.set({ lastWindow: id }) : undefined))
      .catch(() => {})
  })
  chrome.windows.onBoundsChanged?.addListener((w) => {
    chrome.storage.session
      .get('detachedWindow')
      .then(({ detachedWindow }) =>
        w.id === detachedWindow && w.state === 'normal'
          ? chrome.storage.local.set({ windowBounds: { left: w.left, top: w.top, width: w.width, height: w.height } })
          : undefined,
      )
      .catch(() => {})
  })
}
