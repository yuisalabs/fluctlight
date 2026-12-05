import { Bad, draftOf, fromUri } from './common'
import { registerReader, type Entry } from './registry'

const LINK = /^otpauth(-migration)?:\/\//i
const tokens = (text: string) => text.split(/\s+/).filter((t) => LINK.test(t))

type Field = { no: number; value: number | Uint8Array }

function readVarint(b: Uint8Array, at: { i: number }): number {
  let n = 0n
  for (let shift = 0n; shift < 70n; shift += 7n) {
    if (at.i >= b.length) throw new Bad('corrupt')
    const byte = b[at.i++]
    n |= BigInt(byte & 127) << shift
    if (!(byte & 128)) return Number(n)
  }
  throw new Bad('corrupt')
}

function fields(b: Uint8Array): Field[] {
  const out: Field[] = []
  const at = { i: 0 }
  while (at.i < b.length) {
    const tag = readVarint(b, at)
    const wire = tag & 7
    const no = Math.floor(tag / 8)
    if (wire === 0) out.push({ no, value: readVarint(b, at) })
    else if (wire === 2) {
      const len = readVarint(b, at)
      if (at.i + len > b.length) throw new Bad('corrupt')
      out.push({ no, value: b.subarray(at.i, (at.i += len)) })
    } else if (wire === 1 || wire === 5) {
      at.i += wire === 1 ? 8 : 4
      if (at.i > b.length) throw new Bad('corrupt')
    } else throw new Bad('corrupt')
  }
  return out
}

// Algorithm and digit codes of the community-documented migration payload; digit code 3 and MD5 are rejected.
const ALGOS = { 0: 'SHA-1', 1: 'SHA-1', 2: 'SHA-256', 3: 'SHA-512' } as const
const DIGITS: Record<number, number> = { 1: 6, 2: 8 }
const text = (v: number | Uint8Array | undefined) => (v instanceof Uint8Array ? new TextDecoder().decode(v) : '')

export function migrationEntries(link: string): Entry[] {
  const m = /[?&]data=([^&\s]*)/i.exec(link)
  if (!m) return [{ rejected: 'corrupt' }]
  let params: Field[]
  try {
    const b64 = decodeURIComponent(m[1]).replace(/ /g, '+').replace(/-/g, '+').replace(/_/g, '/').replace(/=+$/, '')
    const payload = Uint8Array.from(atob(b64.padEnd(Math.ceil(b64.length / 4) * 4, '=')), (c) => c.charCodeAt(0))
    params = fields(payload).filter((f) => f.no === 1 && f.value instanceof Uint8Array)
  } catch {
    return [{ rejected: 'corrupt' }]
  }
  return params.map((p): Entry => {
    try {
      const f = fields(p.value as Uint8Array)
      const get = (no: number) => f.find((x) => x.no === no)?.value
      const secret = get(1)
      const issuer = text(get(3)).trim()
      let name = text(get(2)).trim()
      if (issuer && name.startsWith(`${issuer}:`)) name = name.slice(issuer.length + 1).trim()
      const hash = ALGOS[((get(4) as number | undefined) ?? 0) as keyof typeof ALGOS]
      const digits = DIGITS[(get(5) as number | undefined) ?? 0]
      const type = (get(6) as number | undefined) ?? 0
      if (!hash || type > 2) return { rejected: 'unsupported' }
      if (!(secret instanceof Uint8Array) || !digits) return { rejected: 'bad-field' }
      return draftOf({
        kind: type === 1 ? 'hotp' : 'totp',
        issuer, name, secret, hash, digits, period: 30,
        counter: (get(7) as number | undefined) ?? 0,
      })
    } catch {
      return { rejected: 'corrupt' }
    }
  })
}

registerReader({
  app: 'otpauth links',
  match: (f) => f.json === undefined && tokens(f.text).length > 0,
  read: (f) => tokens(f.text).flatMap((t) => (/^otpauth-migration/i.test(t) ? migrationEntries(t) : [fromUri(t)])),
})
