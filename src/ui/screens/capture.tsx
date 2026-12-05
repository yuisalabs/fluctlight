import { Match, Show, Switch, createSignal, onCleanup, onMount } from 'solid-js'
import { takeCapture } from '../../background/capture'
import { send } from '../../background/client'
import { draftToWire } from '../../background/protocol'
import type { AccountDraft } from '../../otp/account'
import { decodeQrYielding } from '../../qr/decode'
import { qrBatch, qrStatus, type Batch } from '../add-logic'
import { t, type Key } from '../i18n'
import { pixels, whole } from '../image'
import { Alert, Status } from '../parts'
import { Result, Review, type Outcome } from './add-review'

const MIN_SELECTION = 8
const REGION_SCALE = 2

type Rect = { x: number; y: number; w: number; h: number }

const tick = () => new Promise((r) => setTimeout(r, 0))

async function returnTo(tabId: number | undefined) {
  if (tabId !== undefined) await chrome.tabs.update(tabId, { active: true }).catch(() => {})
  const self = await chrome.tabs.getCurrent().catch(() => undefined)
  if (self?.id !== undefined) await chrome.tabs.remove(self.id).catch(() => window.close())
  else window.close()
}

export function CapturePage(props: { id: string }) {
  const [src, setSrc] = createSignal<string | null>(null)
  const [status, setStatus] = createSignal<Key | null>('capture.scanning')
  const [missing, setMissing] = createSignal(false)
  const [batch, setBatch] = createSignal<Batch | null>(null)
  const [outcome, setOutcome] = createSignal<Outcome | null>(null)
  const [rect, setRect] = createSignal<Rect | null>(null)
  let bitmap: ImageBitmap | null = null
  let token: string | null = null
  let tabId: number | undefined
  let img!: HTMLImageElement
  let decoding = false

  // The screenshot leaves memory once a code is found.
  const drop = () => {
    bitmap?.close()
    bitmap = null
    setSrc(null)
  }
  onCleanup(drop)

  const found = (b: Batch, region: boolean) => {
    if (b.drafts.length) {
      drop()
      setBatch(b)
      return
    }
    const s = qrStatus(b)
    setStatus(region && s === 'capture.select' ? 'capture.notFound' : s)
  }

  onMount(async () => {
    const capture = await takeCapture(props.id).catch(() => null)
    if (!capture) return setMissing(true)
    token = capture.token
    tabId = capture.tabId
    setSrc(capture.image)
    decoding = true
    try {
      bitmap = await createImageBitmap(await (await fetch(capture.image)).blob())
      // Let the screenshot and status paint before the first decoding pass.
      await tick()
      found(qrBatch([{ source: t('capture.source'), texts: await decodeQrYielding(whole(bitmap)) }]), false)
    } catch {
      setStatus('capture.select')
    } finally {
      decoding = false
    }
  })

  let start: { x: number; y: number } | null = null
  const point = (e: PointerEvent) => {
    const box = img.getBoundingClientRect()
    return { x: Math.min(Math.max(e.clientX - box.left, 0), box.width), y: Math.min(Math.max(e.clientY - box.top, 0), box.height) }
  }
  const down = (e: PointerEvent) => {
    if (!bitmap || decoding) return
    e.preventDefault()
    ;(e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId)
    start = point(e)
    setRect(null)
  }
  const move = (e: PointerEvent) => {
    if (!start) return
    const p = point(e)
    setRect({ x: Math.min(start.x, p.x), y: Math.min(start.y, p.y), w: Math.abs(p.x - start.x), h: Math.abs(p.y - start.y) })
  }
  const up = async () => {
    const r = rect()
    start = null
    if (!r || !bitmap || r.w < MIN_SELECTION || r.h < MIN_SELECTION) return setRect(null)
    const k = bitmap.width / img.getBoundingClientRect().width
    const from = { x: r.x * k, y: r.y * k, w: r.w * k, h: r.h * k }
    setStatus('capture.scanning')
    decoding = true
    try {
      const region = pixels(bitmap, from, from.w * REGION_SCALE, from.h * REGION_SCALE)
      found(qrBatch([{ source: t('capture.source'), texts: await decodeQrYielding(region) }]), true)
    } finally {
      decoding = false
      setRect(null)
    }
  }

  // The one-time key is single use; a retry after it is spent needs the vault unlocked.
  const save = (drafts: AccountDraft[]) => {
    const wire = drafts.map(draftToWire)
    const key = token
    token = null
    return key ? send({ t: 'add-with-one-time-key', token: key, drafts: wire }) : send({ t: 'add', drafts: wire })
  }

  const saved = (o: Outcome) => {
    if (o.added > 0 && !o.failures.length) return void returnTo(tabId)
    setBatch(null)
    setOutcome(o)
  }

  return (
    <main>
      <Switch>
        <Match when={outcome()}>{(o) => <Result outcome={o()} done={() => void returnTo(tabId)} />}</Match>
        <Match when={batch()}>{(b) => <Review batch={b()} save={save} done={saved} back={() => void returnTo(tabId)} backLabel={t('capture.close')} />}</Match>
        <Match when={true}>
          <section class="screen">
            <header class="bar">
              <h1>{t('capture.title')}</h1>
              <button type="button" onClick={() => void returnTo(tabId)}>
                {t('capture.close')}
              </button>
            </header>
            <Show when={missing()} fallback={<Status text={status() ? t(status()!) : null} />}>
              <Alert text={t('capture.missing')} />
            </Show>
            <Show when={src()}>
              {(s) => (
                <div class="shot" onPointerDown={down} onPointerMove={move} onPointerUp={() => void up()}>
                  <img ref={img} src={s()} alt={t('capture.image')} draggable={false} />
                  <Show when={rect()}>
                    {(r) => <div class="selection" style={{ left: `${r().x}px`, top: `${r().y}px`, width: `${r().w}px`, height: `${r().h}px` }} />}
                  </Show>
                </div>
              )}
            </Show>
          </section>
        </Match>
      </Switch>
    </main>
  )
}
