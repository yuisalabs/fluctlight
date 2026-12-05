type Rect = { x: number; y: number; w: number; h: number }

// Draws part of a picture into a canvas at the given output size and reads its pixels.
export function pixels(src: CanvasImageSource, from: Rect, w: number, h: number): ImageData {
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(w))
  canvas.height = Math.max(1, Math.round(h))
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  if (!ctx) throw new Error('no canvas')
  ctx.drawImage(src, from.x, from.y, from.w, from.h, 0, 0, canvas.width, canvas.height)
  return ctx.getImageData(0, 0, canvas.width, canvas.height)
}

export const whole = (b: ImageBitmap): ImageData => pixels(b, { x: 0, y: 0, w: b.width, h: b.height }, b.width, b.height)

export function scaled(src: CanvasImageSource, width: number, height: number, side: number): ImageData {
  const k = Math.min(1, side / Math.max(width, height))
  return pixels(src, { x: 0, y: 0, w: width, h: height }, width * k, height * k)
}
