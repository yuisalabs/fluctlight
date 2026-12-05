import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { base32Decode } from '../../src/otp/base32'
import { importFile } from '../../src/import'

export const fixture = (name: string) => new Uint8Array(readFileSync(join(__dirname, '..', 'fixtures', name)))
export const noPassword = async () => null as string | null
export const run = (name: string, bytes = fixture(name)) => importFile(name, bytes, noPassword)
export const runText = (name: string, text: string) => run(name, new TextEncoder().encode(text))
export const b32 = base32Decode
export const ascii = (s: string) => Uint8Array.from(new TextEncoder().encode(s))
export const P1 = 'JBSWY3DPEHPK3PXP'
export const P2 = 'GEZDGNBVGY3TQOJQ'
export const P3 = 'MFRGGZDFMZTWQ2LK'

export const PASSWORD = 'correct horse battery'
/** Answers each prompt from `answers` in turn (null cancels) and records the `wrong` flag of every prompt. */
export function asker(...answers: (string | null)[]) {
  const prompts: boolean[] = []
  const ask = async (wrong?: boolean) => {
    prompts.push(wrong ?? false)
    return answers.shift() ?? null
  }
  return { ask, prompts }
}
export const runWith = (name: string, ask: () => Promise<string | null>, bytes = fixture(name)) => importFile(name, bytes, ask)
export const asBytes = (value: unknown) => new TextEncoder().encode(JSON.stringify(value))
export const reasons = (r: { failures: { source: string; reason: string }[] }) => r.failures.map((f) => [f.source, f.reason])
