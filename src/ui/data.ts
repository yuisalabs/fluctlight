import { createEffect, createSignal } from 'solid-js'
import { send } from '../background/client'
import { fromWire } from '../background/protocol'
import { useView } from './view'

// Re-loads whenever track() changes; a slower older reply never overwrites a newer one, and the last value survives a failure.
export function fetched<T>(track: () => unknown, load: () => Promise<T>) {
  const [value, setValue] = createSignal<T>()
  const [failed, setFailed] = createSignal(false)
  let seq = 0
  createEffect(() => {
    track()
    const mine = ++seq
    load().then(
      (v) => mine === seq && (setValue(() => v), setFailed(false)),
      () => mine === seq && setFailed(true),
    )
  })
  return { value, failed }
}

export function useAccounts() {
  const { changes } = useView()
  return fetched(
    () => changes.vault,
    async () => (await send({ t: 'accounts' })).map(fromWire),
  )
}
