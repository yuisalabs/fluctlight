<p align="center">
  <img src="public/icons/fluctlight-app-icon-full-circle.svg" width="96" height="96" alt="Fluctlight icon">
</p>

<h1 align="center">Fluctlight</h1>

A 2FA authenticator browser extension for Chromium and Firefox. Build with `bun run build`, load `dist-chrome` or `dist-firefox` as an unpacked extension.

## Privacy

No account or browsing data leaves the device. The vault, settings and backups stay in the browser's local extension storage.

The only network requests are the optional clock check (Settings, on by default), which asks three public time sources for the current time and sends no account data: `www.cloudflare.com`, `time.akamai.com` and `en.wikipedia.org` (see `src/background/clock.ts`). Turn it off in Settings to use the device clock as it is.
