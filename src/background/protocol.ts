import type { AccountPatch } from '../accounts/ops'
import { b64, unb64 } from '../crypto/aead'
import type { Account, AccountDraft } from '../otp/account'
import type { Settings } from '../settings'
import type { LockTiming } from '../vault/autolock'
import type { ChipConfirm, FillOutcome } from './chip'
import type { FillResult } from './fill'
import type { History } from './history'
import type { Task } from './open-mode'

// Chrome serializes messages as JSON, so secrets travel as base64.
export type WireAccount = Omit<Account, 'secret'> & { secret: string }
export type WireDraft = Omit<AccountDraft, 'secret'> & { secret: string }

export type ViewState = { hasVault: boolean; locked: boolean; hasRecoveryCode: boolean; lockTiming: LockTiming }
export type AddResult = { added: number; duplicates: number }

export type Replies = {
  state: ViewState
  setup: null
  unlock: null
  'unlock-recovery': null
  lock: null
  'change-password': null
  'commit-recovery': null
  'set-lock-timing': null
  accounts: WireAccount[]
  add: AddResult
  'issue-one-time-key': string
  'add-with-one-time-key': AddResult
  edit: null
  pin: null
  'next-counter': null
  trash: null
  restore: { refused: string[] }
  'empty-trash': null
  settings: Settings
  'set-settings': Settings
  clock: number
  history: History
  'record-copy': null
  trust: null
  fill: FillResult
  'park-fill': null
  'run-pending-fill': FillResult | null
  'drop-pending-fill': null
  'schedule-clear': null
  'get-chip-confirm': ChipConfirm | null
  'confirm-chip-fill': FillOutcome
  'cancel-chip-fill': null
  'remember-chip-site': boolean
  capture: null
  'open-task': null
  'current-tab': { tabId: number; windowId: number; url: string | null } | null
}

export type Request =
  | { t: 'state' | 'lock' | 'accounts' | 'issue-one-time-key' | 'settings' | 'clock' | 'history' | 'current-tab' | 'run-pending-fill' | 'drop-pending-fill' }
  | { t: 'setup' | 'unlock' | 'change-password'; password: string }
  | { t: 'unlock-recovery' | 'commit-recovery'; code: string }
  | { t: 'set-lock-timing'; timing: LockTiming }
  | { t: 'add'; drafts: WireDraft[] }
  | { t: 'add-with-one-time-key'; token: string; drafts: WireDraft[] }
  | { t: 'edit'; id: string; patch: AccountPatch }
  | { t: 'pin'; ids: string[]; pinned: boolean }
  | { t: 'next-counter'; id: string }
  | { t: 'trash' | 'restore' | 'empty-trash'; ids: string[] }
  | { t: 'set-settings'; patch: Partial<Settings> }
  | { t: 'record-copy' | 'trust'; accountId: string; url: string }
  // once: the exact host the user chose to fill once although it is not saved for the account.
  | { t: 'fill'; accountId: string; tabId: number; once?: string }
  // Parked before a site-access prompt; runs once when access arrives, for the same tab, address and document, within 2 minutes.
  | { t: 'park-fill'; accountId: string; tabId: number; url: string; once?: string }
  // The view hashes what it copied; the code itself never reaches the background.
  | { t: 'schedule-clear'; hash: string }
  | { t: 'capture'; token: string }
  | { t: 'open-task'; task: Task }
  // The extension window that confirms a chip pick: ids and names only, single use.
  | { t: 'get-chip-confirm' | 'confirm-chip-fill' | 'cancel-chip-fill'; parkId: string }
  | { t: 'remember-chip-site'; tabId: number; accountId: string }

export type Reply<T extends Request['t']> = Replies[T]
export type Response<V = unknown> = { ok: true; value: V } | { ok: false; error: string }

export const toWire = (a: Account): WireAccount => ({ ...a, secret: b64(a.secret) })
export const fromWire = (a: WireAccount): Account => ({ ...a, secret: unb64(a.secret) })
export const draftToWire = (d: AccountDraft): WireDraft => ({ ...d, secret: b64(d.secret) })

export type ViewEvent = { t: 'changed'; what: 'vault' | 'settings' | 'history' | 'clock' | 'tab' }

// A view reconnecting after the worker restarted uses VIEW_RECONNECT: it re-checks the deadline but is not activity.
export const VIEW = 'view'
export const VIEW_RECONNECT = 'view-reconnect'
