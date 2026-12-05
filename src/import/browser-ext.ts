import { OtpInputError } from '../otp/account'
import { hexDecode } from '../otp/base32'
import { Bad, attempt, draftOf, hashOf, isObject, num, str } from './common'
import { FileFailure, registerReader } from './registry'

const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : [])

registerReader({
  app: 'Steam Desktop Authenticator',
  match: ({ json }) =>
    isObject(json) && Array.isArray(json.entries) && ('first_run' in json || json.entries.every((e) => isObject(e) && typeof e.filename === 'string')),
  read: () => {
    throw new FileFailure('manifest-file', 'Steam Desktop Authenticator')
  },
})

registerReader({
  app: 'Steam Desktop Authenticator',
  match: ({ name, text, json }) => json === undefined && /\.mafile$/i.test(name) && /^[A-Za-z0-9+/=\s]{16,}$/.test(text),
  read: () => {
    throw new FileFailure('needs-unencrypted-export', 'Steam Desktop Authenticator')
  },
})

registerReader({
  app: 'Steam Desktop Authenticator',
  match: ({ json }) => isObject(json) && typeof json.shared_secret === 'string',
  read: ({ json }) => {
    const f = json as Record<string, unknown>
    return [attempt(() => draftOf({ kind: 'steam', issuer: 'Steam', name: str(f.account_name), secret: `stm-${f.shared_secret}` }))]
  },
})

const EXT_TYPES = ['', 'totp', 'hotp', 'battle', 'steam', 'hex', 'hhex']
const EXT_HASHES = ['', 'SHA1', 'SHA256', 'SHA512']

registerReader({
  app: 'Authenticator',
  match: ({ json }) => {
    if (!isObject(json) || 'format' in json || isObject(json.key)) return false
    const values = Object.values(json)
    return values.length > 0 && values.every(isObject) && values.some((v) => typeof (v as Record<string, unknown>).secret === 'string')
  },
  read: ({ json }) => {
    const items = (Object.values(json as object) as Record<string, unknown>[])
      .map((e, i) => ({ e, i }))
      .sort((a, b) => num(a.e.index, Infinity) - num(b.e.index, Infinity) || a.i - b.i)
    return items.map(({ e }) =>
      attempt(() => {
        const rawType = String(e.type ?? 'totp')
        const type = EXT_TYPES[Number(rawType)] || rawType.toLowerCase()
        const secret = str(e.secret)
        if (e.encrypted === true || !secret) throw new Bad('unsupported')
        if (!EXT_TYPES.includes(type)) throw new Bad('unsupported')
        const rawAlgo = e.algorithm === undefined ? undefined : String(e.algorithm)
        const hash = hashOf(rawAlgo !== undefined && /^\d+$/.test(rawAlgo) ? EXT_HASHES[Number(rawAlgo)] || rawAlgo : rawAlgo)
        const hex = type === 'hex' || type === 'hhex'
        const fields = {
          issuer: str(e.issuer),
          name: str(e.account),
          secret: hex ? hexDecode(secret) : secret,
          hash,
          digits: num(e.digits, 6),
          period: num(e.period, 30),
          counter: num(e.counter, 0),
          pinned: e.pinned === true,
        }
        if (type === 'steam' || type === 'battle') return draftOf({ ...fields, kind: type })
        return draftOf({ ...fields, kind: type === 'hotp' || type === 'hhex' ? 'hotp' : 'totp' })
      }),
    )
  },
})

registerReader({
  app: '2FA Authenticator',
  match: ({ json }) => isObject(json) && typeof json.version === 'string' && Array.isArray(json.accounts) && !('format' in json),
  read: ({ json }) =>
    list((json as { accounts: unknown }).accounts).map((a) =>
      attempt(() => {
        if (!isObject(a)) throw new OtpInputError('Bad entry')
        return draftOf({
          kind: a.type === 'steam' ? 'steam' : 'totp',
          issuer: str(a.issuer),
          name: str(a.name),
          secret: str(a.secret) ?? '',
          hash: hashOf(a.algorithm),
          digits: num(a.digits, 6),
          period: num(a.period, 30),
          group: str(a.group),
          pinned: a.pinned === true,
          sites: list(a.sites).filter((s): s is string => typeof s === 'string'),
        })
      }),
    ),
})
