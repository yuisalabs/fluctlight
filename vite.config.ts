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

export default defineConfig({
  plugins: [solid(), manifest()],
  base: '',
  build: {
    outDir: `dist-${target}`,
    emptyOutDir: true,
    target: 'es2022',
    rollupOptions: {
      // The offscreen clipboard page exists only for Chromium; Firefox clears from its background page.
      input: {
        popup: 'src/pages/popup.html',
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
