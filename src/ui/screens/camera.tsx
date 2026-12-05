import { For, Show, createSignal, onCleanup, onMount } from 'solid-js'
import { qrBatch, type Batch } from '../add-logic'
import { scanLoop } from '../camera'
import { t, type Key } from '../i18n'
import { Alert, Status } from '../parts'
import { scaled } from '../image'

type State = 'starting' | 'running' | 'stopped' | 'blocked' | 'none' | 'failed'

const ERRORS: Partial<Record<State, Key>> = { blocked: 'camera.blocked', none: 'camera.none', failed: 'camera.failed' }

function failure(e: unknown): State {
  const name = e instanceof DOMException ? e.name : ''
  if (name === 'NotAllowedError' || name === 'SecurityError') return 'blocked'
  if (name === 'NotFoundError' || name === 'OverconstrainedError') return 'none'
  return 'failed'
}

export function CameraScan(props: { next: (b: Batch) => void }) {
  const [state, setState] = createSignal<State>('starting')
  const [microsoft, setMicrosoft] = createSignal(false)
  const [cameras, setCameras] = createSignal<MediaDeviceInfo[]>([])
  const [camera, setCamera] = createSignal('')
  let video!: HTMLVideoElement
  let stream: MediaStream | null = null
  let stopLoop = () => {}
  let run = 0

  const stop = () => {
    run++
    stopLoop()
    stream?.getTracks().forEach((track) => track.stop())
    stream = null
    if (video) video.srcObject = null
    if (state() === 'running' || state() === 'starting') setState('stopped')
  }

  const start = async () => {
    stop()
    const mine = run
    setState('starting')
    setMicrosoft(false)
    try {
      const size = { width: { ideal: 1280 }, height: { ideal: 720 } }
      const s = await navigator.mediaDevices.getUserMedia({ video: camera() ? { ...size, deviceId: { exact: camera() } } : size, audio: false })
      if (mine !== run) return void s.getTracks().forEach((track) => track.stop())
      stream = s
      video.srcObject = s
      await video.play().catch(() => {})
      // A stop() while play() was pending has already released this stream; starting a loop now would leak it.
      if (mine !== run) return
      setState('running')
      stopLoop = scanLoop(
        (side) => (video.readyState >= 2 && video.videoWidth ? scaled(video, video.videoWidth, video.videoHeight, side) : null),
        {
          found: (texts) => {
            stop()
            props.next(qrBatch([{ source: t('add.camera'), texts }]))
          },
          microsoft: () => setMicrosoft(true),
        },
      )
      // Camera names are only listed once access is granted.
      const devices = (await navigator.mediaDevices.enumerateDevices().catch(() => [])).filter((d) => d.kind === 'videoinput')
      if (mine === run) setCameras(devices)
    } catch (e) {
      if (mine === run) setState(failure(e))
    }
  }

  onMount(() => {
    void start()
    const hidden = () => document.visibilityState === 'hidden' && stop()
    document.addEventListener('visibilitychange', hidden)
    onCleanup(() => (document.removeEventListener('visibilitychange', hidden), stop()))
  })

  return (
    <div class="screen">
      <video ref={video} class="camera" muted playsinline aria-label={t('camera.video')} hidden={state() !== 'running'} />
      <Status text={state() === 'starting' ? t('camera.starting') : state() === 'running' ? t(microsoft() ? 'reason.microsoft' : 'camera.hold') : null} />
      <Alert text={ERRORS[state()] ? t(ERRORS[state()]!) : null} />
      <Show when={cameras().length > 1}>
        <div class="field">
          <label for="camera-pick">{t('camera.pick')}</label>
          <select
            id="camera-pick"
            value={camera()}
            onChange={(e) => {
              setCamera(e.currentTarget.value)
              void start()
            }}
          >
            <For each={cameras()}>{(c, i) => <option value={c.deviceId}>{c.label || `${t('camera.pick')} ${i() + 1}`}</option>}</For>
          </select>
        </div>
      </Show>
      <Show when={state() === 'running' || state() === 'starting'} fallback={<button type="button" onClick={() => void start()}>{t('camera.start')}</button>}>
        <button type="button" onClick={stop}>
          {t('camera.stop')}
        </button>
      </Show>
    </div>
  )
}
