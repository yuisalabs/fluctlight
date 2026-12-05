import { parseOtpUri } from '../otp/uri'
import { Bad, attempt, draftOf, hashOf, isObject, num, str } from './common'
import { FileFailure, registerReader } from './registry'

const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : [])
const truthy = (v: unknown) => v === true || v === 'true'
const withKind = (type: string | undefined, allowed: string[]) => {
  const t = type?.toUpperCase() ?? 'TOTP'
  if (!allowed.includes(t)) throw new Bad('unsupported')
  return t
}

registerReader({
  app: 'andOTP',
  match: ({ json }) => Array.isArray(json) && json.length > 0 && json.every((e) => isObject(e) && 'secret' in e && 'label' in e),
  read: ({ json }) =>
    (json as Record<string, unknown>[]).map((e) =>
      attempt(() => {
        const type = withKind(str(e.type), ['TOTP', 'HOTP', 'STEAM'])
        if (type === 'HOTP' && e.counter === undefined) throw new Bad('bad-field')
        return draftOf({
          kind: type === 'HOTP' ? 'hotp' : type === 'STEAM' ? 'steam' : 'totp',
          issuer: str(e.issuer),
          name: str(e.label),
          secret: str(e.secret) ?? '',
          hash: hashOf(e.algorithm),
          digits: num(e.digits, 6),
          period: num(e.period, 30),
          counter: num(e.counter, 0),
          group: str(list(e.tags)[0]),
        })
      }),
    ),
})

registerReader({
  app: 'Raivo OTP',
  match: ({ json }) => Array.isArray(json) && json.length > 0 && json.every((e) => isObject(e) && 'account' in e && 'kind' in e && 'secret' in e),
  read: ({ json }) =>
    (json as Record<string, unknown>[]).map((e) =>
      attempt(() => {
        const kind = withKind(str(e.kind), ['TOTP', 'HOTP'])
        return draftOf({
          kind: kind === 'HOTP' ? 'hotp' : 'totp',
          issuer: str(e.issuer),
          name: str(e.account),
          secret: str(e.secret) ?? '',
          hash: hashOf(e.algorithm),
          digits: num(e.digits, 6),
          period: num(e.timer, 30),
          counter: num(e.counter, 0),
          pinned: truthy(e.pinned),
        })
      }),
    ),
})

// Raivo only exports a zip archive; the JSON must be taken out of it first.
registerReader({
  app: 'Raivo OTP',
  match: ({ bytes }) => bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 3 && bytes[3] === 4 && /raivo/i.test(String.fromCharCode(...bytes.subarray(0, 128))),
  read: () => {
    throw new FileFailure('needs-unencrypted-export', 'Raivo OTP')
  },
})

const linkOf = (e: Record<string, unknown>) => Object.values(e).find((v): v is string => typeof v === 'string' && /^otpauth:\/\//i.test(v))

registerReader({
  app: 'Authy',
  match: ({ json }) => Array.isArray(json) && json.length > 0 && json.every((e) => isObject(e) && linkOf(e) !== undefined),
  read: ({ json }) =>
    (json as Record<string, unknown>[]).map((e) =>
      attempt(() => {
        const d = parseOtpUri(linkOf(e)!)
        if (!d.issuer && !d.name) d.name = str(e.name) ?? ''
        return d
      }),
    ),
})

registerReader({
  app: 'Proton Authenticator',
  match: ({ json }) => isObject(json) && typeof json.salt === 'string' && typeof json.content === 'string' && json.entries === undefined,
  read: () => {
    throw new FileFailure('needs-unencrypted-export', 'Proton Authenticator')
  },
})

registerReader({
  app: 'Proton Authenticator',
  match: ({ json }) =>
    isObject(json) && typeof json.version === 'number' && Array.isArray(json.entries) && json.entries.every((e) => isObject(e) && isObject(e.content)),
  read: ({ json }) =>
    list((json as { entries: unknown }).entries).map((e) =>
      attempt(() => {
        const { content, note } = e as { content: Record<string, unknown>; note?: unknown }
        const uri = str(content.uri) ?? ''
        const steam = /^steam:\/\/([^/?#]+)/i.exec(uri)
        const d = steam
          ? draftOf({ kind: 'steam', issuer: 'Steam', name: str(content.name), secret: decodeURIComponent(steam[1]) })
          : parseOtpUri(uri)
        if (!d.issuer && !d.name) d.name = str(content.name) ?? ''
        if (str(note)) d.note = str(note)
        return d
      }),
    ),
})
