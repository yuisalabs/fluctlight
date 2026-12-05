import { VIEW, VIEW_RECONNECT, type Reply, type Request, type Response, type ViewEvent } from './protocol'

const ACTIVITY_INTERVAL = 1000

export class RequestError extends Error {
  constructor(readonly reason: string) {
    super(reason)
    this.name = reason
  }
}

export async function send<T extends Request>(req: T): Promise<Reply<T['t']>> {
  const res = (await chrome.runtime.sendMessage(req)) as Response<Reply<T['t']>> | undefined
  if (!res) throw new RequestError('no-reply')
  if (!res.ok) throw new RequestError(res.error)
  return res.value
}

// Keeps one port open for the life of the view; activity reports are throttled with a trailing report.
export function connectView(onEvent: (e: ViewEvent) => void): { activity: () => void } {
  let port: chrome.runtime.Port
  const open = (name: string) => {
    port = chrome.runtime.connect({ name })
    port.onMessage.addListener((m) => onEvent(m as ViewEvent))
    // An invalidated context (extension reloaded or removed) clears runtime.id; reconnecting would throw forever.
    port.onDisconnect.addListener(() => {
      if (chrome.runtime?.id) open(VIEW_RECONNECT)
    })
  }
  open(VIEW)
  let last = -Infinity
  let pending: ReturnType<typeof setTimeout> | undefined
  const report = () => {
    pending = undefined
    last = Date.now()
    try {
      port.postMessage({ t: 'activity' })
    } catch {
      // The port stays dead once the extension context is invalidated.
    }
  }
  return {
    activity() {
      if (pending) return
      const wait = last + ACTIVITY_INTERVAL - Date.now()
      if (wait <= 0) report()
      else pending = setTimeout(report, wait)
    },
  }
}
