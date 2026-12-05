import { normalizeSites } from '../accounts/sites'
import { isObject } from '../import/common'
import type { Account } from '../otp/account'
import { hostOf } from '../sites/domain'
import { chipAccounts } from '../sites/match'
import { LockedError, isLocked, serial } from '../vault/session'
import { updateAccounts } from '../vault/store'
import { AccountMissingError, LookalikeError, checkPage, fill, liveAccounts, samePage, type FillTarget } from './fill'
import { openConfirmWindow, openWindow } from './open-mode'
import type { Response } from './protocol'

const REMEMBER_WINDOW = 2 * 60_000
const CONFIRM_WINDOW = 2 * 60_000

export type ChipAccount = { id: string; issuer: string; name: string }
export type ChipList = { locked: true } | { locked: false; matches: ChipAccount[]; others: ChipAccount[] | null }
export type FillOutcome = 'filled' | 'locked' | 'not-found' | 'lookalike' | 'failed'
export type ChipFillResult = FillOutcome | 'needs-confirm'
// tabId and accountId go only to the extension window, which needs them for the remember-site question.
export type ChipConfirm = { host: string; issuer: string; name: string; topLevel: boolean; tabId: number; accountId: string }

export type ChipReplies = {
  'chip-list': ChipList
  'chip-fill': ChipFillResult
  'chip-open': null
}
export type ChipRequest = { t: 'chip-list' | 'chip-open' } | { t: 'chip-fill'; id: string }

type Sender = chrome.runtime.MessageSender & { tab: chrome.tabs.Tab & { id: number }; frameId: number; url: string }
type Parked = { parkId: string; tabId: number; frameId: number; documentId?: string; url: string; tabUrl: string; accountId: string; expiresAt: number }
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

const outcome = (e: unknown): FillOutcome =>
  e instanceof LockedError ? 'locked' : e instanceof AccountMissingError ? 'not-found' : e instanceof LookalikeError ? 'lookalike' : 'failed'

// The address comes from the sender record and the fill goes only into the sending document.
async function runFill(target: FillTarget, url: string, id: string): Promise<FillOutcome> {
  try {
    await fill({ target, source: 'chip', accountId: id, expectUrl: url })
    return 'filled'
  } catch (e) {
    return outcome(e)
  }
}

// An account the panel listed under "other accounts" is never filled straight from the page: a page that hides or overlays
// the panel could harvest its code with a decoy click. It is parked and filled only when the user confirms in an extension window.
async function park(s: Sender, accountId: string): Promise<ChipFillResult> {
  checkPage(s.url)
  const parked: Parked = {
    parkId: crypto.randomUUID(),
    tabId: s.tab.id,
    frameId: s.frameId,
    documentId: s.documentId,
    url: s.url,
    tabUrl: s.tab.url ?? '',
    accountId,
    expiresAt: Date.now() + CONFIRM_WINDOW,
  }
  await chrome.storage.session.set({ chipConfirm: parked })
  try {
    await openConfirmWindow(parked.parkId)
  } catch {
    await chrome.storage.session.remove('chipConfirm')
    return 'failed'
  }
  return 'needs-confirm'
}

async function chipFill(s: Sender, id: string): Promise<ChipFillResult> {
  try {
    const accounts = await liveAccounts()
    if (!accounts.some((a) => a.id === id)) return 'not-found'
    if (!chipAccounts(accounts, s.url).matches.some((a) => a.id === id)) return await park(s, id)
  } catch (e) {
    return outcome(e)
  }
  return runFill({ tabId: s.tab.id, frameId: s.frameId, documentId: s.documentId }, s.url, id)
}

const parkedNow = async (parkId: string): Promise<Parked | undefined> => {
  const p = (await chrome.storage.session.get('chipConfirm')).chipConfirm as Parked | undefined
  return p && p.parkId === parkId && p.expiresAt > Date.now() ? p : undefined
}

export async function getChipConfirm(parkId: string): Promise<ChipConfirm | null> {
  const p = await parkedNow(parkId)
  const a = p && (await liveAccounts()).find((x) => x.id === p.accountId)
  return p && a ? { host: hostOf(p.url) ?? '', issuer: a.issuer, name: a.name, topLevel: p.frameId === 0, tabId: p.tabId, accountId: a.id } : null
}

export const cancelChipFill = (parkId: string): Promise<null> =>
  serial(async () => {
    if (await parkedNow(parkId)) await chrome.storage.session.remove('chipConfirm')
    return null
  })

// Single use: the record is taken before anything runs. The tab must still show the page the pick came from.
export async function confirmChipFill(parkId: string): Promise<FillOutcome> {
  const p = await serial(async () => {
    const found = await parkedNow(parkId)
    if (found) await chrome.storage.session.remove('chipConfirm')
    return found
  })
  if (!p) return 'failed'
  const tab = await chrome.tabs.get(p.tabId).catch(() => null)
  if (!tab?.url || !samePage(tab.url, p.tabUrl)) return 'failed'
  const result = await runFill({ tabId: p.tabId, frameId: p.frameId, documentId: p.documentId }, p.url, p.accountId)
  const host = hostOf(p.url)
  if (result === 'filled' && p.frameId === 0 && host)
    await chrome.storage.session.set({ chipFill: { tabId: p.tabId, host, id: p.accountId, at: Date.now() } satisfies LastChipFill })
  return result
}

// Agreed only within 2 minutes of a confirmed chip fill of this exact tab, host and account (top frame only, by construction).
export async function rememberChipSite(tabId: number, id: string): Promise<boolean> {
  const last = (await chrome.storage.session.get('chipFill')).chipFill as LastChipFill | undefined
  const tab = await chrome.tabs.get(tabId).catch(() => null)
  const host = tab?.url ? hostOf(tab.url) : null
  if (!last || !host || last.tabId !== tabId || last.host !== host || last.id !== id || Date.now() - last.at > REMEMBER_WINDOW) return false
  await chrome.storage.session.remove('chipFill')
  await updateAccounts((l) => l.map((a) => (a.id === id ? { ...a, sites: normalizeSites([...a.sites, host]), updatedAt: Date.now() } : a)))
  return true
}

const handlers: { [K in keyof ChipReplies]: (s: Sender, id: string) => Promise<ChipReplies[K]> } = {
  'chip-list': (s) => list(s),
  'chip-fill': chipFill,
  'chip-open': async () => (await openWindow(), null),
}
const needsId = (t: string) => t === 'chip-fill'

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
