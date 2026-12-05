import type { ChipAccount, ChipFillResult, ChipList } from '../background/chip'
import { findTargets, type Target } from './fields'

type Chip = { target: Target; host: HTMLElement; button: HTMLButtonElement; field: HTMLInputElement; cache?: { at: number; reply: ChipList | null } }
type View = { k: 'locked' } | { k: 'list'; matches: ChipAccount[]; others: ChipAccount[] | null }
type Panel = { chip: Chip; host: HTMLElement; mount: HTMLElement; style: string; at: number; enter?: () => void }

const SIZE = 20
const ASK_EVERY = 1000
const RESCAN = 300
const QUIET = 500
const DWELL = 500
const WATCHED = ['type', 'autocomplete', 'name', 'id', 'maxlength', 'hidden', 'style', 'class', 'disabled', 'readonly', 'inputmode', 'pattern']
// Computed styles that let a page hide, dim, mask, blend or move the panel; the value is the neutral one.
const CLEAN: [string, string][] = [
  ['opacity', '1'],
  ['filter', 'none'],
  ['clipPath', 'none'],
  ['visibility', 'visible'],
  ['maskImage', 'none'],
  ['mixBlendMode', 'normal'],
  ['transform', 'none'],
  ['transformStyle', 'flat'],
  ['perspective', 'none'],
  ['contentVisibility', 'visible'],
]
const t = (key: string, ...subs: string[]) => chrome.i18n.getMessage(key, subs)

const CSS = `
:host{color-scheme:light dark}
*{box-sizing:border-box;font:13px/1.4 system-ui,sans-serif}
button{cursor:pointer}
:focus-visible{outline:2px solid Highlight;outline-offset:-2px}
.chip{width:${SIZE}px;height:${SIZE}px;padding:0;border:0;border-radius:50%;background:none;display:grid}
.chip svg{width:100%;height:100%}
.panel{background:Canvas;color:CanvasText;border:1px solid GrayText;border-radius:8px;box-shadow:0 4px 16px #0004;overflow:hidden}
.alert{margin:0;padding:8px 10px;background:Mark;color:MarkText}
.note{margin:0;padding:8px 10px}
ul{margin:0;padding:0;list-style:none;max-height:240px;overflow-y:auto}
li{display:flex;gap:8px;align-items:center;padding:6px 10px;cursor:pointer}
li[aria-selected=true],li:hover{background:Highlight;color:HighlightText}
.av{flex:none;width:24px;height:24px;border-radius:50%;display:grid;place-items:center;color:#fff;font-weight:700}
.tx{display:flex;flex-direction:column;min-width:0}
.tx span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.sub{font-size:11px;opacity:.8}
input{width:calc(100% - 20px);margin:6px 10px;padding:4px 6px}
.act{display:block;width:calc(100% - 20px);margin:8px 10px;padding:6px}
.foot{display:flex;justify-content:space-between;padding:6px 10px;font-size:11px;border-top:1px solid GrayText;opacity:.85}
`

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Record<string, string> = {}, ...kids: (Node | string)[]) => {
  const e = document.createElement(tag)
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v)
  e.append(...kids)
  return e
}

// Same shape as public/icons/fluctlight-app-icon-full-circle.svg, built as DOM so page CSP cannot block it.
const logo = () => {
  const svg = (tag: string, attrs: Record<string, string>, ...kids: Element[]) => {
    const e = document.createElementNS('http://www.w3.org/2000/svg', tag)
    for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v)
    e.append(...kids)
    return e
  }
  return svg('svg', { viewBox: '0 0 512 512', 'aria-hidden': 'true' },
    svg('mask', { id: 'cut' },
      svg('rect', { width: '512', height: '512', fill: '#fff' }),
      svg('circle', { cx: '256', cy: '200', r: '58', fill: '#000' }),
      svg('path', { d: 'M228 232 L284 232 L306 340 Q310 366 284 366 L228 366 Q202 366 206 340 Z', fill: '#000' })),
    svg('circle', { cx: '256', cy: '256', r: '256', fill: '#4FC3F0', mask: 'url(#cut)' }))
}

const label = (a: ChipAccount) => a.issuer || a.name
const hue = (s: string) => [...s].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 7)

