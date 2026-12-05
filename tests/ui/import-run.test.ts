import { readFileSync } from 'node:fs'
import { expect, it, vi } from 'vitest'
import { onlyCancelled, runImport, type PickedFile } from '../../src/ui/import-run'

const file = (name: string, size?: number): PickedFile => {
  const bytes = size === undefined ? new Uint8Array(readFileSync(`tests/fixtures/${name}`)) : new Uint8Array(0)
  return { name, size: size ?? bytes.length, bytes: vi.fn(async () => bytes) }
}

it('import: a wrong password asks again with the error, the right one opens the file', async () => {
  const ask = vi.fn().mockResolvedValueOnce('nope').mockResolvedValueOnce('correct horse battery')
  const r = await runImport([file('2fas-encrypted.2fas')], ask)
  expect(ask.mock.calls).toEqual([['2fas-encrypted.2fas', false], ['2fas-encrypted.2fas', true]])
  expect(r.drafts.length).toBeGreaterThan(0)
})

it('import: Cancel reports that file as needing a password and continues with the rest, in order', async () => {
  const seen: string[] = []
  const big = file('huge.json', 10 * 1024 * 1024 + 1)
  const ask = vi.fn(async (name: string) => (seen.push(name), null))
  const plain = file('aegis-plain.json')
  const r = await runImport([file('2fas-encrypted.2fas'), big, plain, file('sda-manifest.json')], ask)
  expect(seen).toEqual(['2fas-encrypted.2fas'])
  expect(big.bytes).not.toHaveBeenCalled()
  const fileLevel = r.failures.filter((f) => f.file).map((f) => [f.source, f.reason])
  expect(fileLevel).toEqual([
    ['2fas-encrypted.2fas', 'needs-password'],
    ['huge.json', 'too-large'],
    ['sda-manifest.json', 'manifest-file'],
  ])
  expect(r.failures.some((f) => !f.file && f.source.startsWith('aegis-plain.json #'))).toBe(true)
  expect(r.drafts.length).toBeGreaterThan(0)
  expect(onlyCancelled(4, r)).toBe(false)
})

it('import: cancelling the only file with nothing else happening just closes the form', async () => {
  const r = await runImport([file('2fas-encrypted.2fas')], async () => null)
  expect(onlyCancelled(1, r)).toBe(true)
})

it('import: an unreadable file is reported by name', async () => {
  const broken: PickedFile = { name: 'gone.json', size: 3, bytes: async () => Promise.reject(new Error('NotReadableError')) }
  const r = await runImport([broken], async () => null)
  expect(r.failures).toEqual([{ source: 'gone.json', reason: 'unreadable', file: true }])
})
