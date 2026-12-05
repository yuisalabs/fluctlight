import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

// A real browser rasterizes the SVG so the PNGs match it exactly.
// shortcut: needs a local Chrome/Edge (set CHROME to its path), switch to @resvg/resvg-js for CI.
const chrome = process.env.CHROME ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe'
const svg = pathToFileURL(resolve('public/icons/fluctlight-app-icon-full-circle.svg')).href
const dir = mkdtempSync(join(tmpdir(), 'icons-'))

try {
  for (const size of [16, 48, 128]) {
    const page = join(dir, `${size}.html`)
    writeFileSync(page, `<body style="margin:0;background:transparent"><img src="${svg}" width="${size}" height="${size}" style="display:block">`)
    execFileSync(chrome, [
      '--headless', '--disable-gpu', '--hide-scrollbars', '--force-device-scale-factor=1',
      '--default-background-color=00000000', `--window-size=${size},${size}`,
      `--screenshot=${resolve(`public/icons/${size}.png`)}`, pathToFileURL(page).href,
    ], { stdio: 'ignore' })
  }
} finally {
  rmSync(dir, { recursive: true, force: true })
}
