import type { Account } from '../otp/account'
import { generateCode } from '../otp/codes'
import { getSettings } from '../settings'
import { covers, hostOf } from '../sites/domain'
import { lookalikeRisk } from '../sites/lookalike'
import { chooseAccount } from '../sites/match'
import { LockedError, isLocked } from '../vault/session'
import { readAccounts, updateAccounts } from '../vault/store'
import { clockOffset } from './clock'
import { hashText, scheduleClear } from './clipboard'
import { filledHosts, hostUsage, markUsed, readHistory, recordUse, trustedFor, type History } from './history'
import { pageAction, type PageArgs, type PageOutcome, type ProbeResult } from './page-action'

class Named extends Error {
  constructor() {
    super()
    this.name = new.target.name
  }
}
export class RestrictedPageError extends Named {}
export class InsecurePageError extends Named {}
export class SiteAccessError extends Named {}
export class TabChangedError extends Named {}
export class SiteMismatchError extends Named {}
export class LookalikeError extends Named {}
export class AccountMissingError extends Named {}
export class NoChoiceError extends Named {}

export type FillSource = 'list' | 'command' | 'menu' | 'chip'
export type FillResult = 'filled' | 'copied' | 'shown'
export type FillTarget = { tabId: number; frameId?: number; documentId?: string }
// expectUrl: for the chip, the sender's frame address; the pinned document must still be that page (Firefox has no document ids).
export type FillRequest = { target: FillTarget; source: FillSource; accountId?: string; once?: string; expectUrl?: string }

type Pinned = { tabId: number; frameId: number; documentId?: string; url: string; token: string }

const STORES = /^https:\/\/(chromewebstore\.google\.com|chrome\.google\.com\/webstore|addons\.mozilla\.org)(\/|$)/
const LOOPBACK = ['localhost', '127.0.0.1']

// Codes go only to HTTPS pages or loopback HTTP (spec 15.1); anything without such an address is not a page we fill.
export function checkPage(url: string | undefined): void {
  let u: URL
  try {
    u = new URL(url ?? '')
  } catch {
    throw new RestrictedPageError()
  }
  if (STORES.test(u.href)) throw new RestrictedPageError()
  if (u.protocol === 'https:' || (u.protocol === 'http:' && LOOPBACK.includes(u.hostname))) return
  throw u.protocol === 'http:' ? new InsecurePageError() : new RestrictedPageError()
}

// Without host access the browser hides the tab address, so a refused probe is told apart by the browser's reason.
const accessDenied = (e: unknown) => /permission|cannot access contents/i.test(e instanceof Error ? e.message : String(e))

async function inject<T>(
  target: chrome.scripting.InjectionTarget,
  args: PageArgs,
  onFail: (e: unknown) => Error,
): Promise<{ frameId: number; documentId?: string; result: T }[]> {
  try {
    const results = await chrome.scripting.executeScript({ target, func: pageAction, args: [args] })
    return results as unknown as { frameId: number; documentId?: string; result: T }[]
  } catch (e) {
    throw onFail(e)
  }
}

export const samePage = (a: string, b: string): boolean => {
  try {
    const [x, y] = [new URL(a), new URL(b)]
    return x.origin === y.origin && x.pathname === y.pathname
  } catch {
    return false
  }
}

export const codeLength = (a: Account): number => (a.kind === 'steam' ? 5 : a.kind === 'battle' ? 8 : a.digits)

const pinnedTarget = (p: Pinned): chrome.scripting.InjectionTarget =>
  p.documentId ? { tabId: p.tabId, documentIds: [p.documentId] } : { tabId: p.tabId, frameIds: [p.frameId] }

