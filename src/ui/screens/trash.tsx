import { For, Show, createEffect, createMemo, createSignal, createUniqueId } from 'solid-js'
import { send } from '../../background/client'
import { useAccounts } from '../data'
import { t } from '../i18n'
import { daysLeft } from '../list-logic'
import { Alert, focusNow } from '../parts'

export function Trash(props: { back: () => void }) {
  const accounts = useAccounts()
  const trashed = createMemo(() => (accounts.value() ?? []).filter((a) => a.trashedAt !== undefined))
  const [busy, setBusy] = createSignal(false)
  const [error, setError] = createSignal<string | null>(null)
  // The ids shown when the confirmation opened: only these are deleted.
  const [confirming, setConfirming] = createSignal<string[] | null>(null)
  const textId = createUniqueId()

  createEffect(() => {
    const ids = confirming()
    const now = trashed().map((a) => a.id)
    if (ids && (ids.length !== now.length || ids.some((id) => !now.includes(id)))) setConfirming(null)
  })

  const run = async (f: () => Promise<void>) => {
    setBusy(true)
    setError(null)
    try {
      await f()
    } catch {
      setError(t('common.generic'))
    } finally {
      setBusy(false)
    }
  }
  const restore = (id: string) =>
    run(async () => {
      const { refused } = await send({ t: 'restore', ids: [id] })
      if (refused.includes(id)) setError(t('trash.duplicate'))
    })
  const empty = (ids: string[]) =>
    run(async () => {
      await send({ t: 'empty-trash', ids })
      setConfirming(null)
    })

  return (
    <section class="screen">
      <header class="bar">
        <button type="button" onClick={props.back}>
          {t('common.back')}
        </button>
        <h1>{t('trash.title')}</h1>
      </header>
      <Show when={accounts.failed() && !accounts.value()}>
        <Alert text={t('trash.loadError')} />
      </Show>
      <Alert text={error()} />
      <Show when={accounts.value() && !trashed().length}>
        <p class="hint">{t('trash.empty')}</p>
      </Show>
      <ul class="rows">
        <For each={trashed()}>
          {(a) => {
            const left = () => daysLeft(a.trashedAt!, Date.now())
            return (
              <li class="row">
                <div class="row-main">
                  <span class="row-text">
                    <span class="row-issuer">{a.issuer}</span>
                    <span class="row-name">{a.name}</span>
                    <span class="hint">{left() === 1 ? t('trash.dayLeft') : t('trash.daysLeft', { n: left() })}</span>
                  </span>
                  <button type="button" disabled={busy()} onClick={() => restore(a.id)}>
                    {t('trash.restore')}
                  </button>
                </div>
              </li>
            )
          }}
        </For>
      </ul>
      <Show when={trashed().length}>
        <Show
          when={confirming()}
          fallback={
            <button type="button" class="danger" disabled={busy()} onClick={() => setConfirming(trashed().map((a) => a.id))}>
              {t('trash.emptyAll', { n: trashed().length })}
            </button>
          }
        >
          {(ids) => (
            <div class="warn" role="alertdialog" aria-labelledby={textId}>
              <p id={textId}>{t('trash.confirmText', { n: ids().length })}</p>
              <div class="actions">
                <button type="button" ref={focusNow} disabled={busy()} onClick={() => setConfirming(null)}>
                  {t('common.cancel')}
                </button>
                <button type="button" class="danger" disabled={busy()} aria-busy={busy() || undefined} onClick={() => empty(ids())}>
                  {t('trash.confirmDelete', { n: ids().length })}
                </button>
              </div>
            </div>
          )}
        </Show>
      </Show>
    </section>
  )
}
