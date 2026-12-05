import { Match, Switch, createSignal, onMount } from 'solid-js'
import { send } from '../../background/client'
import type { ChipConfirm, FillOutcome } from '../../background/chip'
import { reason } from '../forms'
import { t, type Key } from '../i18n'
import { Alert, focusNow } from '../parts'

const OUTCOMES: Record<Exclude<FillOutcome, 'filled'>, Key> = {
  locked: 'confirm.locked',
  lookalike: 'confirm.lookalike',
  'not-found': 'confirm.missing',
  failed: 'confirm.failed',
}

const label = (c: ChipConfirm) => [c.issuer, c.name].filter(Boolean).join(' – ') || '?'

// Spec 16.5: confirms a chip pick of an account not saved for the site. Single use; a newer pick makes this window stale.
export function ConfirmChip(props: { parkId: string | null }) {
  const [pick, setPick] = createSignal<ChipConfirm | null>(null)
  const [stage, setStage] = createSignal<'loading' | 'ask' | 'remember' | 'done'>('loading')
  const [message, setMessage] = createSignal<string | null>(null)
  const [busy, setBusy] = createSignal(false)

  const finish = (key: Key) => (setMessage(t(key)), setStage('done'))
  const current = () => (props.parkId ? send({ t: 'get-chip-confirm', parkId: props.parkId }) : Promise.resolve(null))

  onMount(() =>
    current().then(
      (c) => (c ? (setPick(c), setStage('ask')) : finish('confirm.expired')),
      // A lock sends the whole view to the unlock screen, which mounts this screen again afterwards.
      (e) => reason(e) !== 'LockedError' && finish('confirm.failed'),
    ),
  )

  const confirm = async () => {
    const id = props.parkId!
    setBusy(true)
    try {
      if (!(await current())) return finish('confirm.expired')
      const r = await send({ t: 'confirm-chip-fill', parkId: id })
      if (r !== 'filled') return finish(OUTCOMES[r])
      if (pick()!.topLevel) setStage('remember')
      else window.close()
    } catch {
      finish('confirm.failed')
    } finally {
      setBusy(false)
    }
  }

  const cancel = async () => {
    setBusy(true)
    await send({ t: 'cancel-chip-fill', parkId: props.parkId! }).catch(() => {})
    window.close()
  }

  const remember = async () => {
    const p = pick()!
    setBusy(true)
    await send({ t: 'remember-chip-site', tabId: p.tabId, accountId: p.accountId }).catch(() => {})
    window.close()
  }

  return (
    <section class="screen">
      <Switch>
        <Match when={stage() === 'ask' && pick()}>
          {(p) => (
            <>
              <h1>{t('confirm.title')}</h1>
              <p>{t('confirm.text', { account: label(p()), host: p().host })}</p>
              <p class="hint">{t('confirm.why')}</p>
              <div class="actions">
                <button type="button" class="primary" disabled={busy()} aria-busy={busy() || undefined} onClick={confirm}>
                  {t('confirm.ok')}
                </button>
                <button type="button" ref={focusNow} disabled={busy()} onClick={cancel}>
                  {t('common.cancel')}
                </button>
              </div>
            </>
          )}
        </Match>
        <Match when={stage() === 'remember' && pick()}>
          {(p) => (
            <>
              <p>{t('confirm.remember', { host: p().host, account: label(p()) })}</p>
              <div class="actions">
                <button type="button" class="primary" ref={focusNow} disabled={busy()} onClick={remember}>
                  {t('confirm.yes')}
                </button>
                <button type="button" disabled={busy()} onClick={() => window.close()}>
                  {t('confirm.no')}
                </button>
              </div>
            </>
          )}
        </Match>
        <Match when={stage() === 'done'}>
          <Alert text={message()} />
          <button type="button" ref={focusNow} onClick={() => window.close()}>
            {t('confirm.close')}
          </button>
        </Match>
      </Switch>
    </section>
  )
}
