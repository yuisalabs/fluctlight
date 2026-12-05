import { applyOffset, estimateOffset, type ClockSample } from '../otp/clock'
import { getSettings } from '../settings'

const TIMEOUT_MS = 3000
const FINE_TTL = 6 * 3_600_000
const CORRECTED_TTL = 5 * 60_000

// Three operators that answer CORS requests from any origin, so no host permission is needed.
export const CLOCK_SOURCES: { url: string; parse: (body: string) => number }[] = [
  { url: 'https://www.cloudflare.com/cdn-cgi/trace', parse: (b) => Number(/^ts=([\d.]+)$/m.exec(b)?.[1]) * 1000 },
  { url: 'https://time.akamai.com/', parse: (b) => Number(b.trim()) * 1000 },
  {
    url: 'https://en.wikipedia.org/w/api.php?action=query&format=json&origin=*&curtimestamp=1',
    parse: (b) => Date.parse((JSON.parse(b) as { curtimestamp?: string }).curtimestamp ?? ''),
  },
]

type Measurement = { at: number; offsetMs: number; fine: boolean }

async function sample(source: (typeof CLOCK_SOURCES)[number]): Promise<ClockSample | null> {
  try {
    const sent = Date.now()
    const res = await fetch(source.url, { cache: 'no-store', credentials: 'omit', signal: AbortSignal.timeout(TIMEOUT_MS) })
    const server = source.parse(await res.text())
    const rttMs = Date.now() - sent
    return res.ok && Number.isFinite(server) ? { offsetMs: server - (sent + rttMs / 2), rttMs } : null
  } catch {
    return null
  }
}

async function measure(): Promise<number> {
  const samples = (await Promise.all(CLOCK_SOURCES.map(sample))).filter((s) => s !== null)
  const estimate = estimateOffset(samples)
  const offsetMs = applyOffset(estimate)
  const m: Measurement = { at: Date.now(), offsetMs, fine: estimate !== null && offsetMs === 0 }
  await chrome.storage.session.set({ clock: m })
  return offsetMs
}

let inFlight: Promise<number> | null = null

// Milliseconds to add to Date.now() for code generation; 0 when correction is off or not needed.
export async function clockOffset(): Promise<number> {
  if (!(await getSettings()).clockCorrection) return 0
  const m = (await chrome.storage.session.get('clock')).clock as Measurement | undefined
  const now = Date.now()
  if (m && m.at <= now && now - m.at < (m.fine ? FINE_TTL : CORRECTED_TTL)) return m.offsetMs
  inFlight ??= measure().finally(() => (inFlight = null))
  return inFlight
}
