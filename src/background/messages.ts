import { normalizeSites } from '../accounts/sites'
import { addDrafts, editAccount, restore, setPinned, trash, type AccountPatch } from '../accounts/ops'
import { unb64 } from '../crypto/aead'
import { draftOf, finalize, hashOf, isObject, str } from '../import/common'
import type { Account, AccountDraft, OtpKind } from '../otp/account'
import { getSettings, setSettings, type Settings } from '../settings'
import { getLockTiming, setLockTiming, type LockTiming } from '../vault/autolock'
import { unlock, unlockWithRecovery } from '../vault/lock'
import { LockedError, issueOneTimeKey, isLocked, lock } from '../vault/session'
import {
  changePassword,
  commitRecoveryCode,
  hasRecoveryCode,
  hasVault,
  readAccounts,
  setupVault,
  updateAccounts,
  updateAccountsWithOneTimeKey,
} from '../vault/store'
import { captureTab } from './capture'
import { cancelChipFill, confirmChipFill, getChipConfirm, rememberChipSite } from './chip'
import { scheduleClear } from './clipboard'
import { clockOffset } from './clock'
import { AccountMissingError, fill } from './fill'
import { TASKS, activeTab, openTaskWindow, type Task } from './open-mode'
import { dropPendingFill, parkFill, runPendingFill } from './pending'
import { markUsed, readHistory, recordUse, trustSite } from './history'
import { toWire, type AddResult, type Replies, type Request, type Response } from './protocol'

export { AccountMissingError }
class BadRequest extends Error {}

const need = <T>(ok: boolean, v: unknown): T => {
  if (!ok) throw new BadRequest()
  return v as T
}
const text = (v: unknown) => need<string>(typeof v === 'string', v)
const flag = (v: unknown) => need<boolean>(typeof v === 'boolean', v)
const ids = (v: unknown) => need<string[]>(Array.isArray(v) && v.every((x) => typeof x === 'string'), v)
const obj = (v: unknown) => need<Record<string, unknown>>(isObject(v), v)

function timing(v: unknown): LockTiming {
  if (v === 'on-close' || v === 'never') return v
  const o = obj(v)
  return need(Object.keys(o).length === 1 && typeof o.minutes === 'number', { minutes: o.minutes })
}

const KINDS: OtpKind[] = ['totp', 'hotp', 'steam', 'battle']
const num = (v: unknown) => need<number | undefined>(v === undefined || typeof v === 'number', v)

function draft(v: unknown): AccountDraft {
  const o = obj(v)
  try {
    const d = finalize(
      draftOf({
        kind: need(KINDS.includes(o.kind as OtpKind), o.kind),
        issuer: str(o.issuer),
        name: str(o.name),
        secret: unb64(text(o.secret)),
        hash: hashOf(o.hash),
        digits: num(o.digits),
        period: num(o.period),
        counter: num(o.counter),
        group: str(o.group),
        note: str(o.note),
        pinned: o.pinned === true,
        sites: o.sites === undefined ? undefined : ids(o.sites),
      }),
    )
    if (typeof o.lastUsedAt === 'number') d.lastUsedAt = o.lastUsedAt
    return d
  } catch {
    throw new BadRequest()
  }
}
const drafts = (v: unknown) => need<unknown[]>(Array.isArray(v), v).map(draft)

const PATCH_TYPES: Record<keyof AccountPatch, string> = {
  issuer: 'string', name: 'string', note: 'string', group: 'string',
  digits: 'number', period: 'number', counter: 'number', pinned: 'boolean', sites: 'object',
}
function patch(v: unknown): AccountPatch {
  const o = obj(v)
  for (const [k, x] of Object.entries(o)) need(Object.hasOwn(PATCH_TYPES, k) && typeof x === PATCH_TYPES[k as keyof AccountPatch], 0)
  if (o.sites !== undefined) ids(o.sites)
  return o as AccountPatch
}

function existing(list: Account[], id: string): Account[] {
  if (!list.some((a) => a.id === id)) throw new AccountMissingError()
  return list
}

async function add(write: typeof updateAccounts, list: AccountDraft[]): Promise<AddResult> {
  let result: AddResult = { added: 0, duplicates: 0 }
  await write((current) => {
    const r = addDrafts(current, list, Date.now())
    result = { added: r.added.length, duplicates: r.duplicates }
    return r.list
  })
  return result
}

const done = async (p: Promise<unknown>): Promise<null> => (await p, null)

