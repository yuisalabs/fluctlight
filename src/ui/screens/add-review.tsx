import { For, Show, createMemo, createSignal, createUniqueId } from 'solid-js'
import type { AddResult } from '../../background/protocol'
import type { AccountDraft } from '../../otp/account'
import { confirmDrafts, reasonText, type Batch, type Failure } from '../add-logic'
import { useAccounts } from '../data'
import { t } from '../i18n'
import { Alert, Busy, Field, Status, focusNow } from '../parts'

export type Outcome = AddResult & { failures: Failure[]; capped: boolean }

export const Back = (props: { onClick: () => void; label?: string }) => (
  <button type="button" onClick={() => props.onClick()}>
    {props.label ?? t('common.back')}
  </button>
)

export function Review(props: { batch: Batch; save: (drafts: AccountDraft[]) => Promise<AddResult>; done: (o: Outcome) => void; back: () => void; backLabel?: string }) {
  const accounts = useAccounts()
  const names = props.batch.drafts.map((d) => {
    const [issuer, setIssuer] = createSignal(d.issuer)
    const [name, setName] = createSignal(d.name)
    return { issuer, setIssuer, name, setName }
  })
  const [group, setGroup] = createSignal('')
  const [error, setError] = createSignal<string | null>(null)
  const [busy, setBusy] = createSignal(false)
  const groupsId = createUniqueId()
  const groups = createMemo(() => [...new Set((accounts.value() ?? []).flatMap((a) => (a.group && a.trashedAt === undefined ? [a.group] : [])))])
  const count = props.batch.drafts.length
  const failed = props.batch.failures.length

  const submit = async (e: SubmitEvent) => {
    e.preventDefault()
    if (busy()) return
    setError(null)
    const drafts = confirmDrafts(props.batch.drafts, names.map((n) => ({ issuer: n.issuer(), name: n.name() })), group())
    if (!drafts) return void setError(t('review.groupLong'))
    setBusy(true)
    try {
      props.done({ ...(await props.save(drafts)), failures: props.batch.failures, capped: props.batch.capped })
    } catch {
      setError(t('review.saveFailed'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <form class="screen" onSubmit={submit} novalidate>
      <header class="bar">
        <Back onClick={props.back} label={props.backLabel} />
        <h1>{t('review.title')}</h1>
      </header>
      <For each={names}>
        {(n, i) => (
          <fieldset class="draft">
            <Show when={count > 1}>
              <legend>{t('review.account', { n: i() + 1 })}</legend>
            </Show>
            <Field type="text" label={t('review.issuer')} value={n.issuer()} onInput={n.setIssuer} />
            <Field type="text" label={t('review.name')} value={n.name()} onInput={n.setName} />
          </fieldset>
        )}
      </For>
      <Field type="text" label={t('review.group')} value={group()} onInput={setGroup} list={groupsId} />
      <datalist id={groupsId}>
        <For each={groups()}>{(g) => <option value={g} />}</For>
      </datalist>
      <Show when={failed}>
        <p class="hint">{failed === 1 ? t('review.failedOne') : t('review.failed', { n: failed })}</p>
      </Show>
      <Show when={props.batch.capped}>
        <p class="hint">{t('review.capped')}</p>
      </Show>
      <Alert text={error()} />
      <Busy busy={busy()} label={count === 1 ? t('review.addOne') : t('review.addMany', { n: count })} busyLabel={t('review.saving')} />
    </form>
  )
}

export function Result(props: { outcome: Outcome; done: () => void }) {
  const o = props.outcome
  return (
    <section class="screen">
      <h1>{t('result.title')}</h1>
      <Status text={o.added === 0 ? t('result.none') : o.added === 1 ? t('result.addedOne') : t('result.added', { n: o.added })} />
      <Show when={o.duplicates}>
        <p>{t('result.duplicates', { n: o.duplicates })}</p>
      </Show>
      <Show when={o.capped}>
        <p>{t('review.capped')}</p>
      </Show>
      <Show when={o.failures.length}>
        <p>{t('result.failed', { n: o.failures.length })}</p>
        <ul class="failures">
          <For each={o.failures}>
            {(f) => (
              <li>
                <span class="mono">{f.source}</span>: {reasonText(f)}
              </li>
            )}
          </For>
        </ul>
      </Show>
      <button class="primary" type="button" ref={focusNow} onClick={() => props.done()}>
        {t('result.done')}
      </button>
    </section>
  )
}
