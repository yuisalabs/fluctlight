type Changes = Record<string, chrome.storage.StorageChange>
type ChangeListener = (changes: Changes, area: string) => void

function event<F extends (...args: never[]) => unknown>() {
  const listeners = new Set<F>()
  return {
    listeners,
    addListener: (f: F) => void listeners.add(f),
    removeListener: (f: F) => void listeners.delete(f),
    hasListener: (f: F) => listeners.has(f),
  }
}

// Values are JSON round-tripped like the real storage serializes them.
const clone = <T>(v: T): T => (v === undefined ? v : JSON.parse(JSON.stringify(v)))

function storageArea(name: string, global: ReturnType<typeof event<ChangeListener>>) {
  const data = new Map<string, unknown>()
  const onChanged = event<(changes: Changes) => void>()
  const emit = (changes: Changes) => {
    if (!Object.keys(changes).length) return
    for (const f of onChanged.listeners) f(changes)
    for (const f of global.listeners) f(changes, name)
  }
  return {
    data,
    onChanged,
    async get(keys?: string | string[] | null) {
      const list = keys == null ? [...data.keys()] : typeof keys === 'string' ? [keys] : keys
      const out: Record<string, unknown> = {}
      for (const k of list) if (data.has(k)) out[k] = clone(data.get(k))
      return out
    },
    async set(items: Record<string, unknown>) {
      const changes: Changes = {}
      for (const [k, v] of Object.entries(items)) {
        changes[k] = { oldValue: data.get(k), newValue: clone(v) }
        data.set(k, clone(v))
      }
      emit(changes)
    },
    async remove(keys: string | string[]) {
      const changes: Changes = {}
      for (const k of typeof keys === 'string' ? [keys] : keys) {
        if (!data.has(k)) continue
        changes[k] = { oldValue: data.get(k) }
        data.delete(k)
      }
      emit(changes)
    },
    async clear() {
      await this.remove([...data.keys()])
    },
  }
}

const EXT_ID = 'test-extension-id'
const EXT_ORIGIN = `chrome-extension://${EXT_ID}/`
export const PAGE_SENDER: chrome.runtime.MessageSender = { id: EXT_ID, url: `${EXT_ORIGIN}src/pages/popup.html` }
export const CONTENT_SENDER: chrome.runtime.MessageSender = {
  id: EXT_ID,
  url: 'https://example.com/login',
  tab: { id: 7 } as chrome.tabs.Tab,
  frameId: 0,
}

type FakePort = chrome.runtime.Port & { disconnected: boolean }

function portPair(name: string, sender: chrome.runtime.MessageSender): [FakePort, FakePort] {
  const make = () => {
    const onMessage = event<(msg: unknown, port: chrome.runtime.Port) => void>()
    const onDisconnect = event<(port: chrome.runtime.Port) => void>()
    const port = { name, onMessage, onDisconnect, disconnected: false } as unknown as FakePort
    return { port, onMessage, onDisconnect }
  }
  const a = make()
  const b = make()
  const wire = (from: typeof a, to: typeof a) => {
    from.port.postMessage = (msg: unknown) => {
      if (from.port.disconnected) throw new Error('port disconnected')
      for (const f of to.onMessage.listeners) f(clone(msg), to.port)
    }
    from.port.disconnect = () => {
      if (from.port.disconnected) return
      from.port.disconnected = to.port.disconnected = true
      for (const f of to.onDisconnect.listeners) f(to.port)
    }
  }
  wire(a, b)
  wire(b, a)
  b.port.sender = sender
  return [a.port, b.port]
}

export function installChromeFake() {
  const onChanged = event<ChangeListener>()
  const local = storageArea('local', onChanged)
  const session = storageArea('session', onChanged)
  const alarms = new Map<string, chrome.alarms.Alarm>()
  let sessionAccessLevel: string | undefined
  const onAlarm = event<(alarm: chrome.alarms.Alarm) => void>()
  const onMessage = event<(msg: unknown, sender: chrome.runtime.MessageSender, reply: (r: unknown) => void) => unknown>()
  const onConnect = event<(port: chrome.runtime.Port) => void>()
  const onStartup = event<() => void>()
  const onInstalled = event<(details: unknown) => void>()
  const onPermissionRemoved = event<(p: chrome.permissions.Permissions) => void>()
  const granted = new Set<string>()

  // Like the browser: the first reply wins and a listener returning true keeps the channel open.
  const dispatch = (msg: unknown, sender: chrome.runtime.MessageSender) =>
    new Promise<unknown>((resolve) => {
      let open = false
      for (const f of onMessage.listeners) if (f(clone(msg), sender, (r) => resolve(clone(r))) === true) open = true
      if (!open) setTimeout(() => resolve(undefined), 0)
    })
  const connect = (name: string, sender: chrome.runtime.MessageSender) => {
    const [view, bg] = portPair(name, sender)
    for (const f of onConnect.listeners) f(bg)
    return view
  }

  const fake = {
    storage: {
      local,
      session: {
        ...session,
        async setAccessLevel({ accessLevel }: { accessLevel: string }) {
          sessionAccessLevel = accessLevel
        },
      },
      onChanged,
    },
    runtime: {
      id: EXT_ID,
      getURL: (path: string) => EXT_ORIGIN + path.replace(/^\//, ''),
      onMessage,
      onConnect,
      onStartup,
      onInstalled,
      sendMessage: (msg: unknown) => dispatch(msg, PAGE_SENDER),
      connect: (info?: { name?: string }) => connect(info?.name ?? '', PAGE_SENDER),
    },
    permissions: {
      onRemoved: onPermissionRemoved,
      async contains(p: chrome.permissions.Permissions) {
        return (p.permissions ?? []).every((x) => granted.has(x as string))
      },
    },
    alarms: {
      onAlarm,
      async create(name: string, info: chrome.alarms.AlarmCreateInfo) {
        const when = info.when ?? Date.now() + (info.delayInMinutes ?? info.periodInMinutes ?? 0) * 60_000
        alarms.set(name, { name, scheduledTime: when, periodInMinutes: info.periodInMinutes, persistAcrossSessions: false })
      },
      async get(name: string) {
        return alarms.get(name)
      },
      async getAll() {
        return [...alarms.values()]
      },
      async clear(name: string) {
        return alarms.delete(name)
      },
      async clearAll() {
        alarms.clear()
        return true
      },
    },
  }
  ;(globalThis as { chrome?: unknown }).chrome = fake

  return {
    local: local.data,
    session: session.data,
    alarms,
    get sessionAccessLevel() {
      return sessionAccessLevel
    },
    granted,
    send: dispatch,
    connect,
    startup: () => Promise.all([...onStartup.listeners].map((f) => f())),
    revoke(permission: string) {
      granted.delete(permission)
      for (const f of onPermissionRemoved.listeners) f({ permissions: [permission as chrome.runtime.ManifestPermission] })
    },
    // Fires like the browser does: one-shot alarms are removed before listeners run.
    async fireAlarm(name: string) {
      const alarm = alarms.get(name)
      if (!alarm) throw new Error(`no alarm ${name}`)
      if (!alarm.periodInMinutes) alarms.delete(name)
      await Promise.all([...onAlarm.listeners].map((f) => f(alarm)))
    },
  }
}
