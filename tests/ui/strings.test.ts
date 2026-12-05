import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { t } from '../../src/ui/i18n'
import { strings } from '../../src/ui/strings.en'

const files = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(join(dir, e.name)) : /\.tsx?$/.test(e.name) ? [join(dir, e.name)] : []))

it('every key used by t() exists in strings.en', () => {
  const used = files('src/ui').flatMap((f) => [...readFileSync(f, 'utf8').matchAll(/\bt\(\s*'([^']+)'/g)].map((m) => m[1]))
  expect(used.length).toBeGreaterThan(10)
  for (const key of used) expect(strings, key).toHaveProperty(key)
})

it('t fills named parameters', () => {
  expect(t('unlock.ruleMinutes', { n: 15 })).toContain('15')
  expect(t('unlock.ruleMinutes', { n: 15 })).not.toContain('{')
})