// Inline !important styles on the host, and a stylesheet that page CSP cannot block where constructable sheets exist.
function shadowHost(): { host: HTMLElement; root: ShadowRoot } {
  const host = document.createElement('div')
  host.style.cssText =
    'all:initial!important;position:fixed!important;z-index:2147483647!important;display:block!important;visibility:visible!important;opacity:1!important;transform:none!important;margin:0!important;'
  const root = host.attachShadow({ mode: 'closed' })
  try {
    const sheet = new CSSStyleSheet()
    sheet.replaceSync(CSS)
    root.adoptedStyleSheets = [sheet]
  } catch {
    root.append(el('style', {}, CSS))
  }
  return { host, root }
}

const put = (host: HTMLElement, left: number, top: number, width?: number) => {
  host.style.setProperty('left', `${left}px`, 'important')
  host.style.setProperty('top', `${top}px`, 'important')
  if (width) host.style.setProperty('width', `${width}px`, 'important')
}

export function startChip(trusted: (e: Event) => boolean = (e) => e.isTrusted): () => void {
  const ac = new AbortController()
  const chips = new Map<HTMLInputElement, Chip>()
  const ours = new Set<Node>()
  let panel: Panel | null = null
  let seq = 0
  let quietUntil = 0
  let timer: ReturnType<typeof setTimeout> | undefined
  let stopped = false

  const mo = new MutationObserver((rs) => {
    if (rs.some((r) => [...r.removedNodes].some((n) => ours.has(n)))) return tamper()
    const foreign = rs.some((r) => !ours.has(r.target) && !(r.type === 'childList' && [...r.addedNodes, ...r.removedNodes].every((n) => ours.has(n))))
    if (foreign && !timer && !stopped) timer = setTimeout(scan, RESCAN)
  })

  // Any change to our own hosts' attributes or children is a page trying to hide or move the UI: rebuild from scratch.
  const guard = new MutationObserver(() => tamper())
  const watch = (host: HTMLElement) => guard.observe(host, { attributes: true, childList: true })

  function tamper() {
    if (stopped) return
    close()
    for (const c of chips.values()) (ours.delete(c.host), c.host.remove())
    chips.clear()
    scan()
  }

  function stop() {
    if (stopped) return
    stopped = true
    clearTimeout(timer)
    ac.abort()
    mo.disconnect()
    guard.disconnect()
    for (const n of ours) (n as Element).remove()
    ours.clear()
    chips.clear()
    panel = null
  }

  const alive = () => (chrome.runtime?.id ? true : (stop(), false))

  async function send<T>(msg: object): Promise<T | null> {
    if (!alive()) return null
    try {
      const r = (await chrome.runtime.sendMessage(msg)) as { ok?: boolean; value?: T } | undefined
      return r?.ok ? (r.value as T) : null
    } catch {
      alive()
      return null
    }
  }

  const on = <E extends Event>(type: string, f: (e: E) => void, node: EventTarget = document) =>
    node.addEventListener(type, f as EventListener, { capture: true, signal: ac.signal })
  const onTrusted = <E extends Event>(type: string, f: (e: E) => void, node: EventTarget = document) => on<E>(type, (e) => trusted(e) && f(e), node)
  const chipFor = (n: EventTarget | null) => [...chips.values()].find((c) => c.target.inputs.includes(n as HTMLInputElement))

  function place(c: Chip) {
    const inputs = c.target.inputs
    const r = inputs[inputs.length - 1].getBoundingClientRect()
    put(c.host, inputs.length > 1 ? r.right + 4 : r.right - SIZE - 4, r.top + (r.height - SIZE) / 2)
    if (panel?.chip === c) {
      const f = inputs[0].getBoundingClientRect()
      const w = Math.min(280, innerWidth - 16)
      put(panel.host, Math.max(8, Math.min(f.left, innerWidth - w - 8)), Math.max(r.bottom, f.bottom) + 4, w)
      if (panel.host.style.cssText !== panel.style) (panel.style = panel.host.style.cssText), (panel.at = Date.now())
    }
    guard.takeRecords()
  }

  function close(refocus = false) {
    seq++
    if (!panel) return
    const { chip, host } = panel
    ours.delete(host)
    host.remove()
    panel = null
    chip.button.setAttribute('aria-expanded', 'false')
    if (refocus) {
      quietUntil = Date.now() + QUIET
      chip.field.focus()
    }
  }

  async function ask(c: Chip): Promise<ChipList | null> {
    if (c.cache && Date.now() - c.cache.at < ASK_EVERY) return c.cache.reply
    const reply = await send<ChipList>({ t: 'chip-list' })
    c.cache = { at: Date.now(), reply }
    return reply
  }

  async function open(c: Chip, focusList: boolean) {
    if (panel?.chip === c && !focusList) return
    close()
    const mine = seq
    const reply = await ask(c)
    if (!reply || mine !== seq || stopped || !chips.has(c.target.inputs[0])) return
    const { host, root } = shadowHost()
    const mount = el('div')
    root.append(mount)
    panel = { chip: c, host, mount, style: '', at: Date.now() }
    ours.add(host)
    document.documentElement.append(host)
    watch(host)
    c.button.setAttribute('aria-expanded', 'true')
    draw(reply.locked ? { k: 'locked' } : { k: 'list', matches: reply.matches, others: reply.others }, focusList)
    place(c)
  }

  const clean = (n: Element) => {
    const s = getComputedStyle(n) as unknown as Record<string, string | undefined>
    return CLEAN.every(([k, d]) => (s[k] || d) === d)
  }
  // A selector the browser cannot parse counts as covered: when in doubt, do nothing.
  const covered = () => {
    if (document.fullscreenElement) return true
    try {
      return !!document.querySelector(':modal') || !!document.querySelector(':popover-open')
    } catch {
      return true
    }
  }

  // A click or Enter acts only on a panel the user can really see: shown a while, untouched, on top, and not covered by a top-layer element.
  function gate(n: HTMLElement, f: () => void) {
    const p = panel
    if (!p || Date.now() - p.at < DWELL) return
    const de = document.documentElement
    const ok =
      p.host.style.cssText === p.style &&
      de.lastElementChild === p.host &&
      clean(de) &&
      clean(p.host) &&
      n.checkVisibility?.({ opacityProperty: true, visibilityProperty: true }) !== false &&
      !covered()
    if (ok) f()
    else close()
  }

  function draw(v: View, focus: boolean) {
    if (!panel) return
    const p = panel
    p.at = Date.now()
    const alert = el('p', { class: 'alert', role: 'alert' })
    alert.hidden = true
    const warn = (m: string) => ((alert.textContent = m), (alert.hidden = false))
    const body = el('div', { class: 'panel' }, alert)
    let initial: HTMLElement | undefined
    p.enter = undefined

    const button = (text: string, f: () => void) => {
      const b = el('button', { class: 'act', type: 'button' }, text)
      b.addEventListener('click', (e) => trusted(e) && gate(b, f))
      return b
    }

    if (v.k === 'locked') {
      initial = button(t('chipOpen'), () => (close(), void send({ t: 'chip-open' })))
      body.append(initial)
    } else {
      const fromOthers = !v.matches.length
      const items = fromOthers ? (v.others ?? []) : v.matches
      const ul = el('ul', { role: 'listbox', 'aria-label': t('chipList') })
      const rows = () => [...ul.children] as HTMLElement[]
      const select = (row?: HTMLElement) => {
        for (const r of rows()) (r.setAttribute('tabindex', r === row ? '0' : '-1'), r.setAttribute('aria-selected', String(r === row)))
        row?.focus()
      }
      const pick = async (a: ChipAccount) => {
        const r = await send<ChipFillResult>({ t: 'chip-fill', id: a.id })
        if (panel !== p) return
        if (r === 'filled') return close(true)
        if (r === 'needs-confirm') return warn(t('chipConfirm'))
        if (r === 'locked') return draw({ k: 'locked' }, true)
        warn(t(r === 'lookalike' ? 'chipLookalike' : 'chipFailed'))
      }
      const fill = (shown: ChipAccount[]) => {
        ul.replaceChildren(
          ...shown.map((a) => {
            const avatar = el('span', { class: 'av', 'aria-hidden': 'true' }, label(a).charAt(0).toUpperCase())
            avatar.style.background = `hsl(${hue(label(a))} 55% 35%)`
            const li = el('li', { role: 'option', 'aria-selected': 'false', tabindex: '-1', 'data-id': a.id }, avatar, el('span', { class: 'tx' }, el('span', {}, label(a)), ...(a.issuer && a.name ? [el('span', { class: 'sub' }, a.name)] : [])))
            li.addEventListener('click', (e) => trusted(e) && gate(li, () => void pick(a)))
            return li
          }),
        )
        ul.firstElementChild?.setAttribute('tabindex', '0')
      }
      ul.addEventListener('keydown', (e) => {
        if (!trusted(e)) return
        const rs = rows()
        const i = rs.indexOf(e.target as HTMLElement)
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
          e.preventDefault()
          select(rs[(i + (e.key === 'ArrowDown' ? 1 : -1) + rs.length) % rs.length])
        } else if (e.key === 'Enter' && i >= 0) {
          e.preventDefault()
          gate(rs[i], () => void pick(items.find((a) => a.id === rs[i].dataset.id)!))
        }
      })
      fill(items)
      p.enter = () => select(rows()[0])
      initial = ul.firstElementChild as HTMLElement | undefined
      if (fromOthers) {
        body.append(el('p', { class: 'note' }, t('chipNone')))
        if (items.length) {
          const search = el('input', { type: 'search', 'aria-label': t('chipSearch'), spellcheck: 'false', autocomplete: 'off' })
          search.addEventListener('input', () => {
            const q = search.value.trim().toLowerCase()
            fill(items.filter((a) => `${a.issuer} ${a.name}`.toLowerCase().includes(q)))
          })
          search.addEventListener('keydown', (e) => {
            if (!trusted(e) || (e.key !== 'ArrowDown' && e.key !== 'ArrowUp')) return
            e.preventDefault()
            select(rows()[e.key === 'ArrowDown' ? 0 : rows().length - 1])
          })
          body.append(search)
          initial = search
        }
      }
      if (items.length) body.append(ul)
    }
    body.append(el('div', { class: 'foot' }, el('span', {}, t('chipHint')), el('span', {}, t('chipProduct'))))
    body.addEventListener('mousedown', (e) => (e.target as Element).localName !== 'input' && e.preventDefault())
    p.mount.replaceChildren(body)
    if (focus) {
      if (initial?.localName === 'li') p.enter?.()
      else initial?.focus()
    }
  }

  function make(target: Target): Chip {
    const { host, root } = shadowHost()
    const button = el('button', { class: 'chip', type: 'button', tabindex: '-1', 'aria-label': t('chipLabel'), 'aria-haspopup': 'listbox', 'aria-expanded': 'false' }, logo())
    root.append(button)
    const c: Chip = { target, host, button, field: target.inputs[0] }
    button.addEventListener('mousedown', (e) => e.preventDefault())
    onTrusted('click', () => (panel?.chip === c ? close() : void open(c, true)), button)
    ours.add(host)
    document.documentElement.append(host)
    watch(host)
    place(c)
    return c
  }

  function scan() {
    clearTimeout(timer)
    timer = undefined
    if (stopped || !alive()) return
    const found = findTargets(document)
    const keep = new Set(found.map((f) => f.inputs[0]))
    for (const [k, c] of chips) {
      if (keep.has(k)) continue
      if (panel?.chip === c) close()
      ours.delete(c.host)
      c.host.remove()
      chips.delete(k)
    }
    for (const target of found) {
      const known = chips.get(target.inputs[0])
      if (known) {
        known.target = target
        place(known)
        continue
      }
      const c = make(target)
      chips.set(target.inputs[0], c)
      const active = chipFor(document.activeElement)
      if (active === c) void open(c, false)
    }
  }

  on<FocusEvent>('focusin', (e) => {
    const c = chipFor(e.target)
    if (!c || Date.now() < quietUntil) return
    c.field = e.target as HTMLInputElement
    void open(c, false)
  })
  on('focusout', () =>
    setTimeout(() => {
      const a = document.activeElement
      if (panel && !panel.chip.target.inputs.includes(a as HTMLInputElement) && a !== panel.host && a !== panel.chip.host) close()
    }, 0),
  )
  onTrusted<KeyboardEvent>('keydown', (e) => {
    if (!panel) return
    if (e.key === 'Escape') close(true)
    else if (e.key === 'ArrowDown' && panel.chip.target.inputs.includes(e.target as HTMLInputElement) && panel.enter) {
      e.preventDefault()
      panel.enter()
    }
  })
  onTrusted<PointerEvent>('pointerdown', (e) => {
    const path = e.composedPath()
    if (panel && !path.includes(panel.host) && !path.includes(panel.chip.host) && !panel.chip.target.inputs.some((i) => path.includes(i))) close()
  })
  const reposition = () => chips.forEach(place)
  on('scroll', reposition, window)
  on('resize', reposition, window)

  mo.observe(document, { childList: true, subtree: true, attributes: true, attributeFilter: WATCHED })
  scan()
  return stop
}
