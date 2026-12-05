import { isObject } from '../import/common'
import { checkAutoLock, getLockTiming, recordActivity } from '../vault/autolock'
import { lockOnClose } from '../vault/session'
import { isExtensionPage } from './messages'
import { VIEW, VIEW_RECONNECT, type ViewEvent } from './protocol'

const WATCHED: Record<string, Record<string, ViewEvent['what']>> = {
  local: { vault: 'vault', lockTiming: 'vault', settings: 'settings' },
  session: { dataKey: 'vault', usage: 'history', trust: 'history', clock: 'clock' },
}

function broadcast(views: Set<chrome.runtime.Port>, e: ViewEvent): void {
  for (const p of views) {
    try {
      p.postMessage(e)
    } catch {
      views.delete(p)
    }
  }
}

async function opened(fresh: boolean): Promise<void> {
  await checkAutoLock()
  if (fresh) await recordActivity(Date.now())
}

const ignore = () => {}

// A view may reopen while this runs, so the open-view count is checked again right before locking.
async function lastClosed(views: Set<chrome.runtime.Port>): Promise<void> {
  await recordActivity(Date.now()).catch(ignore)
  if ((await getLockTiming()) === 'on-close' && !views.size) await lockOnClose()
}

export function installViewPorts(): void {
  const views = new Set<chrome.runtime.Port>()
  chrome.runtime.onConnect.addListener((port) => {
    if (port.name !== VIEW && port.name !== VIEW_RECONNECT) return
    if (!port.sender || !isExtensionPage(port.sender)) return port.disconnect()
    views.add(port)
    opened(port.name === VIEW).catch(ignore)
    port.onMessage.addListener((m) => {
      if (isObject(m) && m.t === 'activity') recordActivity(Date.now()).catch(ignore)
    })
    port.onDisconnect.addListener(() => {
      views.delete(port)
      if (!views.size) lastClosed(views).catch(ignore)
    })
  })
  const tabChanged = () => broadcast(views, { t: 'changed', what: 'tab' })
  chrome.tabs.onActivated.addListener(tabChanged)
  chrome.tabs.onUpdated.addListener((_id, change) => {
    if (change.status === 'complete' || change.url) tabChanged()
  })
  chrome.windows.onFocusChanged.addListener(tabChanged)
  chrome.storage.onChanged.addListener((changes, area) => {
    const kinds = new Set(Object.keys(changes).map((k) => (Object.hasOwn(WATCHED[area] ?? {}, k) ? WATCHED[area][k] : undefined)))
    for (const what of kinds) if (what) broadcast(views, { t: 'changed', what })
  })
}
