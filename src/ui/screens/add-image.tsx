import { createSignal, onCleanup, onMount } from 'solid-js'
import { decodeQrYielding } from '../../qr/decode'
import { qrBatch, type Batch } from '../add-logic'
import { t } from '../i18n'
import { whole } from '../image'

const tick = () => new Promise((r) => setTimeout(r, 0))

async function texts(file: Blob): Promise<string[] | null> {
  let bmp: ImageBitmap
  try {
    bmp = await createImageBitmap(file)
  } catch (e) {
    console.error("image open failed", e)
    return null
  }
  try {
    return await decodeQrYielding(whole(bmp))
  } catch (e) {
    console.error("qr decode failed", e)
    return null
  } finally {
    bmp.close()
  }
}

// chooseInTask: in the toolbar popup a file dialog would close it, so choosing continues in the task window.
export function ImageForm(props: { next: (b: Batch) => void; chooseInTask?: () => void }) {
  const [busy, setBusy] = createSignal(false)
  let input!: HTMLInputElement

  const read = async (files: { name: string; blob: Blob }[]) => {
    if (busy() || !files.length) return
    setBusy(true)
    const found: { source: string; texts: string[] | null }[] = []
    for (const f of files) {
      // Decoding is synchronous; yielding first lets the busy state paint.
      await tick()
      found.push({ source: f.name, texts: await texts(f.blob) })
    }
    setBusy(false)
    props.next(qrBatch(found))
  }

  onMount(() => {
    const paste = (e: ClipboardEvent) => {
      const items = [...(e.clipboardData?.items ?? [])].filter((i) => i.type.startsWith('image/'))
      const blobs = items.flatMap((i) => i.getAsFile() ?? [])
      if (!blobs.length) return
      e.preventDefault()
      void read(blobs.map((blob) => ({ name: t('image.pasted'), blob })))
    }
    document.addEventListener('paste', paste)
    onCleanup(() => document.removeEventListener('paste', paste))
  })

  return (
    <div class="screen">
      <p class="hint">{t('image.hint')}</p>
      <input
        ref={input}
        class="sr-only"
        type="file"
        accept="image/*"
        multiple
        tabindex={-1}
        aria-hidden="true"
        onChange={(e) => {
          const files = [...(e.currentTarget.files ?? [])].map((blob) => ({ name: blob.name, blob }))
          e.currentTarget.value = ''
          void read(files)
        }}
      />
      <button class="primary" type="button" disabled={busy()} aria-busy={busy() || undefined} onClick={() => (props.chooseInTask ? props.chooseInTask() : input.click())}>
        {busy() ? t('image.reading') : t('image.choose')}
      </button>
    </div>
  )
}
