import { For, Index, Show, createEffect, createMemo, createSignal, on, onCleanup, onMount } from 'solid-js'
import { send } from '../../background/client'
import { filledHosts, hostUsage, trustedFor } from '../../background/history'
import { normalizeSites } from '../../accounts/sites'
import { sha256Hex } from '../../crypto/aead'
import type { Account } from '../../otp/account'
import { hostOf } from '../../sites/domain'
import { lookalikeRisk } from '../../sites/lookalike'
import { suggestions } from '../../sites/match'
import { fetched, useAccounts } from '../data'
import { reason } from '../forms'
import { t, type Key } from '../i18n'
import { accessOrigins, sections, type Section } from '../list-logic'
import { Alert, Field, Status, focusNow } from '../parts'
import { useView } from '../view'
import type { AddOption } from './add'
import { Row } from './row'

export type Page = { name: 'list' } | { name: 'edit'; id: string } | { name: 'trash' } | { name: 'settings' } | { name: 'backup' } | { name: 'add'; option?: AddOption }

type Tab = { tabId: number; windowId: number; url: string | null }
type Notice = { text: string; alert: boolean; action?: { label: string; run: () => void } }
type Prompt =
  | { id: string; kind: 'lookalike'; host: string; like: string; cancel: Key; trust: () => void }
  | { id: string; kind: 'mismatch'; host: string; save: () => void; once: () => void }

const NOTICE_MS = 3000
const COPIED_MS = 1500

const FILL_ERRORS: Record<string, Key> = {
  RestrictedPageError: 'fill.restricted',
  InsecurePageError: 'fill.restricted',
  LockedError: 'fill.locked',
  AccountMissingError: 'fill.missing',
  TabChangedError: 'fill.changed',
  SiteMismatchError: 'fill.mismatch',
  SiteAccessError: 'fill.access',
}

