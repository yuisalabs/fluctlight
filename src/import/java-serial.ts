import { FileFailure } from './registry'

// Reads the subset of the Java object serialization stream that a SharedPreferences map uses
// (java.util.HashMap and boxed values). Everything else is a damaged file.
const MAX_DEPTH = 32
const MAX_CHAIN = 8
const BASE_HANDLE = 0x7e0000
const PRIMITIVE_SIZE: Record<string, number> = { B: 1, C: 2, D: 8, F: 4, I: 4, J: 8, S: 2, Z: 1 }

type ClassDesc = { name: string; flags: number; fields: { type: string; name: string }[]; superclass: ClassDesc | null }
type JavaObject = { cls: ClassDesc; annotations: Map<string, unknown[]> }

const bad = (): never => {
  throw new FileFailure('corrupt')
}

function modifiedUtf8(b: Uint8Array): string {
  let s = ''
  for (let i = 0; i < b.length; ) {
    const c = b[i++]!
    if (c < 0x80) s += String.fromCharCode(c)
    else if ((c & 0xe0) === 0xc0 && i < b.length) s += String.fromCharCode(((c & 0x1f) << 6) | (b[i++]! & 0x3f))
    else if ((c & 0xf0) === 0xe0 && i + 1 < b.length) s += String.fromCharCode(((c & 0x0f) << 12) | ((b[i++]! & 0x3f) << 6) | (b[i++]! & 0x3f))
    else bad()
  }
  return s
}

class Reader {
  pos = 4
  private handles: unknown[] = []
  private view: DataView
  constructor(private b: Uint8Array) {
    this.view = new DataView(b.buffer, b.byteOffset, b.byteLength)
  }

  private take(n: number): number {
    if (n < 0 || this.pos + n > this.b.length) bad()
    this.pos += n
    return this.pos - n
  }
  private u8 = () => this.b[this.take(1)]!
  private u16 = () => this.view.getUint16(this.take(2))
  private i32 = () => this.view.getInt32(this.take(4))
  private text(n: number) {
    return modifiedUtf8(this.b.subarray(this.take(n), this.pos))
  }
  private handle<T>(v: T): T {
    this.handles.push(v)
    return v
  }

  content(depth = 0): unknown {
    if (depth > MAX_DEPTH) bad()
    const tag = this.u8()
    switch (tag) {
      case 0x70:
        return null
      case 0x71:
        return this.reference()
      case 0x74:
        return this.handle(this.text(this.u16()))
      case 0x7c: {
        if (this.i32() !== 0) bad()
        return this.handle(this.text(this.i32()))
      }
      case 0x73:
        return this.object(depth)
      default:
        return bad()
    }
  }

  private reference(): unknown {
    const i = this.i32() - BASE_HANDLE
    if (i < 0 || i >= this.handles.length) bad()
    return this.handles[i]
  }

  private classDesc(depth: number): ClassDesc | null {
    if (depth > MAX_DEPTH) bad()
    const tag = this.u8()
    if (tag === 0x70) return null
    if (tag === 0x71) return this.reference() as ClassDesc
    if (tag !== 0x72) bad()
    const cls: ClassDesc = { name: this.text(this.u16()), flags: 0, fields: [], superclass: null }
    this.take(8)
    this.handle(cls)
    cls.flags = this.u8()
    for (let n = this.u16(); n > 0; n--) {
      const type = String.fromCharCode(this.u8())
      const name = this.text(this.u16())
      if (type === 'L' || type === '[') this.content(depth + 1)
      else if (!(type in PRIMITIVE_SIZE)) bad()
      cls.fields.push({ type, name })
    }
    this.annotation(depth + 1)
    cls.superclass = this.classDesc(depth + 1)
    return cls
  }

  /** Block data and objects up to the end marker. */
  private annotation(depth: number): unknown[] {
    const items: unknown[] = []
    for (;;) {
      const next = this.b[this.pos]
      if (next === undefined) bad()
      if (next === 0x78) return (this.pos++, items)
      if (next === 0x77) {
        this.pos++
        items.push(this.b.subarray(this.take(this.u8()), this.pos))
      } else items.push(this.content(depth + 1))
    }
  }

  private object(depth: number): JavaObject {
    const cls = this.classDesc(depth + 1) ?? bad()
    const obj: JavaObject = { cls, annotations: new Map() }
    this.handle(obj)
    const chain: ClassDesc[] = []
    for (let c: ClassDesc | null = cls; c; c = c.superclass) {
      if (chain.length >= MAX_CHAIN || chain.includes(c)) bad()
      chain.unshift(c)
    }
    for (const c of chain) {
      if (c.flags & 0x04 || !(c.flags & 0x02)) bad()
      for (const f of c.fields) {
        if (f.type === 'L' || f.type === '[') this.content(depth + 1)
        else this.take(PRIMITIVE_SIZE[f.type]!)
      }
      if (c.flags & 0x01) obj.annotations.set(c.name, this.annotation(depth + 1))
    }
    return obj
  }
}

/** String entries of a serialised java.util.HashMap; other value types are skipped. */
export function readJavaStringMap(bytes: Uint8Array): Map<string, string> {
  const root = new Reader(bytes).content()
  const items = (root as JavaObject | null)?.annotations?.get('java.util.HashMap')
  if (!items) bad()
  const out = new Map<string, string>()
  for (let i = 1; i + 1 < items!.length; i += 2) {
    const [k, v] = [items![i], items![i + 1]]
    if (typeof k === 'string' && typeof v === 'string') out.set(k, v)
  }
  return out
}
