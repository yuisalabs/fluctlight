import { Index, Show, createEffect, createSignal, on, type JSX } from 'solid-js'
import { periodOf, type Account } from '../../otp/account'
import { generateCode } from '../../otp/codes'
import { t } from '../i18n'
import { formatCode, remaining } from '../list-logic'

export const accountLabel = (a: Account) => [a.issuer, a.name].filter(Boolean).join(' – ') || '?'

const hue = (s: string) => [...s].reduce((h, c) => (h * 31 + c.codePointAt(0)!) % 360, 7)

export type MenuItem = { label: string; run: () => void }

// Menu pattern (spec 23): focus moves into the menu on open, arrows wrap, Escape returns focus to the trigger.
// Opens upward when it would run past the bottom of the view and there is more room above, so it never needs a scroll.
const flip = (el: HTMLElement) => {
  if (!el.parentElement) return
  const r = el.getBoundingClientRect()
  const above = r.top - el.parentElement.getBoundingClientRect().height
  if (r.bottom > window.innerHeight && above > window.innerHeight - r.top) el.classList.add('up')
}

function RowMenu(props: { label: string; items: MenuItem[] }) {
  const [open, setOpen] = createSignal(false)
  let trigger!: HTMLButtonElement
  let menu: HTMLDivElement | undefined
  const close = (refocus: boolean) => {
    setOpen(false)
    if (refocus) trigger.focus()
  }
  const keys = (e: KeyboardEvent) => {
    const items = [...menu!.querySelectorAll<HTMLElement>('[role=menuitem]')]
    const at = items.indexOf(document.activeElement as HTMLElement)
    const go = (i: number) => items[(i + items.length) % items.length].focus()
    if (e.key === 'ArrowDown') go(at + 1)
    else if (e.key === 'ArrowUp') go(at - 1)
    else if (e.key === 'Home') go(0)
    else if (e.key === 'End') go(items.length - 1)
    else if (e.key === 'Escape') close(true)
    else if (e.key === 'Tab') return close(false)
    else return
    e.preventDefault()
  }
  return (
    <div class="menu-wrap" onFocusOut={(e) => !e.currentTarget.contains(e.relatedTarget as Node | null) && setOpen(false)}>
      <button ref={trigger} type="button" class="icon-button" aria-label={props.label} aria-haspopup="menu" aria-expanded={open()} onClick={() => setOpen(!open())}>
        <svg aria-hidden="true" viewBox="0 0 24 24" width="18" height="18" fill="currentColor">
          <circle cx="12" cy="5" r="2" />
          <circle cx="12" cy="12" r="2" />
          <circle cx="12" cy="19" r="2" />
        </svg>
      </button>
      <Show when={open()}>
        <div ref={(el) => ((menu = el), queueMicrotask(() => (flip(el), el.querySelector<HTMLElement>('[role=menuitem]')?.focus())))} class="menu" role="menu" aria-label={props.label} onKeyDown={keys}>
          <Index each={props.items}>
            {(item) => (
              <button type="button" role="menuitem" tabindex="-1" onClick={() => (close(true), item().run())}>
                {item().label}
              </button>
            )}
          </Index>
        </div>
      </Show>
    </div>
  )
}

function Ring(props: { left: number; period: number }) {
  const C = 2 * Math.PI * 9
  return (
    <span class="ring" classList={{ low: props.left <= 5 }} role="img" aria-label={t('row.secondsLeft', { n: props.left })}>
      <svg aria-hidden="true" viewBox="0 0 24 24" width="24" height="24">
        <circle cx="12" cy="12" r="9" class="ring-track" />
        <circle cx="12" cy="12" r="9" class="ring-fill" stroke-dasharray={`${(C * props.left) / props.period} ${C}`} />
      </svg>
      <span aria-hidden="true">{props.left}</span>
    </span>
  )
}

export function Row(props: {
  account: Account
  now: number
  highlight: boolean
  copied: boolean
  copy: (code: () => string | null) => void
  next: () => void
  menu: MenuItem[]
  children?: JSX.Element
}) {
  const [code, setCode] = createSignal<string | null>(null)
  const period = () => periodOf(props.account)
  const step = () => (props.account.kind === 'hotp' ? (props.account.counter ?? 0) : Math.floor(props.now / 1000 / period()))
  let seq = 0
  // Recomputed only when the time step or the account data changes, not on every tick.
  createEffect(
    on([() => props.account, step], ([a]) => {
      const mine = ++seq
      generateCode(a, props.now).then(
        (c) => mine === seq && setCode(c),
        () => mine === seq && setCode(null),
      )
    }),
  )
  const label = () => accountLabel(props.account)
  return (
    <li class="row" classList={{ highlight: props.highlight }}>
      <div class="row-main">
        <button type="button" class="row-copy" aria-label={t('row.copy', { account: label() })} onClick={() => props.copy(code)}>
          <span class="avatar" aria-hidden="true" style={{ background: `hsl(${hue(props.account.issuer)} 45% 32%)` }}>
            {[...props.account.issuer][0]?.toUpperCase() ?? '?'}
          </span>
          <span class="row-text">
            <span class="row-issuer">
              {props.account.issuer}
              <Show when={props.account.pinned}>
                <span class="star" title={t('row.pinnedStar')} aria-hidden="true">
                  ★
                </span>
              </Show>
            </span>
            <span class="row-name">{props.account.name}</span>
          </span>
          <span class="row-code mono">
            {props.copied ? t('row.copied') : code() ? formatCode(code()!) : '–'}
          </span>
        </button>
        <Show
          when={props.account.kind === 'hotp'}
          fallback={<Ring left={remaining(period(), props.now)} period={period()} />}
        >
          <button type="button" class="icon-button" aria-label={t('row.next', { account: label() })} onClick={props.next}>
            <svg aria-hidden="true" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2">
              <path d="M20 12a8 8 0 1 1-2.3-5.7M20 4v5h-5" />
            </svg>
          </button>
        </Show>
        <RowMenu label={t('row.more', { account: label() })} items={props.menu} />
      </div>
      {props.children}
    </li>
  )
}
