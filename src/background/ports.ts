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

async function lastClosed(): Promise<void> {
  await recordActivity(Date.now())
  if ((await getLockTiming()) === 'on-close') await lockOnClose()
}

export function installViewPorts(): void {
  const views = new Set<chrome.runtime.Port>()
  chrome.runtime.onConnect.addListener((port) => {
    if (port.name !== VIEW && port.name !== VIEW_RECONNECT) return
    if (!port.sender || !isExtensionPage(port.sender)) return port.disconnect()
    views.add(port)
    void opened(port.name === VIEW)
    port.onMessage.addListener((m) => {
      if (isObject(m) && m.t === 'activity') void recordActivity(Date.now())
    })
    port.onDisconnect.addListener(() => {
      views.delete(port)
      if (!views.size) void lastClosed()
    })
  })
  chrome.storage.onChanged.addListener((changes, area) => {
    const kinds = new Set(Object.keys(changes).map((k) => (Object.hasOwn(WATCHED[area] ?? {}, k) ? WATCHED[area][k] : undefined)))
    for (const what of kinds) if (what) broadcast(views, { t: 'changed', what })
  })
}
