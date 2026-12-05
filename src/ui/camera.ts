import { classifyQr } from '../qr/classify'
import { decodeQr } from '../qr/decode'

export const CAMERA_INTERVAL = 200
export const CAMERA_SIDE = 960
export const CAMERA_MAX = 4

const isAuth = (s: string) => ['otpauth', 'migration'].includes(classifyQr(s))

// Spec 8.3: fast mode keeps each tick short; the loop ends on the first authenticator QR.
export function scanLoop(grab: (side: number) => ImageData | null, on: { found: (texts: string[]) => void; microsoft: () => void }): () => void {
  const timer = setInterval(() => {
    const frame = grab(CAMERA_SIDE)
    if (!frame) return
    const texts = decodeQr(frame, CAMERA_MAX, { thorough: false })
    if (texts.some(isAuth)) {
      clearInterval(timer)
      on.found(texts.filter(isAuth))
    } else if (texts.some((s) => classifyQr(s) === 'microsoft-app-only')) on.microsoft()
  }, CAMERA_INTERVAL)
  return () => clearInterval(timer)
}