export function List(props: { hasRecoveryCode: boolean; go: (p: Page) => void }) {
  const view = useView()
  const accounts = useAccounts()
  const settings = fetched(() => view.changes.settings, () => send({ t: 'settings' }))
  const history = fetched(() => view.changes.history, () => send({ t: 'history' }))
  // Turning clock correction off arrives as a settings change, not a clock change.
  const offset = fetched(() => (view.changes.clock, view.changes.settings), () => send({ t: 'clock' }))
  const [tab, setTab] = createSignal<Tab | null>(null, { equals: (a, b) => a?.tabId === b?.tabId && a?.url === b?.url })
  const [query, setQuery] = createSignal('')
  const [now, setNow] = createSignal(Date.now())
  const [notice, setNotice] = createSignal<Notice | null>(null)
  const [prompt, setPrompt] = createSignal<Prompt | null>(null)
  const [copied, setCopied] = createSignal<string | null>(null)
  const [announce, setAnnounce] = createSignal<string | null>(null)

  const loadTab = () => send({ t: 'current-tab' }).then((x) => (setTab(x), x), () => null)
  createEffect(on(() => view.changes.tab, () => void loadTab(), { defer: true }))
  onMount(() => {
    void loadTab()
    // A detached window or side panel outlives tab switches; refresh the tab when the view regains focus.
    window.addEventListener('focus', loadTab)
    const timer = setInterval(() => setNow(Date.now()), 1000)
    onCleanup(() => (clearInterval(timer), window.removeEventListener('focus', loadTab)))
  })

  let noticeTimer: ReturnType<typeof setTimeout> | undefined
  const say = (n: Notice | null) => {
    clearTimeout(noticeTimer)
    setNotice(n)
    if (n && !n.action) noticeTimer = setTimeout(() => setNotice(null), NOTICE_MS)
  }
  onCleanup(() => clearTimeout(noticeTimer))
  const fail = (key: Key) => say({ text: t(key), alert: true })

  const live = createMemo(() => (accounts.value() ?? []).filter((a) => a.trashedAt === undefined))
  const host = () => (tab()?.url ? hostOf(tab()!.url!) : null)
  const suggested = createMemo(() => {
    const url = tab()?.url
    const h = history.value()
    return url ? suggestions(live(), url, h ? hostUsage(h, url) : undefined) : []
  })
  const byId = createMemo(() => new Map(live().map((a) => [a.id, a])))
  const shown = createMemo(() => sections(accounts.value() ?? [], query(), suggested()))

  const risk = (url: string, a: Account) => {
    const h = history.value() ?? { hosts: {}, trust: {} }
    return lookalikeRisk(url, a, { filledHosts: filledHosts(h, a.id), trusted: trustedFor(h, a.id), others: live() })
  }

  const action = (p: Promise<unknown>) => p.catch(() => fail('list.actionError'))

  const copy = async (a: Account, code: () => string | null, checked = false): Promise<void> => {
    setPrompt(null)
    const current = await loadTab()
    const url = current?.url ?? null
    if (!checked && url && hostOf(url) && settings.value()?.lookalikeWarning !== false) {
      const r = risk(url, a)
      if (r)
        return void setPrompt({
          id: a.id,
          kind: 'lookalike',
          host: hostOf(url)!,
          like: r.like,
          cancel: 'warn.noCopy',
          trust: () => action(send({ t: 'trust', accountId: a.id, url }).then(() => copy(a, code, true))),
        })
    }
    const text = code()
    if (!text) return fail('list.actionError')
    try {
      await navigator.clipboard.writeText(text)
    } catch {
      return fail('list.actionError')
    }
    setCopied(a.id)
    setAnnounce(t('row.copied'))
    setTimeout(() => (setCopied((id) => (id === a.id ? null : id)), setAnnounce(null)), COPIED_MS)
    send({ t: 'schedule-clear', hash: await sha256Hex(new TextEncoder().encode(text)) }).catch(() => {})
    if (url && hostOf(url)) send({ t: 'record-copy', accountId: a.id, url }).catch(() => {})
    else if (!url && view.kind !== 'popup') say({ text: t('list.unchecked'), alert: false })
  }

  const filled = (r: 'filled' | 'copied' | 'shown') => {
    if (r === 'filled' && (view.kind === 'popup' || view.kind === 'sidepanel')) return window.close()
    say({ text: t(r === 'filled' ? 'fill.filled' : r === 'copied' ? 'fill.copied' : 'fill.shown'), alert: false })
  }

  // The prompt may close the popup, so the fill is parked first and permissions.request runs inside the click.
  const allow = (a: Account, at: Tab & { url: string }, origins: string[], once?: string) => {
    say(null)
    const parked = send({ t: 'park-fill', accountId: a.id, tabId: at.tabId, url: at.url, ...(once ? { once } : {}) })
    chrome.permissions.request({ origins }).then(async (granted) => {
      await parked.catch(() => {})
      if (!granted) {
        await send({ t: 'drop-pending-fill' }).catch(() => {})
        return fail('fill.refused')
      }
      const r = await send({ t: 'run-pending-fill' })
      // null: expired, the tab moved on, or the background already ran it when access arrived.
      if (r) filled(r)
      else say({ text: t('fill.pendingGone'), alert: false })
    }).catch((e) => fail(FILL_ERRORS[reason(e)] ?? 'fill.failed'))
  }

  const fill = async (a: Account, once?: string, trusted = false): Promise<void> => {
    setPrompt(null)
    say(null)
    const at = await loadTab()
    if (!at) return fail('fill.failed')
    try {
      filled(await send({ t: 'fill', accountId: a.id, tabId: at.tabId, ...(once ? { once } : {}) }))
    } catch (e) {
      const why = reason(e)
      const url = at.url
      const h = url ? hostOf(url) : null
      if (why === 'LookalikeError' && url && h && !trusted) {
        const like = risk(url, a)?.like ?? a.issuer
        return void setPrompt({
          id: a.id,
          kind: 'lookalike',
          host: h,
          like,
          cancel: 'warn.noFill',
          trust: () => action(send({ t: 'trust', accountId: a.id, url }).then(() => fill(a, once, true))),
        })
      }
      if (why === 'SiteMismatchError' && h && !once) {
        return void setPrompt({
          id: a.id,
          kind: 'mismatch',
          host: h,
          save: () => action(send({ t: 'edit', id: a.id, patch: { sites: normalizeSites([...a.sites, h]) } }).then(() => fill(a))),
          once: () => fill(a, h),
        })
      }
      if (why === 'SiteAccessError') {
        const origins = accessOrigins(url)
        return say({
          text: t('fill.access'),
          alert: true,
          action: origins && h ? { label: t('fill.allow', { host: h }), run: () => allow(a, { ...at, url: url! }, origins, once) } : undefined,
        })
      }
      fail(FILL_ERRORS[why] ?? 'fill.failed')
    }
  }

  const title = (s: Section) =>
    s.kind === 'matches' ? t('list.matches', { host: host() ?? '' }) : s.kind === 'pinned' ? t('list.pinned') : s.kind === 'all' ? t('list.all') : s.title

  return (
    <section class="screen">
      <header class="bar">
        <h1>{t('list.title')}</h1>
        <button type="button" class="icon-button" aria-label={t('list.add')} title={t('list.add')} onClick={() => props.go({ name: 'add' })}>
          <svg aria-hidden="true" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2">
            <path d="M12 5v14M5 12h14" />
          </svg>
        </button>
        <button type="button" class="icon-button" aria-label={t('list.settings')} title={t('list.settings')} onClick={() => props.go({ name: 'settings' })}>
          <svg aria-hidden="true" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2">
            <circle cx="12" cy="12" r="3" />
            <path d="M19 12a7 7 0 0 0-.1-1.2l2-1.6-2-3.4-2.4 1a7 7 0 0 0-2-1.2L14 3h-4l-.5 2.6a7 7 0 0 0-2 1.2l-2.4-1-2 3.4 2 1.6a7 7 0 0 0 0 2.4l-2 1.6 2 3.4 2.4-1a7 7 0 0 0 2 1.2L10 21h4l.5-2.6a7 7 0 0 0 2-1.2l2.4 1 2-3.4-2-1.6c.1-.4.1-.8.1-1.2z" />
          </svg>
        </button>
      </header>
      <Field label={t('list.search')} type="text" value={query()} onInput={setQuery} />
      <Show when={!props.hasRecoveryCode}>
        <p class="reminder">
          {t('list.reminder')}{' '}
          <button type="button" onClick={() => props.go({ name: 'settings' })}>
            {t('list.reminderAction')}
          </button>
        </p>
      </Show>
      <div class="notice">
        <Alert text={notice()?.alert ? notice()!.text : null} />
        <Status text={notice() && !notice()!.alert ? notice()!.text : null} />
        <Show when={notice()?.action}>{(act) => <button type="button" class="primary" onClick={act().run}>{act().label}</button>}</Show>
        <p class="sr-only" role="status">
          {announce() ?? ''}
        </p>
      </div>
      <Show when={accounts.failed() && !accounts.value()}>
        <Alert text={t('list.loadError')} />
      </Show>
      <Show when={accounts.value() && !shown().length}>
        <p class="hint">{query().trim() ? t('list.noMatch') : t('list.empty')}</p>
      </Show>
      {/* Sections by position and rows by id, so refreshes update rows in place instead of rebuilding them (focus stays put). */}
      <Index each={shown()}>
        {(s) => (
          <section class="group">
            <h2>{title(s())}</h2>
            <ul class="rows">
              <For each={s().accounts.map((a) => a.id)}>
                {(id) => (
                  <Show when={byId().get(id)}>
                    {(a) => (
                      <Row
                        account={a()}
                        now={now() + (offset.value() ?? 0)}
                        highlight={s().kind === 'matches'}
                        copied={copied() === id}
                        copy={(code) => void copy(a(), code)}
                        next={() => action(send({ t: 'next-counter', id }))}
                        menu={[
                          { label: t('row.fill'), run: () => void fill(a()) },
                          { label: t('row.edit'), run: () => props.go({ name: 'edit', id }) },
                          { label: t(a().pinned ? 'row.unpin' : 'row.pin'), run: () => action(send({ t: 'pin', ids: [id], pinned: !a().pinned })) },
                          { label: t('row.trash'), run: () => action(send({ t: 'trash', ids: [id] })) },
                        ]}
                      >
                        <Show when={prompt()?.id === id && prompt()}>{(p) => <PromptBox prompt={p()} close={() => setPrompt(null)} />}</Show>
                      </Row>
                    )}
                  </Show>
                )}
              </For>
            </ul>
          </section>
        )}
      </Index>
    </section>
  )
}

function PromptBox(props: { prompt: Prompt; close: () => void }) {
  const p = props.prompt
  if (p.kind === 'lookalike')
    return (
      <div class="warn" role="alert">
        <p class="warn-title">{t('warn.title')}</p>
        <p>{t('warn.line', { host: p.host, like: p.like })}</p>
        <p>{t('warn.why')}</p>
        <div class="actions">
          <button type="button" ref={focusNow} onClick={props.close}>
            {t(p.cancel)}
          </button>
          <button type="button" onClick={p.trust}>
            {t('warn.trust')}
          </button>
        </div>
      </div>
    )
  return (
    <div class="warn" role="alert">
      <p>{t('mismatch.text', { host: p.host })}</p>
      <div class="actions">
        <button type="button" class="primary" onClick={p.save}>
          {t('mismatch.save')}
        </button>
        <button type="button" onClick={p.once}>
          {t('mismatch.once')}
        </button>
        <button type="button" onClick={props.close}>
          {t('common.cancel')}
        </button>
      </div>
    </div>
  )
}
