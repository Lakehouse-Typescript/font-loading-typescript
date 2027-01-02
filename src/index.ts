import { decodeFont, type DecodedFont } from "./decode.js"
import { parseFontQuery, type FontQuery, type FontRule } from "./css.js"
import {
  type FontFailure,
  type LoadedFontFace,
  type FailedFontFace,
  type FontFace,
  matches,
} from "./matching.js"
export type { FontFailure, LoadedFontFace, FailedFontFace, LoadingFontFace, FontFace } from "./matching.js"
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
