// Suffixes of two or more labels that the country-code rule below does not cover.
const SUFFIXES = new Set(['or.jp', 'ne.jp', 'go.jp', 'ed.jp', 'gov.uk', 'ltd.uk', 'plc.uk', 'me.uk', 'org.uk', 'ac.uk', 'nom.br', 'gob.mx', 'com.mx', 'or.kr', 'ne.kr', 'go.kr', 're.kr', 'pe.kr', 'ad.jp', 'gr.jp', 'lg.jp', 'id.au', 'asn.au', 'gob.es', 'nom.es', 'or.id', 'my.id', 'web.id', 'or.at', 'gv.at', 'gen.tr', 'web.tr', 'gob.ar', 'gob.cl', 'gen.in', 'firm.in', 'ind.in', 'sch.uk'])
// Platforms where every subdomain belongs to a different owner.
const HOSTING = new Set([
  'github.io', 'gitlab.io', 'netlify.app', 'vercel.app', 'pages.dev', 'workers.dev', 'herokuapp.com', 'web.app',
  'firebaseapp.com', 'appspot.com', 'azurewebsites.net', 'blogspot.com', 'wordpress.com', 'myshopify.com',
  'cloudfront.net', 'fly.dev', 'onrender.com', 'glitch.me', 'repl.co', 'surge.sh', 'ngrok.io',
])
// Country codes whose every second-level label is a public suffix.
const WILDCARD = new Set(['ck', 'bd', 'np', 'kh', 'mm', 'er', 'fk', 'jm', 'pg'])
const SECOND_LEVEL = new Set(['co', 'com', 'org', 'net', 'gov', 'edu', 'ac'])
const IPV4 = /^\d{1,3}(\.\d{1,3}){3}$/

export function hostOf(url: string): string | null {
  try {
    const u = new URL(url)
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null
    return u.hostname.toLowerCase().replace(/\.$/, '').replace(/^www\./, '') || null
  } catch {
    return null
  }
}

export const onHosting = (reg: string): boolean => HOSTING.has(reg.split('.').slice(1).join('.'))

export function registrable(host: string): string | null {
  if (IPV4.test(host) || host.includes(':')) return null
  const l = host.split('.')
  if (l.length < 2 || l.some((x) => !x)) return null
  const tld = l[l.length - 1]
  const two = l.slice(-2).join('.')
  const wide = HOSTING.has(two) || SUFFIXES.has(two) || WILDCARD.has(tld) || (tld.length === 2 && SECOND_LEVEL.has(l[l.length - 2]))
  const take = wide ? 3 : 2
  return l.length < take ? null : l.slice(-take).join('.')
}

export function siteOf(url: string): string | null {
  const h = hostOf(url)
  return h && registrable(h)
}

export const hasPort = (url: string): boolean => {
  try {
    return new URL(url).port !== ''
  } catch {
    return false
  }
}

export const covers = (site: string, host: string): boolean => host === site || host.endsWith(`.${site}`)
