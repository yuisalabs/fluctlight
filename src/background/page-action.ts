export type PageArgs =
  // digits: the code length once the account is known; before that (command, menu) 6 to 8 counts.
  | { mode: 'probe'; token: string; focusOnly: boolean; digits?: number }
  | { mode: 'fill'; token: string; code: string; autoSubmit: boolean; copied: string; shown: string }
  | { mode: 'copy'; code: string; deadline?: number; copied: string; shown: string }
  | { mode: 'toast'; text: string }

export type ProbeResult = { url: string; field: boolean; focused: boolean }
export type PageOutcome = 'filled' | 'copied' | 'shown' | 'changed' | 'expired'

type Pin = { token: string; els: HTMLInputElement[]; url: string; otp: boolean }

// Injected with chrome.scripting.executeScript, so everything it uses must live inside this function.
// The probe pins the target in the extension's isolated world; the fill only ever writes into that pin.
export async function pageAction(a: PageArgs): Promise<ProbeResult | PageOutcome | null> {
  const OTP_NAME = /one[\s_-]?time|otp|2fa|mfa|two[\s_-]?factor|verif|authenticat|security[\s_-]?code|^code$/i
  const NOT_CODE = /current-password|new-password|username|email|(^|\s)(tel|postal-code|cc-)/i
  const TEXT_TYPES = ['text', 'tel', 'number', 'password']
  const g = globalThis as unknown as { __xthenticatorPin?: Pin }
  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

  const visible = (el: Element) => (el as Element & { checkVisibility?: () => boolean }).checkVisibility?.() ?? true
  const named = (el: HTMLInputElement) =>
    [el.name, el.id, el.placeholder, el.getAttribute('aria-label'), el.getAttribute('data-testid'), ...[...(el.labels ?? [])].map((l) => l.textContent)]
      .some((t) => t && OTP_NAME.test(t.trim()))
  const fillable = (el: Element | null): el is HTMLInputElement =>
    el instanceof HTMLInputElement &&
    TEXT_TYPES.includes(el.type) &&
    !el.disabled &&
    !el.readOnly &&
    !NOT_CODE.test(el.autocomplete) &&
    (el.type !== 'password' || named(el)) &&
    visible(el)
  // Length and numeric mode count only for a box or an exact code length, so a phone or postcode field never qualifies.
  const want = a.mode === 'probe' ? a.digits : a.mode === 'fill' ? a.code.length : undefined
  const codeLength = (len: number) => (want ? len === want : len >= 6 && len <= 8)
  const score = (el: HTMLInputElement) => {
    const shaped = el.maxLength === 1 || codeLength(el.maxLength)
    return (
      (el.autocomplete === 'one-time-code' ? 4 : 0) +
      (named(el) ? 3 : 0) +
      (el.maxLength === 1 ? 2 : shaped ? 1 : 0) +
      (shaped && el.inputMode === 'numeric' ? 1 : 0)
    )
  }
  const fields = () => [...document.querySelectorAll('input')].filter(fillable)
  const deepActive = () => {
    let el = document.activeElement
    while (el?.shadowRoot?.activeElement) el = el.shadowRoot.activeElement
    return el
  }
  const groupOf = (el: HTMLInputElement) => {
    const list = fields()
    const box = (x: HTMLInputElement | undefined) => x && x.maxLength === 1 && x.form === el.form
    let i = list.indexOf(el)
    while (box(list[i - 1])) i--
    let j = i
    while (box(list[j + 1]) && j - i < 7) j++
    return list.slice(i, j + 1)
  }

  const toast = (text: string) => {
    const host = document.createElement('div')
    host.setAttribute('data-xthenticator-toast', '')
    host.style.cssText = 'all:initial!important;position:fixed!important;top:16px!important;right:16px!important;z-index:2147483647!important'
    const box = document.createElement('div')
    box.setAttribute('role', 'status')
    box.textContent = text
    box.style.cssText = 'font:14px/1.4 system-ui,sans-serif;color:#fff;background:#222;padding:10px 14px;border-radius:8px;box-shadow:0 2px 12px #0006'
    host.attachShadow({ mode: 'closed' }).append(box)
    document.documentElement.append(host)
    setTimeout(() => host.remove(), 3600)
  }
  const copy = async (code: string) => {
    try {
      await navigator.clipboard.writeText(code)
      return true
    } catch {
      try {
        const t = document.createElement('textarea')
        t.value = code
        document.documentElement.append(t)
        t.select()
        const ok = document.execCommand('copy')
        t.remove()
        return ok
      } catch {
        return false
      }
    }
  }
  const fallback = async (code: string, copied: string, shown: string): Promise<PageOutcome> => {
    if (await copy(code)) {
      toast(copied)
      return 'copied'
    }
    toast(shown)
    return 'shown'
  }

  if (a.mode === 'toast') {
    toast(a.text)
    return null
  }
  if (a.mode === 'copy') return a.deadline !== undefined && Date.now() > a.deadline ? 'expired' : fallback(a.code, a.copied, a.shown)

  if (a.mode === 'probe') {
    const active = deepActive()
    if (a.focusOnly && (!document.hasFocus() || active instanceof HTMLIFrameElement || active?.tagName === 'FRAME')) return null
    const focused = fillable(active)
    const best = focused
      ? active
      : fields()
          .map((el) => [el, score(el)] as const)
          .filter(([, s]) => s > 0)
          .sort((x, y) => y[1] - x[1])[0]?.[0]
    const els = !best ? [] : best.maxLength === 1 ? groupOf(best) : [best]
    const otp = els.some((el) => el.autocomplete === 'one-time-code' || named(el))
    g.__xthenticatorPin = { token: a.token, els, url: location.href, otp }
    return { url: location.href, field: els.length > 0, focused }
  }

  const pin = g.__xthenticatorPin
  if (!pin || pin.token !== a.token || pin.url !== location.href || pin.els.some((el) => !el.isConnected)) return 'changed'
  g.__xthenticatorPin = undefined
  const { els } = pin
  const code = a.code
  const single = els.length === 1 && !(els[0].maxLength > 0 && els[0].maxLength < code.length)
  const split = els.length > 1 && els.length === code.length
  if (!single && !split) return fallback(code, a.copied, a.shown)

  let submitted = false
  const onSubmit = () => (submitted = true)
  addEventListener('submit', onSubmit, true)
  addEventListener('pagehide', onSubmit, true)

  const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
  const joined = () => els.map((el) => el.value).join('')
  const insert = (el: HTMLInputElement, text: string) => {
    try {
      el.focus()
      el.select()
      return document.execCommand('insertText', false, text) && el.value === text
    } catch {
      return false
    }
  }
  const assign = (el: HTMLInputElement, text: string) => {
    setValue.call(el, text)
    el.dispatchEvent(new Event('input', { bubbles: true }))
    el.dispatchEvent(new Event('change', { bubbles: true }))
    return el.value === text
  }
  const paste = (el: HTMLInputElement, text: string) => {
    try {
      const data = new DataTransfer()
      data.setData('text/plain', text)
      el.focus()
      el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }))
    } catch {
      // No paste support in this document; the other strategies still run.
    }
    return joined() === text
  }
  if (single) insert(els[0], code) || assign(els[0], code) || paste(els[0], code)
  else paste(els[0], code) || els.every((el, i) => insert(el, code[i])) || els.every((el, i) => assign(el, code[i]))

  const verify = () =>
    els.every((el) => el.isConnected)
      ? joined() === code
      : !fields().some((el) => score(el) > 0) || [...document.querySelectorAll('input')].some((el) => el.value === code)
  let ok = true
  for (const ms of [20, 100]) {
    await sleep(ms)
    ok &&= verify()
  }
  removeEventListener('submit', onSubmit, true)
  removeEventListener('pagehide', onSubmit, true)
  if (!ok) return fallback(code, a.copied, a.shown)

  const form = els[0].form
  if (a.autoSubmit && !submitted && pin.otp && form) {
    const SKIP = ['hidden', 'submit', 'button', 'reset', 'image', 'checkbox', 'radio', 'file']
    const others = [...form.querySelectorAll('input')].filter((el) => !SKIP.includes(el.type) && !el.disabled && visible(el) && !els.includes(el))
    const buttons = [...form.querySelectorAll<HTMLButtonElement | HTMLInputElement>('button, input[type=submit], input[type=image]')].filter(
      (b) => (b.type === 'submit' || b.type === 'image') && !b.disabled && visible(b),
    )
    if (!others.length && buttons.length === 1) buttons[0].click()
  }
  return 'filled'
}
