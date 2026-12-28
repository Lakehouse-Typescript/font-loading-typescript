import { decodeFont, type DecodedFont } from "./decode.js"
import { parseFontQuery, weightNumber, type FontQuery, type FontRule, type Interval } from "./css.js"
export * from "./css.js"
export * from "./decode.js"

export interface FontLoadOptions {
  fetch: (url: string, signal?: AbortSignal) => Promise<Uint8Array>
  local?: (name: string) => Uint8Array | undefined
  signal?: AbortSignal
  maxFontBytes?: number
  maxDecodedBytes?: number
  concurrency?: number
}
export interface FontFailure {
  url: string
  message: string
}
export interface FontFace {
  readonly rule: FontRule
  readonly status: "loading" | "loaded" | "error"
  readonly font?: DecodedFont
  readonly error?: FontFailure
  readonly url?: string
}
type MutableFace = { -readonly [K in keyof FontFace]: FontFace[K] }

const widths: Record<string, number> = {
  "ultra-condensed": 50,
  "extra-condensed": 62.5,
  condensed: 75,
  "semi-condensed": 87.5,
  normal: 100,
  "semi-expanded": 112.5,
  expanded: 125,
  "extra-expanded": 150,
  "ultra-expanded": 200,
}
function stretch(value: string) {
  return widths[value] ?? (value.endsWith("%") ? parseFloat(value) : 100)
}
function widthDistance(target: number, face: string) {
  const value = stretch(face)
  return Math.abs(target - value) + ((target <= 100 ? value > target : value < target) ? 1e4 : 0)
}
function styleDistance(target: string, style: string) {
  const order =
    target === "italic"
      ? ["italic", "oblique", "normal"]
      : target.startsWith("oblique")
        ? ["oblique", "italic", "normal"]
        : ["normal", "oblique", "italic"]
  return order.indexOf(style.split(" ")[0])
}
function weightDistance(target: number, [min, max]: Interval) {
  if (target >= min && target <= max) return 0
  if (target < 400) return max < target ? target - max : 1000 + min - target
  if (target > 500) return min > target ? min - target : 1000 + target - max
  // Between 400 and 500, search toward 500, then lighter, then heavier.
  if (min > target && min <= 500) return min - target
  return max < target ? 1000 + target - max : 2000 + min - target
}
function best<T>(items: readonly T[], rank: (item: T) => number) {
  let distance = Infinity
  const result: T[] = []
  for (const item of items) {
    const n = rank(item)
    if (n < distance) {
      distance = n
      result.length = 0
    }
    if (n === distance) result.push(item)
  }
  return result
}

function matches(faces: readonly FontFace[], query: FontQuery, text?: string) {
  const target = weightNumber(query.weight)
  if (!Number.isFinite(target)) throw new SyntaxError("Expected a CSS font weight from 1 to 1000")
  const output = new Set<FontFace>()
  for (const family of query.families) {
    const name = family.trim().toLowerCase()
    let group = faces.filter((face) => face.rule.family.toLowerCase() === name)
    group = best(group, (face) => widthDistance(stretch(query.stretch ?? "normal"), face.rule.stretch))
    group = best(group, (face) => styleDistance(query.style ?? "normal", face.rule.style))
    group = best(group, (face) => weightDistance(target, face.rule.weights))
    group.reverse()
    if (text === undefined) {
      for (const face of group) output.add(face)
    } else {
      for (const char of text) {
        const cp = char.codePointAt(0)!
        const face = group.find((face) => face.rule.ranges.some(([a, b]) => a <= cp && cp <= b))
        if (face) output.add(face)
      }
    }
  }
  return [...output]
}

function request(url: string, options: FontLoadOptions) {
  const { signal } = options
  if (!signal) return options.fetch(url)
  signal.throwIfAborted()
  return new Promise<Uint8Array>((resolve, reject) => {
    const cancel = () => reject(signal.reason)
    signal.addEventListener("abort", cancel, { once: true })
    Promise.resolve()
      .then(() => {
        signal.throwIfAborted()
        return options.fetch(url, signal)
      })
      .then(resolve, reject)
      .finally(() => signal.removeEventListener("abort", cancel))
  })
}

