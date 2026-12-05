import type { Account } from '../otp/account'
import { hasPort, hostOf, onHosting, registrable } from './domain'
import { SERVICES, SERVICE_DOMAINS } from './services'

export type LookalikeKind = 'punycode' | 'typo' | 'homoglyph' | 'lure' | 'embedded'
export type Lookalike = { kind: LookalikeKind; like: string }
export type LookalikeContext = {
  filledHosts?: string[]
  trusted?: string[]
  others?: Account[]
}

type Known = { name: string; like: string; domain?: string; filled?: boolean }

const GENERIC = new Set([
  'account', 'accounts', 'login', 'signin', 'email', 'mail', 'online', 'service', 'services', 'cloud', 'bank', 'secure',
  'password', 'admin', 'user', 'test', 'work', 'personal', 'main', 'default', 'backup', 'company', 'team', 'corp', 'office',
])
const GLYPHS: Record<string, string> = {
  а: 'a', е: 'e', о: 'o', р: 'p', с: 'c', х: 'x', у: 'y', і: 'l', ј: 'j', ѕ: 's', һ: 'h', ԁ: 'd', ԛ: 'q', ԝ: 'w', ӏ: 'l',
  α: 'a', ο: 'o', ρ: 'p', ν: 'v', ι: 'l', κ: 'k', τ: 't', υ: 'u', ε: 'e', η: 'n',
  ı: 'l', ɡ: 'g', ɑ: 'a', 0: 'o', 1: 'l', 3: 'e', 4: 'a', 5: 's', 6: 'g', 7: 't', 8: 'b', 9: 'g', i: 'l', '|': 'l',
}

function skeleton(s: string, noHyphen = false): string {
  const t = [...s.normalize('NFKD').replace(/\p{M}/gu, '')].map((c) => GLYPHS[c] ?? c).join('')
  return (noHyphen ? t.replace(/-/g, '') : t).replace(/rn/g, 'm').replace(/vv/g, 'w').replace(/cl/g, 'd')
}

const LURE = new RegExp(
  `^(?:${['login', 'signin', 'secure', 'security', 'verify', 'verification', 'account', 'auth', 'support', 'help', 'update', 'wallet', 'recovery', 'confirm', 'billing', 'official', 'portal', 'unlock', 'validate', 'id'].map((w) => skeleton(w, true)).join('|')})+$`,
)

function punyDecode(input: string): string {
  const out: number[] = []
  const d = input.lastIndexOf('-')
  for (let i = 0; i < Math.max(d, 0); i++) out.push(input.charCodeAt(i))
  const digit = (c: number) => (c >= 48 && c <= 57 ? c - 22 : c >= 97 && c <= 122 ? c - 97 : c >= 65 && c <= 90 ? c - 65 : 36)
  let n = 128, bias = 72, i = 0
  for (let p = d > 0 ? d + 1 : 0; p < input.length; ) {
    const oldi = i
    for (let w = 1, k = 36; ; k += 36) {
      if (p >= input.length) throw new Error('bad punycode')
      const dg = digit(input.charCodeAt(p++))
      if (dg >= 36) throw new Error('bad punycode')
      i += dg * w
      const t = k <= bias ? 1 : k >= bias + 26 ? 26 : k - bias
      if (dg < t) break
      w *= 36 - t
    }
    const len = out.length + 1
    let delta = oldi === 0 ? Math.floor((i - oldi) / 700) : Math.floor((i - oldi) / 2)
    delta += Math.floor(delta / len)
    let k = 0
    for (; delta > 455; k += 36) delta = Math.floor(delta / 35)
    bias = k + Math.floor((36 * delta) / (delta + 38))
    n += Math.floor(i / len)
    i %= len
    out.splice(i++, 0, n)
  }
  return String.fromCodePoint(...out)
}

const decodeLabel = (l: string) => {
  try {
    return l.startsWith('xn--') ? punyDecode(l.slice(4)) : l
  } catch {
    return l
  }
}

function nameOf(domain: string): string {
  return domain.split('.')[0]
}

function distanceIsOne(a: string, b: string): boolean {
  if (Math.abs(a.length - b.length) > 1 || a === b) return false
  let i = 0
  while (a[i] === b[i]) i++
  if (a.length === b.length) return a.slice(i + 1) === b.slice(i + 1)
  const [s, l] = a.length < b.length ? [a, b] : [b, a]
  return s.slice(i) === l.slice(i + 1)
}

function knownOf(a: Account, filledHosts: string[]): Known[] {
  const out: Known[] = []
  const addDomain = (domain: string, filled = false) => out.push({ name: nameOf(domain), like: domain, domain, filled })
  for (const s of a.sites) {
    const r = registrable(s.replace(/^\*\./, ''))
    if (r) addDomain(r)
  }
  for (const h of filledHosts) {
    const r = registrable(h)
    if (r) addDomain(r, true)
  }
  const issuer = a.issuer.trim().toLowerCase()
  const asDomain = /^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(issuer) && registrable(issuer)
  if (asDomain) addDomain(asDomain)
  else {
    const words = issuer.split(/[^\p{L}\p{N}]+/u).filter(Boolean)
    const names = new Set([words[0], words.join('')])
    for (const name of names) {
      if (!name || name.length < 4 || GENERIC.has(name)) continue
      const domains = SERVICES[name]
      out.push({ name, like: domains?.[0] ?? name, domain: domains?.[0] })
      for (const d of domains ?? []) out.push({ name: nameOf(d), like: d, domain: d })
    }
  }
  return out
}

function compare(label: string, host: string, reg: string, k: Known): LookalikeKind | null {
  const n = k.name
  if (k.domain && reg !== k.domain && `.${host.replace(/-/g, '.')}.`.includes(`.${k.domain}.`)) return 'embedded'
  if (label === n) return onHosting(reg) ? 'embedded' : null
  const decoded = decodeLabel(label)
  const idn = decoded !== label
  const sk = skeleton(decoded, true)
  const skn = skeleton(n, true)
  if (idn && skeleton(decoded) === skeleton(n)) return 'punycode'
  if (k.filled && label.replace(/-/g, '') === n.replace(/-/g, '')) return 'homoglyph'
  if (n.length >= 6 && distanceIsOne(decoded, n)) return idn ? 'punycode' : 'typo'
  if (skeleton(decoded, k.filled) === skeleton(n, k.filled)) return idn ? 'punycode' : 'homoglyph'
  const at = sk.indexOf(skn)
  const rest = at < 0 ? '' : (sk.slice(0, at) + sk.slice(at + skn.length)).replace(/\d/g, '')
  if (rest && LURE.test(rest)) return idn ? 'punycode' : 'lure'
  return null
}

export function lookalikeRisk(url: string, account: Account, ctx: LookalikeContext = {}): Lookalike | null {
  try {
    const host = hostOf(url)
    const reg = host && !hasPort(url) ? registrable(host) : null
    if (!host || !reg) return null
    const filled = ctx.filledHosts ?? []
    const own = [...account.sites, ...filled].map((s) => registrable(s.replace(/^\*\./, '')))
    if (own.includes(reg) || ctx.trusted?.includes(reg) || SERVICE_DOMAINS.has(reg)) return null
    const label = nameOf(reg)
    for (const o of ctx.others ?? []) {
      if (o.id !== account.id && knownOf(o, []).some((k) => k.name === label || k.domain === reg)) return null
    }
    for (const k of knownOf(account, filled)) {
      const kind = compare(label, host, reg, k)
      if (kind) return { kind, like: k.like }
    }
    return null
  } catch {
    return null
  }
}
