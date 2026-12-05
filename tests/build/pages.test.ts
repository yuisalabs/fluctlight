// @vitest-environment node
import { existsSync, readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import config from '../../vite.config'

it('the build emits the capture page next to the popup, at the path the background opens', async () => {
  const input = (config as { build: { rollupOptions: { input: Record<string, string> } } }).build.rollupOptions.input
  expect(input.capture).toBe('src/pages/capture.html')
  expect(existsSync(input.capture)).toBe(true)
  expect(readFileSync('src/background/capture.ts', 'utf8')).toContain(`'${input.capture}'`)
})