// Pins the target document and field before any code exists. The command lets only the frame that has focus answer;
// the list prefers the frame holding a focused code field, else the top frame.
async function pin(t: FillTarget, source: FillSource, digits: number | undefined, topKnown: boolean): Promise<Pinned> {
  const token = crypto.randomUUID()
  const target: chrome.scripting.InjectionTarget = t.documentId
    ? { tabId: t.tabId, documentIds: [t.documentId] }
    : t.frameId !== undefined
      ? { tabId: t.tabId, frameIds: [t.frameId] }
      : { tabId: t.tabId, allFrames: true }
  const probe: PageArgs = { mode: 'probe', token, focusOnly: source === 'command', digits }
  const fail = (e: unknown) => (topKnown || accessDenied(e) ? new SiteAccessError() : new RestrictedPageError())
  const answers = (await inject<ProbeResult | null>(target, probe, fail)).filter((r) => r.result)
  const hit = source === 'list' ? (answers.find((r) => r.result!.focused) ?? answers.find((r) => r.frameId === 0)) : answers[0]
  if (!hit) throw source === 'command' ? new NoChoiceError() : new TabChangedError()
  return { tabId: t.tabId, frameId: hit.frameId, documentId: hit.documentId, url: hit.result!.url, token }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const periodOf = (a: Account) => (a.kind === 'steam' || a.kind === 'battle' ? 30 : a.period)

// HOTP: the counter is saved first, then that counter's code is used. TOTP: wait for the next code when 2 s or less remain.
// HOTP codes do not expire, so they carry no expiry (executeScript serializes arguments as JSON, where Infinity becomes null).
export async function currentCode(a: Account): Promise<{ code: string; expiresAt?: number }> {
  if (a.kind === 'hotp') {
    const next = (await updateAccounts((l) => l.map((x) => (x.id === a.id ? { ...x, counter: (x.counter ?? 0) + 1, updatedAt: Date.now() } : x)))).find(
      (x) => x.id === a.id,
    )
    if (!next) throw new AccountMissingError()
    return { code: await generateCode(next, 0) }
  }
  const offset = await clockOffset()
  const ms = periodOf(a) * 1000
  let left = ms - ((Date.now() + offset) % ms)
  if (left <= 2000) {
    await sleep(left + 250)
    left = ms - ((Date.now() + offset) % ms)
  }
  return { code: await generateCode(a, Date.now() + offset), expiresAt: Date.now() + left }
}

export const liveAccounts = async (): Promise<Account[]> => (await readAccounts()).filter((a) => a.trashedAt === undefined)

export function isLookalike(urls: (string | undefined)[], a: Account, accounts: Account[], h: History): boolean {
  const ctx = { filledHosts: filledHosts(h, a.id), trusted: trustedFor(h, a.id), others: accounts }
  return [...new Set(urls)].some((u) => u && lookalikeRisk(u, a, ctx))
}

const bound = (a: Account, host: string | null) => !!host && a.sites.some((s) => covers(s.replace(/^\*\./, ''), host))

export async function recordFill(id: string, url: string, kind: 'fill' | 'copy'): Promise<void> {
  await recordUse(id, url, kind)
  await markUsed(id).catch((e) => {
    if (!(e instanceof LockedError)) throw e
  })
}

export function toasts(code: string): { copied: string; shown: string } {
  return { copied: chrome.i18n.getMessage('toastCopied'), shown: chrome.i18n.getMessage('toastShown', [code]) }
}

export async function fill(req: FillRequest): Promise<FillResult> {
  const { tabId } = req.target
  const known = (await chrome.tabs.get(tabId)).url
  if (known !== undefined) checkPage(known)
  if (await isLocked()) throw new LockedError()
  const accounts = await liveAccounts()
  const chosen = req.accountId ? accounts.find((a) => a.id === req.accountId) : undefined
  if (req.accountId && !chosen) throw new AccountMissingError()
  const p = await pin(req.target, req.source, chosen && codeLength(chosen), known !== undefined)
  checkPage(p.url)
  if (req.expectUrl !== undefined && !samePage(p.url, req.expectUrl)) throw new TabChangedError()
  // A tab whose address is hidden still exposes it to the probe once access exists; only the top frame can vouch for it.
  const top = known ?? (p.frameId === 0 ? p.url : undefined)
  if (top === undefined) throw new RestrictedPageError()
  checkPage(top)

  const history = await readHistory()
  const account = chosen ?? chooseAccount(accounts, p.url, hostUsage(history, p.url).fills)
  if (!account) throw new NoChoiceError()
  const host = hostOf(p.url)
  const isBound = bound(account, host)
  if ((await getSettings()).lookalikeWarning && isLookalike([p.url, top], account, accounts, history)) throw new LookalikeError()
  if (req.source === 'list' && account.sites.length && !isBound && req.once !== host) throw new SiteMismatchError()
  if ((req.source === 'command' || req.source === 'menu') && !isBound) throw new NoChoiceError()

  const { code } = await currentCode(account)
  if (await isLocked()) throw new LockedError()
  if (known !== undefined && (await chrome.tabs.get(tabId).catch(() => null))?.url !== known) throw new TabChangedError()
  const [r] = await inject<PageOutcome>(
    pinnedTarget(p),
    { mode: 'fill', token: p.token, code, autoSubmit: req.source !== 'chip' && isBound, ...toasts(code) },
    () => new TabChangedError(),
  )
  const outcome = r?.result
  if (outcome !== 'filled' && outcome !== 'copied' && outcome !== 'shown') throw new TabChangedError()
  if (outcome === 'filled') await recordFill(account.id, p.url, 'fill')
  if (outcome === 'copied') await scheduleClear(await hashText(code))
  return outcome
}
