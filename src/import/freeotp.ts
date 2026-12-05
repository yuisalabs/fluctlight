import { parseOtpUri } from '../otp/uri'
import { Bad, attempt, draftOf, hashOf, isObject, num, str } from './common'
import { FileFailure, registerReader, type Entry } from './registry'

const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : [])
const pick = (...v: (string | undefined)[]) => v.find((s) => s) ?? ''

export function tokenDraft(t: unknown) {
  if (!isObject(t)) throw new Bad('bad-field')
  const type = str(t.type)?.toUpperCase() ?? 'TOTP'
  if (type !== 'TOTP' && type !== 'HOTP') throw new Bad('unsupported')
  if (!Array.isArray(t.secret) || !t.secret.every((n) => typeof n === 'number')) throw new Bad('bad-field')
  const issuer = pick(str(t.issuerAlt), str(t.issuerExt), str(t.issuerInt))
  return draftOf({
    kind: type === 'HOTP' ? 'hotp' : issuer.toLowerCase() === 'steam' ? 'steam' : 'totp',
    issuer,
    name: pick(str(t.labelAlt), str(t.label)),
    secret: Uint8Array.from(t.secret as number[], (n) => n & 255),
    hash: hashOf(t.algo),
    digits: num(t.digits, 6),
    period: num(t.period, 30),
    counter: num(t.counter, 0),
    group: str(list(t.categories)[0]) ?? str(t.category),
  })
}

const tokenId = (t: unknown) =>
  isObject(t) ? `${pick(str(t.issuerInt), str(t.issuerExt))}${pick(str(t.issuerInt), str(t.issuerExt)) ? ':' : ''}${str(t.label) ?? ''}` : ''

/** Stable sort by position in the stored order; unlisted keys go last. */
function inOrder<T>(items: T[], keyOf: (t: T) => string, order: unknown[]): T[] {
  const pos = new Map<unknown, number>()
  order.forEach((k, i) => pos.has(k) || pos.set(k, i))
  const rank = (t: T) => pos.get(keyOf(t)) ?? Infinity
  return items.map((t, i) => ({ t, i, r: rank(t) })).sort((a, b) => a.r - b.r || a.i - b.i).map((x) => x.t)
}

registerReader({
  app: 'FreeOTP+',
  match: ({ json }) => isObject(json) && Array.isArray(json.tokens) && Array.isArray(json.tokenOrder),
  read: ({ json }) => {
    const file = json as { tokens: unknown[]; tokenOrder: unknown[] }
    return inOrder(file.tokens, tokenId, file.tokenOrder).map((t) => attempt(() => tokenDraft(t)))
  },
})

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }
const unescapeXml = (s: string) =>
  s.replace(/&(?:#(\d+)|#x([0-9a-f]+)|(\w+));/gi, (m, dec, hex, name) =>
    dec ? String.fromCodePoint(+dec) : hex ? String.fromCodePoint(parseInt(hex, 16)) : (ENTITIES[name] ?? m),
  )

registerReader({
  app: 'FreeOTP',
  match: ({ text, json }) => json === undefined && /<map[\s>]/.test(text) && /<string\s+name=/.test(text),
  read: ({ text }) => {
    if (!/<\/map>/.test(text)) throw new FileFailure('corrupt')
    const values = new Map<string, string>()
    for (const m of text.matchAll(/<string\s+name="([^"]*)"\s*>([^<]*)<\/string>/g)) values.set(unescapeXml(m[1]), unescapeXml(m[2]))
    let order: unknown[] = []
    try {
      order = list(JSON.parse(values.get('tokenOrder') ?? '[]'))
    } catch {
      throw new FileFailure('corrupt')
    }
    values.delete('tokenOrder')
    return inOrder([...values], ([key]) => key, order).map(([, value]): Entry =>
      attempt(() => (/^otpauth:\/\//i.test(value) ? parseOtpUri(value) : tokenDraft(JSON.parse(value)))),
    )
  },
})
