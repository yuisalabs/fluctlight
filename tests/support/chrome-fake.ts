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

// Values are JSON round-tripped like the real storage serializes them; Chromium also hands objects back with keys sorted.
const sortKeys = (_k: string, x: unknown) =>
  x && typeof x === "object" && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : 1))) : x
const clone = <T>(v: T): T => (v === undefined ? v : JSON.parse(JSON.stringify(v), sortKeys))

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
  const registered = new Map<string, chrome.scripting.RegisteredContentScript>()
  const tabs = new Map<number, chrome.tabs.Tab>()
  const windows = new Map<number, chrome.windows.Window>()
  const created: { tabs: chrome.tabs.CreateProperties[]; windows: chrome.windows.CreateData[] } = { tabs: [], windows: [] }
  type Injection = { target: chrome.scripting.InjectionTarget; func: (...a: unknown[]) => unknown; args?: unknown[] }
  const scriptCalls: Omit<Injection, 'func'>[] = []
  const menus: chrome.contextMenus.CreateProperties[] = []
  const action = { popup: 'src/pages/popup.html', opened: [] as (number | undefined)[], openFails: false }
  const sidePanel = { openOnClick: false }
  const offscreen = { open: false, created: 0 }
  const control = {
    blockScripts: false,
    scriptError: 'Cannot access contents of url "x". Extension manifest must request permission to access this host.',
    failScriptAfter: Infinity,
    // Firefox reports no document ids.
    documentIds: true,
    captureFails: false,
    lastFocused: undefined as number | undefined,
  }
  const onPermissionAdded = event<(p: chrome.permissions.Permissions) => void>()
  const onTabUpdated = event<(id: number, change: { status?: string; url?: string }) => void>()
  const onTabActivated = event<(info: { tabId: number; windowId: number }) => void>()
  const onTabRemoved = event<(id: number) => void>()
  const onClicked = event<(tab: chrome.tabs.Tab) => void>()
  const onMenuClicked = event<(info: chrome.contextMenus.OnClickData, tab?: chrome.tabs.Tab) => void>()
  const onCommand = event<(command: string, tab?: chrome.tabs.Tab) => void>()
  const onFocusChanged = event<(id: number) => void>()
  const onBoundsChanged = event<(w: chrome.windows.Window) => void>()
  const onWindowRemoved = event<(id: number) => void>()
  let nextId = 100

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
      onAdded: onPermissionAdded,
      async contains(p: chrome.permissions.Permissions) {
        return [...(p.permissions ?? []), ...(p.origins ?? [])].every((x) => granted.has(x))
      },
    },
    scripting: {
      async getRegisteredContentScripts(f?: { ids?: string[] }) {
        return [...registered.values()].filter((x) => !f?.ids || f.ids.includes(x.id))
      },
      async registerContentScripts(list: chrome.scripting.RegisteredContentScript[]) {
        for (const x of list) {
          if (registered.has(x.id)) throw new Error('Duplicate script ID')
          registered.set(x.id, clone(x))
        }
      },
      async unregisterContentScripts(f?: { ids?: string[] }) {
        for (const id of f?.ids ?? [...registered.keys()]) registered.delete(id)
      },
      // Runs the injected function against the jsdom document, as one top-level frame.
      async executeScript(inj: Injection) {
        if (control.blockScripts || scriptCalls.length >= control.failScriptAfter) throw new Error(control.scriptError)
        scriptCalls.push(clone({ target: inj.target, args: inj.args }))
        const result = await inj.func(...clone(inj.args ?? []))
        const frameId = (inj.target as { frameIds?: number[] }).frameIds?.[0] ?? 0
        return [{ frameId, documentId: control.documentIds ? `doc-${frameId}` : undefined, result: clone(result) }]
      },
    },
    tabs: {
      onActivated: onTabActivated,
      onUpdated: onTabUpdated,
      onRemoved: onTabRemoved,
      async get(id: number) {
        const t = tabs.get(id)
        if (!t) throw new Error('no tab')
        // Without the tabs permission or host access the browser leaves the address out.
        return control.blockScripts ? { ...clone(t), url: undefined } : clone(t)
      },
      async query(q: { active?: boolean; windowId?: number }) {
        return [...tabs.values()].filter((t) => (q.active === undefined || t.active === q.active) && (q.windowId === undefined || t.windowId === q.windowId))
      },
      async create(p: chrome.tabs.CreateProperties) {
        created.tabs.push(p)
        const t = { id: nextId++, windowId: p.windowId ?? 1, url: p.url, active: true } as chrome.tabs.Tab
        tabs.set(t.id!, t)
        return t
      },
      async update(id: number, p: chrome.tabs.UpdateProperties) {
        return Object.assign(tabs.get(id) ?? {}, p)
      },
      async captureVisibleTab(windowId: number) {
        if (control.captureFails || !windows.has(windowId)) throw new Error('capture refused')
        return 'data:image/png;base64,AAAA'
      },
    },
    windows: {
      WINDOW_ID_NONE: -1,
      onFocusChanged,
      onBoundsChanged,
      onRemoved: onWindowRemoved,
      async get(id: number) {
        const w = windows.get(id)
        if (!w) throw new Error('no window')
        return clone(w)
      },
      async getAll() {
        return [...windows.values()].filter((w) => w.type === 'normal')
      },
      async getLastFocused() {
        const w = control.lastFocused === undefined ? undefined : windows.get(control.lastFocused)
        if (!w) throw new Error('no window')
        return clone(w)
      },
      async create(d: chrome.windows.CreateData) {
        created.windows.push(d)
        const w = { id: nextId++, type: d.type ?? 'normal', state: 'normal', focused: true } as unknown as chrome.windows.Window
        windows.set(w.id!, w)
        const tab = { id: nextId++, windowId: w.id!, url: typeof d.url === 'string' ? d.url : undefined, active: true } as chrome.tabs.Tab
        tabs.set(tab.id!, tab)
        return { ...w, tabs: [clone(tab)] }
      },
      async update(id: number, p: chrome.windows.UpdateInfo) {
        const w = windows.get(id)
        if (!w) throw new Error('no window')
        return Object.assign(w, p)
      },
    },
    action: {
      onClicked,
      async setPopup({ popup }: { popup: string }) {
        action.popup = popup
      },
      async openPopup(o?: { windowId?: number }) {
        if (action.openFails) throw new Error('no user gesture')
        action.opened.push(o?.windowId)
      },
    },
    sidePanel: {
      async setPanelBehavior(b: { openPanelOnActionClick: boolean }) {
        sidePanel.openOnClick = b.openPanelOnActionClick
      },
    },
    contextMenus: {
      onClicked: onMenuClicked,
      create(p: chrome.contextMenus.CreateProperties) {
        menus.push(p)
        return p.id
      },
      async removeAll() {
        menus.length = 0
      },
    },
    commands: { onCommand },
    offscreen: {
      Reason: { CLIPBOARD: 'CLIPBOARD' },
      async createDocument() {
        if (offscreen.open) throw new Error('Only a single offscreen document may be created')
        offscreen.open = true
        offscreen.created++
      },
      async closeDocument() {
        offscreen.open = false
      },
    },
    i18n: {
      getMessage: (key: string, subs?: string | string[]) => (subs === undefined ? key : `${key}:${[subs].flat().join(',')}`),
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
    registered,
    tabs,
    windows,
    created,
    scriptCalls,
    menus,
    action,
    sidePanel,
    offscreen,
    control,
    addWindow(id: number, type = 'normal') {
      windows.set(id, { id, type, state: 'normal', focused: false } as unknown as chrome.windows.Window)
    },
    addTab(tab: Partial<chrome.tabs.Tab> & { id: number }) {
      tabs.set(tab.id, { active: true, windowId: 1, ...tab } as chrome.tabs.Tab)
    },
    click: (tab: chrome.tabs.Tab) => [...onClicked.listeners].map((f) => f(tab)),
    menuClick: (info: Partial<chrome.contextMenus.OnClickData>, tab?: chrome.tabs.Tab) =>
      Promise.all([...onMenuClicked.listeners].map((f) => f(info as chrome.contextMenus.OnClickData, tab))),
    command: (name: string, tab?: chrome.tabs.Tab) => Promise.all([...onCommand.listeners].map((f) => f(name, tab))),
    focusWindow: (id: number) => Promise.all([...onFocusChanged.listeners].map((f) => f(id))),
    boundsChanged: (w: chrome.windows.Window) => Promise.all([...onBoundsChanged.listeners].map((f) => f(w))),
    installed: () => Promise.all([...onInstalled.listeners].map((f) => f({ reason: 'install' }))),
    send: dispatch,
    connect,
    startup: () => Promise.all([...onStartup.listeners].map((f) => f())),
    grantOrigin: (origin: string) => Promise.all([...onPermissionAdded.listeners].map((f) => f({ origins: [origin] }))),
    tabActivated: (tabId: number, windowId = 1) => [...onTabActivated.listeners].map((f) => f({ tabId, windowId })),
    tabUpdated: (id: number, change: { status?: string; url?: string }) => [...onTabUpdated.listeners].map((f) => f(id, change)),
    revokeOrigin(origin: string) {
      granted.delete(origin)
      for (const f of onPermissionRemoved.listeners) f({ origins: [origin] })
    },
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
