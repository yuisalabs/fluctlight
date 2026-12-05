export type Target = { inputs: HTMLInputElement[] }

const MAX_TARGETS = 3
const MAX_GROUP = 8
const TYPES = new Set(['text', 'tel', 'number', 'password'])
const LOGIN = new Set(['current-password', 'new-password', 'username', 'email'])
const HINT = /(?<![a-z])(otp|totp|2fa|mfa|two[-_ ]?factor|one[-_ ]?time|verification|authenticator|security[-_ ]?code|auth(entication)?[-_ ]?code)/i
const NOT_A_CODE = /phone|mobile|search|zip|postal|card|cvv|cvc|year|month/i

const tokens = (el: HTMLInputElement) => el.autocomplete.toLowerCase().split(/\s+/).filter(Boolean)
const labelText = (el: HTMLInputElement) => [...(el.labels ?? [])].map((l) => l.textContent).join(' ')
const words = (el: HTMLInputElement) =>
  [el.name, el.id, el.placeholder, el.getAttribute('aria-label'), el.getAttribute('data-testid'), labelText(el)].join(' ')

function visible(el: Element): boolean {
  for (let n: Element | null = el; n; n = n.parentElement) if (getComputedStyle(n).display === 'none') return false
  return getComputedStyle(el).visibility !== 'hidden'
}

function usable(el: HTMLInputElement): boolean {
  if (!TYPES.has(el.type) || el.disabled || el.readOnly) return false
  const t = tokens(el)
  return !t.some((x) => LOGIN.has(x) || x.startsWith('tel')) && visible(el)
}

function looksLikeCode(el: HTMLInputElement): boolean {
  if (tokens(el).includes('one-time-code') || HINT.test(words(el))) return true
  const numeric = el.type === 'number' || el.inputMode === 'numeric' || /^\[?0-9\]|\d/.test(el.pattern)
  return numeric && el.maxLength >= 4 && el.maxLength <= 8 && !NOT_A_CODE.test(words(el))
}

const scope = (el: HTMLInputElement) => el.form ?? el.parentElement?.parentElement ?? el.ownerDocument

export function findTargets(doc: Document): Target[] {
  const all = [...doc.querySelectorAll('input')].filter((i) => i.type !== 'hidden')
  const out: Target[] = []
  for (let i = 0; i < all.length && out.length < MAX_TARGETS; ) {
    const el = all[i++]
    if (!usable(el)) continue
    if (el.maxLength !== 1) {
      if (looksLikeCode(el)) out.push({ inputs: [el] })
      continue
    }
    const run = [el]
    while (i < all.length && run.length < MAX_GROUP && all[i].maxLength === 1 && usable(all[i]) && scope(all[i]) === scope(el)) run.push(all[i++])
    if (run.length >= 4 || run.some(looksLikeCode)) out.push({ inputs: run })
  }
  return out
}
