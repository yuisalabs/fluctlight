import type { Account, AccountDraft } from '../otp/account'
import { checkInt, normalizeGroup } from './validate'

export { AccountEditError } from './validate'

const TRASH_MS = 30 * 24 * 60 * 60 * 1000

const sameSecret = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((v, i) => v === b[i])
const isDup = (a: Account, b: { kind: string; secret: Uint8Array }) => a.kind === b.kind && sameSecret(a.secret, b.secret)
const active = (a: Account) => a.trashedAt === undefined

export function addDrafts(list: Account[], drafts: AccountDraft[], now: number) {
  const added: Account[] = []
  let duplicates = 0
  for (const d of drafts) {
    if ([...list, ...added].some((a) => active(a) && isDup(a, d))) {
      duplicates++
      continue
    }
    added.push({
      ...d,
      issuer: d.issuer.trim(),
      name: d.name.trim(),
      group: normalizeGroup(d.group),
      note: d.note ?? '',
      sites: d.sites ?? [],
      id: crypto.randomUUID(),
      pinned: d.pinned ?? false,
      createdAt: now,
      updatedAt: now,
    })
  }
  return { list: [...list, ...added], added, duplicates }
}

export type AccountPatch = Partial<
  Pick<Account, 'issuer' | 'name' | 'digits' | 'period' | 'counter' | 'group' | 'note' | 'pinned' | 'sites'>
>

export function editAccount(list: Account[], id: string, patch: AccountPatch, now: number): Account[] {
  const next: AccountPatch = { ...patch }
  if (patch.issuer !== undefined) next.issuer = patch.issuer.trim()
  if (patch.name !== undefined) next.name = patch.name.trim()
  if ('group' in patch) next.group = normalizeGroup(patch.group)
  if (patch.digits !== undefined) checkInt('digits', patch.digits, 6, 10)
  if (patch.period !== undefined) checkInt('period', patch.period, 1, 3600)
  if (patch.counter !== undefined) checkInt('counter', patch.counter, 0)
  return list.map((a) => (a.id === id ? { ...a, ...next, updatedAt: now } : a))
}

const touch = (list: Account[], ids: string[], now: number, change: Partial<Account>) =>
  list.map((a) => (ids.includes(a.id) ? { ...a, ...change, updatedAt: now } : a))

export function trash(list: Account[], ids: string[], now: number): Account[] {
  return list.map((a) => (ids.includes(a.id) && active(a) ? { ...a, trashedAt: now, updatedAt: now } : a))
}

export function restore(list: Account[], ids: string[], now: number) {
  const refused: string[] = []
  let out = list
  for (const id of ids) {
    const t = out.find((a) => a.id === id && !active(a))
    if (!t) continue
    if (out.some((a) => active(a) && isDup(a, t))) {
      refused.push(id)
      continue
    }
    out = out.map((a) => {
      if (a.id !== id) return a
      const { trashedAt: _, ...rest } = a
      return { ...rest, updatedAt: now }
    })
  }
  return { list: out, refused }
}

export function purgeExpired(list: Account[], now: number): Account[] {
  return list.filter((a) => a.trashedAt === undefined || now - a.trashedAt < TRASH_MS)
}

export const setPinned = (list: Account[], ids: string[], pinned: boolean, now: number) =>
  touch(list, ids, now, { pinned })

export function setGroup(list: Account[], ids: string[], group: string | undefined, now: number): Account[] {
  return touch(list, ids, now, { group: normalizeGroup(group) })
}
