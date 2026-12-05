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

export function installChromeFake() {
  const onChanged = event<ChangeListener>()
  const local = storageArea('local', onChanged)
  const session = storageArea('session', onChanged)
  const alarms = new Map<string, chrome.alarms.Alarm>()
  let sessionAccessLevel: string | undefined
  const onAlarm = event<(alarm: chrome.alarms.Alarm) => void>()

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
    // Fires like the browser does: one-shot alarms are removed before listeners run.
    async fireAlarm(name: string) {
      const alarm = alarms.get(name)
      if (!alarm) throw new Error(`no alarm ${name}`)
      if (!alarm.periodInMinutes) alarms.delete(name)
      await Promise.all([...onAlarm.listeners].map((f) => f(alarm)))
    },
  }
}
