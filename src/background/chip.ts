import { normalizeSites } from '../accounts/sites'
import { isObject } from '../import/common'
import type { Account } from '../otp/account'
import { hostOf } from '../sites/domain'
import { chipAccounts } from '../sites/match'
import { LockedError, isLocked } from '../vault/session'
import { updateAccounts } from '../vault/store'
import { AccountMissingError, LookalikeError, fill, liveAccounts } from './fill'
import { openWindow } from './open-mode'
import type { Response } from './protocol'

const REMEMBER_WINDOW = 2 * 60_000

export type ChipAccount = { id: string; issuer: string; name: string }
export type ChipList = { locked: true } | { locked: false; matches: ChipAccount[]; others: ChipAccount[] | null }
export type ChipFillResult = 'filled' | 'locked' | 'not-found' | 'lookalike' | 'failed'

export type ChipReplies = {
  'chip-list': ChipList
  'chip-fill': ChipFillResult
  'chip-remember': boolean
  'chip-open': null
}
export type ChipRequest = { t: 'chip-list' | 'chip-open' } | { t: 'chip-fill' | 'chip-remember'; id: string }

type Sender = chrome.runtime.MessageSender & { tab: chrome.tabs.Tab & { id: number }; frameId: number; url: string }
type LastChipFill = { tabId: number; host: string; id: string; at: number }

// Only this extension's content script running in a tab; extension pages and other extensions are not chip senders.
export const isContentScript = (s: chrome.runtime.MessageSender): s is Sender =>
  s.id === chrome.runtime.id &&
  typeof s.tab?.id === 'number' &&
  typeof s.frameId === 'number' &&
  typeof s.url === 'string' &&
  !s.url.startsWith(chrome.runtime.getURL(''))

// Spec 16.6: ids and names only, never secrets, codes, sites, notes, groups or history.
const item = (a: Account): ChipAccount => ({ id: a.id, issuer: a.issuer, name: a.name })

async function list(s: Sender): Promise<ChipList> {
  if (await isLocked()) return { locked: true }
  const { matches, others } = chipAccounts(await liveAccounts(), s.url)
  return { locked: false, matches: matches.map(item), others: others && [...others].sort((x, y) => x.issuer.localeCompare(y.issuer)).map(item) }
}

// The address comes from the sender record and the fill goes only into the sending document.
async function chipFill(s: Sender, id: string): Promise<ChipFillResult> {
  try {
    await fill({ target: { tabId: s.tab.id, frameId: s.frameId, documentId: s.documentId }, source: 'chip', accountId: id, expectUrl: s.url })
  } catch (e) {
    return e instanceof LockedError ? 'locked' : e instanceof AccountMissingError ? 'not-found' : e instanceof LookalikeError ? 'lookalike' : 'failed'
  }
  const host = hostOf(s.url)
  if (s.frameId === 0 && host) await chrome.storage.session.set({ chipFill: { tabId: s.tab.id, host, id, at: Date.now() } satisfies LastChipFill })
  return 'filled'
}

// Agreed only within 2 minutes of a chip fill of this exact tab, host and account, in a top-level frame.
async function remember(s: Sender, id: string): Promise<boolean> {
  const last = (await chrome.storage.session.get('chipFill')).chipFill as LastChipFill | undefined
  const host = hostOf(s.url)
  if (s.frameId !== 0 || !last || !host || last.tabId !== s.tab.id || last.host !== host || last.id !== id || Date.now() - last.at > REMEMBER_WINDOW)
    return false
  await chrome.storage.session.remove('chipFill')
  await updateAccounts((l) => l.map((a) => (a.id === id ? { ...a, sites: normalizeSites([...a.sites, host]), updatedAt: Date.now() } : a)))
  return true
}

const handlers: { [K in keyof ChipReplies]: (s: Sender, id: string) => Promise<ChipReplies[K]> } = {
  'chip-list': (s) => list(s),
  'chip-fill': chipFill,
  'chip-remember': remember,
  'chip-open': async () => (await openWindow(), null),
}
const needsId = (t: string) => t === 'chip-fill' || t === 'chip-remember'

export async function handleChip(msg: unknown, sender: chrome.runtime.MessageSender): Promise<Response | undefined> {
  if (!isContentScript(sender) || !isObject(msg) || typeof msg.t !== 'string' || !Object.hasOwn(handlers, msg.t)) return undefined
  const t = msg.t as keyof ChipReplies
  if (needsId(t) && (typeof msg.id !== 'string' || !msg.id)) return { ok: false, error: 'bad-request' }
  try {
    return { ok: true, value: await handlers[t](sender, needsId(t) ? (msg.id as string) : '') }
  } catch {
    return { ok: false, error: 'failed' }
  }
}

export function installChip(): void {
  chrome.runtime.onMessage.addListener((msg, sender, reply) => {
    if (!isContentScript(sender) || !isObject(msg) || typeof msg.t !== 'string' || !Object.hasOwn(handlers, msg.t)) return false
    handleChip(msg, sender).then(reply)
    return true
  })
}
