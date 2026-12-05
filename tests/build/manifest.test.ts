import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { manifestFor, type ManifestBase } from '../../build/manifest'

const base = JSON.parse(readFileSync('public/manifest.base.json', 'utf8')) as ManifestBase
const messages = JSON.parse(readFileSync('public/_locales/en/messages.json', 'utf8'))

describe('manifestFor', () => {
  it('chrome target has service_worker, side_panel and offscreen permission', () => {
    const m = manifestFor(base, 'chrome') as any
    expect(m.background.service_worker).toBeTruthy()
    expect(m.background.type).toBe('module')
    expect(m.side_panel.default_path).toBe('src/pages/popup.html?view=sidepanel')
    expect(m.permissions).toContain('offscreen')
    expect(m.permissions).toContain('sidePanel')
    expect(m.minimum_chrome_version).toBe('127')
  })

  it('firefox target has background.scripts, sidebar_action, gecko id xthenticator@xthenticator.dev and no offscreen/sidePanel permission', () => {
    const m = manifestFor(base, 'firefox') as any
    expect(m.background.scripts).toBeTruthy()
    expect(m.sidebar_action.default_panel).toBe('src/pages/popup.html?view=sidepanel')
    expect(m.browser_specific_settings.gecko.id).toBe('xthenticator@xthenticator.dev')
    expect(m.browser_specific_settings.gecko.strict_min_version).toBe('153.0')
    expect(m.permissions).not.toContain('offscreen')
    expect(m.permissions).not.toContain('sidePanel')
    expect(m.side_panel).toBeUndefined()
  })

  it('every __MSG_x__ in the manifest exists in _locales/en', () => {
    for (const target of ['chrome', 'firefox'] as const) {
      const used = [...JSON.stringify(manifestFor(base, target)).matchAll(/__MSG_(\w+)__/g)].map((x) => x[1])
      expect(used.length).toBeGreaterThan(0)
      for (const key of used) expect(messages).toHaveProperty(key)
    }
  })
})