type Msg = Record<string, unknown>
const handlers: { [K in Request['t']]: (m: Msg) => Promise<Replies[K]> } = {
  state: async () => ({ hasVault: await hasVault(), locked: await isLocked(), hasRecoveryCode: await hasRecoveryCode(), lockTiming: await getLockTiming() }),
  setup: (m) => done(setupVault(text(m.password))),
  unlock: (m) => done(unlock(text(m.password))),
  'unlock-recovery': (m) => done(unlockWithRecovery(text(m.code))),
  lock: () => done(lock()),
  'change-password': (m) => done(changePassword(text(m.password))),
  'commit-recovery': (m) => done(commitRecoveryCode(text(m.code))),
  'set-lock-timing': (m) => done(setLockTiming(timing(m.timing))),
  accounts: async () => (await readAccounts()).map(toWire),
  add: (m) => add(updateAccounts, drafts(m.drafts)),
  'issue-one-time-key': () => issueOneTimeKey(),
  'add-with-one-time-key': (m) => {
    const token = text(m.token)
    return add((fn) => updateAccountsWithOneTimeKey(token, fn), drafts(m.drafts))
  },
  edit: (m) => {
    const [id, p] = [text(m.id), patch(m.patch)]
    const next = p.sites ? { ...p, sites: normalizeSites(p.sites) } : p
    return done(updateAccounts((list) => editAccount(existing(list, id), id, next, Date.now())))
  },
  pin: (m) => {
    const [list, pinned] = [ids(m.ids), flag(m.pinned)]
    return done(updateAccounts((l) => setPinned(l, list, pinned, Date.now())))
  },
  'next-counter': (m) => {
    const id = text(m.id)
    return done(
      updateAccounts((list) =>
        existing(list, id).map((a) => (a.id === id ? { ...need<Account>(a.kind === 'hotp', a), counter: (a.counter ?? 0) + 1, updatedAt: Date.now() } : a)),
      ),
    )
  },
  trash: (m) => {
    const list = ids(m.ids)
    return done(updateAccounts((l) => trash(l, list, Date.now())))
  },
  restore: async (m) => {
    const list = ids(m.ids)
    let refused: string[] = []
    await updateAccounts((l) => {
      const r = restore(l, list, Date.now())
      refused = r.refused
      return r.list
    })
    return { refused }
  },
  // Only the accounts the confirmation showed, and only if they are still trashed.
  'empty-trash': (m) => {
    const list = ids(m.ids)
    return done(updateAccounts((l) => l.filter((a) => !(a.trashedAt !== undefined && list.includes(a.id)))))
  },
  settings: () => getSettings(),
  'set-settings': (m) => setSettings(obj(m.patch) as Partial<Settings>),
  clock: () => clockOffset(),
  history: () => readHistory(),
  'record-copy': async (m) => {
    const [id, url] = [text(m.accountId), text(m.url)]
    await recordUse(id, url, 'copy')
    await markUsed(id).catch((e) => {
      if (!(e instanceof LockedError)) throw e
    })
    return null
  },
  trust: (m) => done(trustSite(text(m.accountId), text(m.url))),
  fill: (m) => {
    const [accountId, tabId] = [text(m.accountId), need<number>(Number.isInteger(m.tabId), m.tabId)]
    const once = m.once === undefined ? undefined : text(m.once)
    return fill({ target: { tabId }, source: 'list', accountId, once })
  },
  'park-fill': (m) => {
    const [accountId, tabId, url] = [text(m.accountId), need<number>(Number.isInteger(m.tabId), m.tabId), text(m.url)]
    return done(parkFill(m.once === undefined ? { accountId, tabId, url } : { accountId, tabId, url, once: text(m.once) }))
  },
  'run-pending-fill': () => runPendingFill(),
  'drop-pending-fill': () => done(dropPendingFill()),
  'schedule-clear': (m) => done(scheduleClear(need<string>(typeof m.hash === 'string' && /^[0-9a-f]{64}$/.test(m.hash), m.hash))),
  'get-chip-confirm': (m) => getChipConfirm(text(m.parkId)),
  'confirm-chip-fill': (m) => confirmChipFill(text(m.parkId)),
  'cancel-chip-fill': (m) => cancelChipFill(text(m.parkId)),
  'remember-chip-site': (m) => rememberChipSite(need<number>(Number.isInteger(m.tabId), m.tabId), text(m.accountId)),
  capture: (m) => done(captureTab(text(m.token))),
  'open-task': (m) => done(openTaskWindow(need<Task>(TASKS.includes(m.task as Task), m.task))),
  'current-tab': async () => {
    const tab = await activeTab()
    return tab?.id === undefined ? null : { tabId: tab.id, windowId: tab.windowId, url: tab.url ?? null }
  },
}

export const isExtensionPage = (sender: chrome.runtime.MessageSender): boolean =>
  sender.id === chrome.runtime.id && typeof sender.url === 'string' && sender.url.startsWith(chrome.runtime.getURL(''))

// Anything not from this extension's own pages gets no reply at all.
export async function handleRequest(msg: unknown, sender: chrome.runtime.MessageSender): Promise<Response | undefined> {
  if (!isExtensionPage(sender)) return undefined
  if (!known(msg)) return { ok: false, error: 'bad-request' }
  try {
    return { ok: true, value: await handlers[msg.t](msg) }
  } catch (e) {
    return { ok: false, error: e instanceof BadRequest ? 'bad-request' : e instanceof Error ? e.name : 'Error' }
  }
}

const known = (msg: unknown): msg is Msg & { t: Request['t'] } =>
  isObject(msg) && typeof msg.t === 'string' && Object.hasOwn(handlers, msg.t)

// Unknown types get no reply so the offscreen document and other listeners can answer them.
export function installRouter(): void {
  chrome.runtime.onMessage.addListener((msg, sender, reply) => {
    if (!isExtensionPage(sender) || !known(msg)) return false
    void handleRequest(msg, sender).then(reply)
    return true
  })
}
