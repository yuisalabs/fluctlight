// Suffixes of two or more labels that the country-code rule below does not cover.
const SUFFIXES = new Set(['or.jp', 'ne.jp', 'go.jp', 'ed.jp', 'gov.uk', 'ltd.uk', 'plc.uk', 'me.uk', 'org.uk', 'ac.uk', 'nom.br', 'gob.mx', 'com.mx'])
// Platforms where every subdomain belongs to a different owner.
const HOSTING = new Set([
  'github.io', 'gitlab.io', 'netlify.app', 'vercel.app', 'pages.dev', 'workers.dev', 'herokuapp.com', 'web.app',
  'firebaseapp.com', 'appspot.com', 'azurewebsites.net', 'blogspot.com', 'wordpress.com', 'myshopify.com',
  'cloudfront.net', 'fly.dev', 'onrender.com', 'glitch.me', 'repl.co', 'surge.sh', 'ngrok.io',
])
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

export function registrable(host: string): string | null {
  if (IPV4.test(host) || host.includes(':')) return null
  const l = host.split('.')
  if (l.length < 2 || l.some((x) => !x)) return null
  const tail = (n: number) => l.slice(-n).join('.')
  if (HOSTING.has(tail(2))) return l.length > 2 ? tail(3) : tail(2)
  if (SUFFIXES.has(tail(2)) || (l.length > 2 && l[l.length - 1].length === 2 && SECOND_LEVEL.has(l[l.length - 2]))) return l.length > 2 ? tail(3) : null
  return tail(2)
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
