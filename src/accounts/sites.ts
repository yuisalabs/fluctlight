export const MAX_SITES = 20

export function normalizeSite(input: string): string | null {
  const s = input.trim().replace(/^\*\./, '')
  if (!s || s.length > 253 || /\s/.test(s)) return null
  const scheme = /^([a-z][a-z0-9+.-]*):\/\//i.exec(s)
  if (scheme && !/^https?$/i.test(scheme[1])) return null
  let host: string
  try {
    host = new URL(scheme ? s : `http://${s}`).hostname
  } catch {
    return null
  }
  host = host.toLowerCase().replace(/\.$/, '').replace(/^www\./, '')
  return host && host.length <= 253 ? host : null
}

export function normalizeSites(inputs: string[]): string[] {
  const out = new Set<string>()
  for (const i of inputs) {
    const h = normalizeSite(i)
    if (h) out.add(h)
    if (out.size === MAX_SITES) break
  }
  return [...out]
}
