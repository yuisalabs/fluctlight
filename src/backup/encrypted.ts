import { b64, encrypt, importAesKey, randomBytes, unb64 } from '../crypto/aead'
import { KDF_DEFAULT, passwordKey, type Argon2Cost } from '../crypto/kdf'
import { attempt, draftOf, isObject, str } from '../import/common'
import { FileFailure, registerReader } from '../import/registry'
import { gcmOpen, unlock, utf8 } from '../import/unlock'
import type { Account, AccountDraft } from '../otp/account'
import { MIN_PASSWORD_LENGTH, passwordLongEnough } from '../vault/password'

export const BACKUP_FORMAT = 'xthenticator-backup'
const CAPS = { m: [8, 2 ** 20], t: [1, 64], p: [1, 16] } as const

export class BackupPasswordError extends Error {
  override name = 'BackupPasswordError'
}

export async function exportEncrypted(accounts: Account[], password: string, cost: Argon2Cost = KDF_DEFAULT): Promise<string> {
  if (!passwordLongEnough(password)) throw new BackupPasswordError(`Backup password needs at least ${MIN_PASSWORD_LENGTH} characters`)
  const live = accounts
    .filter((a) => a.trashedAt === undefined)
    .map(({ id: _id, trashedAt: _t, secret, ...rest }) => ({ ...rest, secret: b64(secret) }))
  const salt = randomBytes(16)
  const key = await importAesKey(await passwordKey(password, salt, cost))
  const { iv, data } = await encrypt(key, utf8(JSON.stringify(live)))
  return JSON.stringify({ format: BACKUP_FORMAT, version: 1, kdf: 'argon2id', ...cost, salt: b64(salt), iv: b64(iv), data: b64(data) })
}

export function backupFileName(now: Date): string {
  const p = (n: number) => String(n).padStart(2, '0')
  return `xthenticator-backup-${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}.json`
}

const bytesField = (v: unknown, min: number, exact?: number): Uint8Array => {
  try {
    const b = unb64(v as string)
    if (typeof v === 'string' && b.length >= min && (exact === undefined || b.length === exact)) return b
  } catch {}
  throw new FileFailure('corrupt')
}

function toDraft(v: unknown): AccountDraft {
  const o = isObject(v) ? v : {}
  const draft = draftOf({
    kind: o.kind as AccountDraft['kind'],
    issuer: str(o.issuer),
    name: str(o.name),
    secret: bytesField(o.secret, 1),
    hash: o.hash as AccountDraft['hash'],
    digits: o.digits as number,
    period: o.period as number,
    counter: o.counter as number,
    group: str(o.group),
    note: str(o.note),
    pinned: o.pinned === true,
    sites: Array.isArray(o.sites) ? o.sites.filter((s): s is string => typeof s === 'string') : undefined,
  })
  if (typeof o.lastUsedAt === 'number') draft.lastUsedAt = o.lastUsedAt
  return draft
}

registerReader({
  app: 'xthenticator',
  match: ({ json }) => isObject(json) && json.format === BACKUP_FORMAT,
  read: async (f, ask) => {
    const j = f.json as Record<string, unknown>
    if (j.version !== 1 || j.kdf !== 'argon2id') throw new FileFailure('corrupt')
    const { m, t, p } = j as Record<'m' | 't' | 'p', number>
    if (![m, t, p].every(Number.isInteger)) throw new FileFailure('corrupt')
    const salt = bytesField(j.salt, 8)
    const iv = bytesField(j.iv, 12, 12)
    const data = bytesField(j.data, 16)
    const inRange = (k: 'm' | 't' | 'p', n: number) => n >= CAPS[k][0] && n <= CAPS[k][1]
    if (!inRange('m', m) || !inRange('t', t) || !inRange('p', p) || m < 8 * p) throw new FileFailure('too-expensive')

    const plain = await unlock(ask, async (password) =>
      gcmOpen(await passwordKey(password, salt, { m, t, p }), iv, data),
    )
    let list: unknown
    try {
      list = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(plain))
    } catch {
      throw new FileFailure('corrupt')
    }
    if (!Array.isArray(list)) throw new FileFailure('corrupt')
    return list.map((a) => attempt(() => toDraft(a)))
  },
})
