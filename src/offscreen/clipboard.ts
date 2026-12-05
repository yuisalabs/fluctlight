import { sha256Hex } from '../crypto/aead'
import { isObject } from '../import/common'

export const CLEAR_MESSAGE = 'offscreen-clear-clipboard'

const hashOf = (text: string) => sha256Hex(new TextEncoder().encode(text))

function read(): string {
  const t = document.createElement('textarea')
  document.body.append(t)
  t.focus()
  document.execCommand('paste')
  const value = t.value
  t.remove()
  return value
}

// Clears only when the clipboard still holds the copied text; the re-check and the clear run with no await between them.
export async function clearClipboardIf(hash: string): Promise<boolean> {
  const first = read()
  if ((await hashOf(first)) !== hash || read() !== first) return false
  const blank = (e: ClipboardEvent) => {
    e.clipboardData?.setData('text/plain', '')
    e.preventDefault()
  }
  document.addEventListener('copy', blank)
  try {
    return document.execCommand('copy')
  } finally {
    document.removeEventListener('copy', blank)
  }
}

export function installOffscreenClipboard(): void {
  chrome.runtime.onMessage.addListener((msg, sender, reply) => {
    if (sender.id !== chrome.runtime.id || !isObject(msg) || msg.t !== CLEAR_MESSAGE || typeof msg.hash !== 'string') return false
    clearClipboardIf(msg.hash).then(reply, () => reply(false))
    return true
  })
}
