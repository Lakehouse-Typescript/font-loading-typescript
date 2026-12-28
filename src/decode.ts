import { inflateSync } from "node:zlib"
import { create } from "fontkit"

const sfnt = 0x00010000,
  otf = 0x4f54544f,
  woff = 0x774f4646,
  woff2 = 0x774f4632
export interface DecodedFont {
  data: Uint8Array
  format: "truetype" | "opentype" | "woff" | "woff2"
  familyName: string
  postscriptName: string
  unitsPerEm: number
}
const aligned = (length: number) => Math.ceil(length / 4) * 4
function valid(value: unknown): asserts value {
  if (!value) throw new TypeError("Invalid OpenType or web font data")
}
function bound(size: number, limit: number) {
  if (size > limit) throw new RangeError("Decoded font exceeds " + limit + " bytes")
}

function unpackWOFF(input: Uint8Array, header: DataView, tables: number, size: number) {
  valid(44 + tables * 20 <= input.length)
  const out = new Uint8Array(size),
    view = new DataView(out.buffer)
  const search = 16 * 2 ** Math.floor(Math.log2(tables))
  view.setUint32(0, header.getUint32(4))
  view.setUint16(4, tables)
  view.setUint16(6, search)
  view.setUint16(8, Math.log2(search / 16))
  view.setUint16(10, 16 * tables - search)
  let offset = 12 + 16 * tables,
    head = 0
  for (let i = 0; i < tables; i++) {
    const src = 44 + 20 * i,
      dst = 12 + 16 * i
    const tag = header.getUint32(src),
      at = header.getUint32(src + 4),
      length = header.getUint32(src + 8),
      original = header.getUint32(src + 12)
    valid(at + length <= input.length && length <= original && offset + aligned(original) <= size)
    const bytes = input.subarray(at, at + length)
    const data = length === original ? bytes : inflateSync(bytes, { maxOutputLength: original })
    valid(data.length === original)
    view.setUint32(dst, tag)
    view.setUint32(dst + 4, header.getUint32(src + 16))
    view.setUint32(dst + 8, offset)
    view.setUint32(dst + 12, original)
    out.set(data, offset)
    if (tag === 0x68656164 && original >= 12) head = offset
    offset += aligned(original)
  }
  valid(head && offset === size)
  // Relocating tables changes the checksum of the complete sfnt.
  view.setUint32(head + 8, 0)
  let sum = 0
  for (let i = 0; i < size; i += 4) sum = (sum + view.getUint32(i)) >>> 0
  view.setUint32(head + 8, (0xb1b0afba - sum) >>> 0)
  return out
}

// The WebAssembly decoder returns a view onto its shared scratch memory.
// Take an owned copy before the next decode can reuse that memory.
let pending = Promise.resolve()
function unpackWOFF2(input: Uint8Array, limit: number) {
  const work = pending.then(async () => {
    const { default: decompress } = await import("wawoff2/decompress.js")
    const result = await decompress(input)
    bound(result.length, limit)
    return Uint8Array.from(result)
  })
  pending = work.then(
    () => {},
    () => {},
  )
  return work
}

/** Validate the table directory and normalize WOFF containers into portable OpenType bytes. */
export async function decodeFont(input: Uint8Array, maxBytes = 16 * 1024 * 1024): Promise<DecodedFont> {
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 1)
    throw new RangeError("Expected a positive font byte limit")
  valid(input instanceof Uint8Array && input.length >= 12)
  bound(input.length, maxBytes)
  const header = new DataView(input.buffer, input.byteOffset, input.byteLength)
  const magic = header.getUint32(0)
  let data: Uint8Array
  if (magic === woff || magic === woff2) {
    valid(input.length >= (magic === woff ? 44 : 48) && header.getUint32(8) === input.length)
    const count = header.getUint16(12),
      size = header.getUint32(16)
    valid(count > 0 && count <= 256 && size >= 12 + 16 * count)
    bound(size, maxBytes)
    if (magic === woff) data = unpackWOFF(input, header, count, size)
    else {
      valid(header.getUint32(20) <= input.length - 48)
      data = await unpackWOFF2(Uint8Array.from(input), maxBytes)
    }
  } else data = Uint8Array.from(input)
  valid(data.length >= 12)
  const bytes = new DataView(data.buffer, data.byteOffset, data.length)
  const type = bytes.getUint32(0),
    count = bytes.getUint16(4)
  valid(
    (type === sfnt || type === otf || type === 0x74727565) &&
      count > 0 &&
      count <= 256 &&
      12 + 16 * count <= data.length,
  )
  for (let i = 12; i < 12 + count * 16; i += 16)
    valid(bytes.getUint32(i + 8) + bytes.getUint32(i + 12) <= data.length)
  const font = create(data)
  valid(
    font &&
      "layout" in font &&
      font.unitsPerEm > 0 &&
      font.numGlyphs > 0 &&
      Number.isFinite(font.ascent + font.descent),
  )
  valid(font.layout("A").glyphs[0]?.path)
  return {
    data,
    format: magic === woff ? "woff" : magic === woff2 ? "woff2" : type === otf ? "opentype" : "truetype",
    familyName: font.familyName ?? "",
    postscriptName: font.postscriptName ?? "",
    unitsPerEm: font.unitsPerEm,
  }
}
