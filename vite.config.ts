import { readFileSync, rmSync } from 'node:fs'
import solid from 'vite-plugin-solid'
import { defineConfig, type Plugin } from 'vite'
import { manifestFor, type ManifestBase, type Target } from './build/manifest'

const target: Target = process.env.TARGET === 'firefox' ? 'firefox' : 'chrome'

const manifest = (): Plugin => ({
  name: 'emit-manifest',
  closeBundle() {
    rmSync(`dist-${target}/manifest.base.json`, { force: true })
  },
  generateBundle() {
    const base = JSON.parse(readFileSync('public/manifest.base.json', 'utf8')) as ManifestBase
    this.emitFile({ type: 'asset', fileName: 'manifest.json', source: JSON.stringify(manifestFor(base, target), null, 2) })
  },
})

// The chip is registered as a classic script, so a shared chunk (an import) would break it silently.
const classicContent = (): Plugin => ({
  name: 'classic-content-script',
  generateBundle(_, bundle) {
    const c = bundle['content.js']
    if (c?.type !== 'chunk') this.error('content.js was not emitted')
    else if (c.imports.length || c.dynamicImports.length || c.exports.length)
      this.error('content.js must be self-contained: no imports, dynamic imports or exports')
  },
})

export default defineConfig({
  plugins: [solid(), manifest(), classicContent()],
  base: '',
  build: {
    outDir: `dist-${target}`,
    emptyOutDir: true,
    target: 'es2022',
    rollupOptions: {
      // The offscreen clipboard page exists only for Chromium; Firefox clears from its background page.
      input: {
        popup: 'src/pages/popup.html',
        capture: 'src/pages/capture.html',
        background: 'src/background/index.ts',
        content: 'src/content/index.ts',
        ...(target === 'chrome' ? { offscreen: 'src/offscreen/clipboard.html' } : {}),
      },
      output: {
        entryFileNames: (chunk) => (['background', 'content'].includes(chunk.name) ? `${chunk.name}.js` : 'assets/[name]-[hash].js'),
      },
    },
  },
})
