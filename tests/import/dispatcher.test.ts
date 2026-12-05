import { describe, expect, it } from 'vitest'
import { importFile, registerReader } from '../../src/import'
import { noPassword, runText } from './helpers'

describe('importFile', () => {
  it('refuses files over 10 MB', async () => {
    const r = await importFile('big.txt', new Uint8Array(10 * 1024 * 1024 + 1), noPassword)
    expect(r).toEqual({ drafts: [], failures: [{ source: 'big.txt', reason: 'too-large' }] })
  })

  it('reports truncated JSON as corrupt', async () => {
    const r = await runText('x.json', '{"version": 1, "db": {"entries": [')
    expect(r.drafts).toEqual([])
    expect(r.failures).toEqual([{ source: 'x.json', reason: 'corrupt' }])
  })

  it('reports unknown content as unsupported', async () => {
    expect((await runText('x.txt', 'hello world')).failures).toEqual([{ source: 'x.txt', reason: 'unsupported' }])
    expect((await runText('x.json', '{"hello": 1}')).failures).toEqual([{ source: 'x.json', reason: 'unsupported' }])
    expect((await runText('empty.txt', '')).failures[0].reason).toBe('unsupported')
  })

  it('treats a throwing matcher as no match', async () => {
    registerReader({ app: 'Broken', match: () => { throw new Error('boom') }, read: () => [] })
    expect((await runText('x.txt', 'hello world')).failures).toEqual([{ source: 'x.txt', reason: 'unsupported' }])
  })
})
