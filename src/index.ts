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
export interface LoadedFontFace {
  readonly rule: FontRule
  readonly status: "loaded"
  readonly font: DecodedFont
  readonly url: string
  readonly error?: never
}
export interface FailedFontFace {
  readonly rule: FontRule
  readonly status: "error"
  readonly font?: never
  readonly url?: never
  readonly error: FontFailure
}
export interface LoadingFontFace {
  readonly rule: FontRule
  readonly status: "loading"
  readonly font?: never
  readonly url?: never
  readonly error?: never
}
export type FontFace = LoadingFontFace | LoadedFontFace | FailedFontFace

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
  if (Object.hasOwn(widths, value)) return widths[value]
  const width = value.endsWith("%") ? Number(value.slice(0, -1)) : NaN
  return Number.isFinite(width) && width >= 0 ? width : 100
}
function nearestWidth(target: number, descriptor: string) {
  if (!/\s/.test(descriptor)) return stretch(descriptor)
  const [a, b] = descriptor.split(/\s+/).map(stretch)
  return Math.max(Math.min(a, b), Math.min(target, Math.max(a, b)))
}
function matchWidth(faces: FontFace[], target: number) {
  if (faces.length < 2 || faces.every((face) => face.rule.stretch === faces[0].rule.stretch)) return faces
  // At or below normal, exhaust narrower widths first. Above normal
  // the direction reverses. Each range contributes its closest width.
  const result: FontFace[] = []
  let preferred = false,
    distance = Infinity
  for (const face of faces) {
    const width = nearestWidth(target, face.rule.stretch)
    const first = target <= 100 ? width <= target : width >= target
    const d = Math.abs(target - width)
    if (first !== preferred ? first : d < distance) {
      preferred = first
      distance = d
      result.length = 0
    }
    if (first === preferred && d === distance) result.push(face)
  }
  return result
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
  const width = stretch(query.stretch?.trim().toLowerCase() ?? "normal")
  const output = new Set<FontFace>()
  for (const family of query.families) {
    const name = family.trim().toLowerCase()
    let group = faces.filter((face) => face.rule.family.toLowerCase() === name)
    if (!group.length) continue
    group = matchWidth(group, width)
    group = best(group, (face) => styleDistance(query.style ?? "normal", face.rule.style))
    group = best(group, (face) => weightDistance(target, face.rule.weights))
    group.reverse()
    if (text === undefined) {
      for (const face of group) output.add(face)
    } else {
      const start = output.size
      // Repeated labels only need one range lookup per distinct scalar.
      // Keep the working set bounded even for large multilingual inputs.
      const seen = text.length >= 32 ? new Set<number>() : undefined
      for (const char of text) {
        const cp = char.codePointAt(0)!
        if (seen?.has(cp)) continue
        if (seen && seen.size < 512) seen.add(cp)
        const face = group.find((face) => face.rule.ranges.some(([a, b]) => a <= cp && cp <= b))
        if (face) output.add(face)
        if (output.size - start === group.length) break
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

async function load(faces: FontFace[], options: FontLoadOptions) {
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
          const font = await pending
          signal?.throwIfAborted()
          Object.assign(face, { status: "loaded", font, url } satisfies Omit<LoadedFontFace, "rule">)
          break
        } catch (error) {
          signal?.throwIfAborted()
          failure = {
            url: url.length > 512 ? url.slice(0, 509) + "..." : url,
            message: error instanceof Error ? error.message : String(error),
          }
        }
      }
      if (face.status !== "loaded") {
        const error = failure ?? { url: rule.baseURL, message: "No supported font source for " + rule.family }
        Object.assign(face, { status: "error", error } satisfies Omit<FailedFontFace, "rule">)
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(faces.length, concurrency) }, worker))
  signal?.throwIfAborted()
}

function assertLoaded(faces: FontFace[]): asserts faces is LoadedFontFace[] {
  for (const face of faces) {
    if (face.status !== "loaded") {
      throw new DOMException(face.error?.message, "NetworkError")
    }
  }
}

/** Each set owns its source cache, decoded-byte budget, and completion lifecycle. */
export class FontCatalog {
  readonly faces: readonly FontFace[]
  readonly ready: Promise<this>
  #loading: boolean
  constructor(rules: readonly FontRule[], options: FontLoadOptions) {
    if (rules.length > 256) throw new RangeError("Font face limit exceeds 256")
    const faces: FontFace[] = rules.map((rule) => ({ rule, status: "loading" }))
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
  async load(font: string, text = " "): Promise<LoadedFontFace[]> {
    const matching = this.match(font, text)
    await this.ready
    assertLoaded(matching)
    return matching
  }
}
