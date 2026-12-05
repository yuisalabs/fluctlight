import { For, Show, createEffect, createMemo, createSignal, createUniqueId } from 'solid-js'
import { send } from '../../background/client'
import { normalizeSite } from '../../accounts/sites'
import { useAccounts } from '../data'
import { reason } from '../forms'
import { t } from '../i18n'
import { Alert, Busy, Field } from '../parts'

const MAX_GROUP = 64

export function Edit(props: { id: string; back: () => void }) {
  const accounts = useAccounts()
  const account = createMemo(() => accounts.value()?.find((a) => a.id === props.id && a.trashedAt === undefined))
  const [issuer, setIssuer] = createSignal('')
  const [name, setName] = createSignal('')
  const [group, setGroup] = createSignal('')
  const [pinned, setPinned] = createSignal(false)
  const [sites, setSites] = createSignal<string[]>([])
  const [site, setSite] = createSignal('')
  const [note, setNote] = createSignal('')
  const [error, setError] = createSignal<string | null>(null)
  const [siteError, setSiteError] = createSignal(false)
  const [busy, setBusy] = createSignal(false)
  const [gone, setGone] = createSignal(false)
  const groupsId = createUniqueId()
  const siteErrorId = createUniqueId()
  const noteId = createUniqueId()
  const groups = createMemo(() => [...new Set((accounts.value() ?? []).flatMap((a) => (a.group ? [a.group] : [])))])

  // The form is filled once; later refreshes from other views must not overwrite what the user is typing.
  let filled = false
  createEffect(() => {
    const a = account()
    if (accounts.value() && !a) setGone(true)
    if (!a || filled) return
    filled = true
    setIssuer(a.issuer)
    setName(a.name)
    setGroup(a.group ?? '')
    setPinned(a.pinned)
    setSites(a.sites)
    setNote(a.note)
  })

  // Returns false when the typed address is invalid.
  const addSite = (): boolean => {
    if (!site().trim()) return true
    const host = normalizeSite(site())
    setSiteError(!host)
    if (!host) return false
    if (!sites().includes(host)) setSites([...sites(), host])
    setSite('')
    return true
  }

  const save = async (e: SubmitEvent) => {
    e.preventDefault()
    if (busy()) return
    setError(null)
    if (!addSite()) return
    if ([...group().trim()].length > MAX_GROUP) return void setError(t('edit.groupLong'))
    setBusy(true)
    try {
      await send({ t: 'edit', id: props.id, patch: { issuer: issuer(), name: name(), group: group(), pinned: pinned(), sites: sites(), note: note() } })
      props.back()
    } catch (err) {
      const why = reason(err)
      if (why === 'AccountMissingError') setGone(true)
      // The wire carries only the error name; group is the only edited field the background can reject.
      else setError(t(why === 'AccountEditError' ? 'edit.groupLong' : 'edit.failed'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <section class="screen">
      <header class="bar">
        <button type="button" onClick={props.back}>
          {t('common.back')}
        </button>
        <h1>{t('edit.title')}</h1>
      </header>
      <Show when={!gone()} fallback={<Alert text={t('edit.gone')} />}>
        <Show when={account()}>
          <form class="screen" onSubmit={save} novalidate>
            <Field label={t('edit.issuer')} type="text" value={issuer()} onInput={setIssuer} autofocus />
            <Field label={t('edit.name')} type="text" value={name()} onInput={setName} />
            <Field label={t('edit.group')} type="text" value={group()} onInput={setGroup} list={groupsId} />
            <datalist id={groupsId}>
              <For each={groups()}>{(g) => <option value={g} />}</For>
            </datalist>
            <label class="check">
              <input type="checkbox" checked={pinned()} onChange={(e) => setPinned(e.currentTarget.checked)} />
              {t('edit.pinned')}
            </label>
            <fieldset class="sites">
              <legend>{t('edit.sites')}</legend>
              <ul>
                <For each={sites()}>
                  {(s) => (
                    <li>
                      <span class="mono">{s}</span>
                      <button type="button" aria-label={t('edit.siteRemove', { host: s })} onClick={() => setSites(sites().filter((x) => x !== s))}>
                        ×
                      </button>
                    </li>
                  )}
                </For>
              </ul>
              <div class="inline">
                <Field
                  label={t('edit.siteInput')}
                  type="text"
                  value={site()}
                  onInput={(v) => (setSite(v), setSiteError(false))}
                  placeholder="example.com"
                  invalid={siteError()}
                  describedBy={siteErrorId}
                  onKeyDown={(e) => e.key === 'Enter' && (e.preventDefault(), addSite())}
                />
                <button type="button" onClick={addSite}>
                  {t('edit.siteAdd')}
                </button>
              </div>
              <Alert id={siteErrorId} text={siteError() ? t('edit.siteInvalid') : null} />
            </fieldset>
            <div class="field">
              <label for={noteId}>{t('edit.note')}</label>
              <textarea id={noteId} rows="3" value={note()} onInput={(e) => setNote(e.currentTarget.value)} />
            </div>
            <Alert text={error()} />
            <Busy busy={busy()} label={t('edit.save')} busyLabel={t('edit.saving')} />
          </form>
        </Show>
      </Show>
    </section>
  )
}