async function load(faces: MutableFace[], options: FontLoadOptions) {
  const {
    signal,
    maxFontBytes = 16 * 1024 * 1024,
    maxDecodedBytes = 32 * 1024 * 1024,
    concurrency = 4,
  } = options
  for (const n of [maxFontBytes, maxDecodedBytes, concurrency])
    if (!Number.isSafeInteger(n) || n <= 0) throw new RangeError("Expected positive integer font limits")
  if (concurrency > 32) throw new RangeError("Font concurrency exceeds 32")
  signal?.throwIfAborted()
  const cache = new Map<string, Promise<DecodedFont>>()
  let remaining = maxDecodedBytes
  async function acquire(url: string, local?: string) {
    if (remaining <= 0) throw new RangeError("Decoded font byte limit reached")
    const bytes = local !== undefined ? options.local?.(local) : await request(url, options)
    signal?.throwIfAborted()
    if (!bytes) throw new Error("Local font is unavailable")
    const font = await decodeFont(bytes, Math.min(maxFontBytes, remaining))
    if (font.data.length > remaining) throw new RangeError("Decoded font byte limit reached")
    remaining -= font.data.length
    return font
  }
  const queue = faces.values()
  async function worker() {
    for (const face of queue) {
      const rule = face.rule
      let failure: FontFailure | undefined
      for (const source of rule.sources) {
        signal?.throwIfAborted()
        const local = source.type === "local"
        let url = local ? "local(" + source.value + ")" : source.value
        try {
          if (!local) {
            const target = new URL(url, rule.baseURL || undefined)
            target.hash = ""
            url = target.href
            if (target.protocol === "file:" && rule.baseURL && new URL(rule.baseURL).protocol !== "file:")
              throw new Error("Only local stylesheets can reference files")
          }
          let pending = cache.get(url)
          if (!pending) {
            pending = acquire(url, local ? source.value : undefined)
            cache.set(url, pending)
          }
          face.font = await pending
          signal?.throwIfAborted()
          face.url = url
          face.status = "loaded"
          break
        } catch (error) {
          signal?.throwIfAborted()
          failure = {
            url: url.length > 512 ? url.slice(0, 509) + "..." : url,
            message: error instanceof Error ? error.message : String(error),
          }
        }
      }
      if (!face.font) {
        face.status = "error"
        face.error = failure ?? { url: rule.baseURL, message: "No supported font source for " + rule.family }
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(faces.length, concurrency) }, worker))
  signal?.throwIfAborted()
}

/** Each set owns its source cache, decoded-byte budget, and completion lifecycle. */
export class FontCatalog {
  readonly faces: readonly FontFace[]
  readonly ready: Promise<this>
  #loading: boolean
  constructor(rules: readonly FontRule[], options: FontLoadOptions) {
    if (rules.length > 256) throw new RangeError("Font face limit exceeds 256")
    const faces: MutableFace[] = rules.map((rule) => ({ rule, status: "loading" }))
    this.faces = faces
    this.#loading = faces.length > 0
    this.ready = load(faces, options)
      .then(() => this)
      .finally(() => {
        this.#loading = false
      })
  }
  get status() {
    return this.#loading ? ("loading" as const) : ("loaded" as const)
  }
  get errors() {
    return this.faces.flatMap((face) => (face.error ? [face.error] : []))
  }
  match(query: FontQuery | string, text?: string, include?: (face: FontFace) => boolean): FontFace[] {
    return matches(
      include ? this.faces.filter(include) : this.faces,
      typeof query === "string" ? parseFontQuery(query) : query,
      text,
    )
  }
  check(font: string, text = " ") {
    return this.match(font, text).every((face) => face.status === "loaded")
  }
  async load(font: string, text = " ") {
    const matching = this.match(font, text)
    await this.ready
    for (const face of matching) if (face.error) throw new DOMException(face.error.message, "NetworkError")
    return matching
  }
}
