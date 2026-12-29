import { parse, list, type AtRule } from "postcss"
import valueParser from "postcss-value-parser"

export type Interval = readonly [number, number]
export interface FontSource {
  type: "local" | "url"
  value: string
  format?: string
}
export interface FontRule {
  family: string
  style: string
  weight: string
  stretch: string
  display: string
  unicodeRange: string
  ranges: readonly Interval[]
  weights: Interval
  sources: readonly FontSource[]
  baseURL: string
  media: readonly string[]
  supports: readonly string[]
}
export interface ParseOptions {
  /** Resolve each declaration against the stylesheet that originally contained it. */
  baseURL?: string | ((offset: number) => string)
  media?: string
  limit?: number
}

function unescapeCSS(value: string) {
  return value.replace(/\\(?:([\da-f]{1,6})(?:\r\n|\s)?|([\s\S]))/gi, (_, hex: string, literal: string) => {
    if (!hex) return literal
    const code = parseInt(hex, 16)
    return !code || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff)
      ? "\ufffd"
      : String.fromCodePoint(code)
  })
}
function identifier(text: string) {
  const nodes = valueParser(text).nodes.filter((n) => n.type !== "space" && n.type !== "comment")
  if (nodes.length === 1 && nodes[0].type === "string" && !nodes[0].unclosed)
    return unescapeCSS(nodes[0].value)
  if (!nodes.length || nodes.some((n) => n.type !== "word" || /^[-+]?[.\d]/.test(n.value))) return ""
  return unescapeCSS(nodes.map((n) => n.value).join(" "))
}

function sourceList(text: string) {
  const sources: FontSource[] = []
  for (const item of list.comma(text)) {
    const nodes = valueParser(item).nodes.filter((n) => n.type !== "space" && n.type !== "comment")
    const first = nodes.shift()
    if (first?.type !== "function" || first.unclosed) continue
    const type = first.value.toLowerCase()
    if (type !== "local" && type !== "url") continue
    const arg = first.nodes.find((token) => token.type !== "space" && token.type !== "comment")
    const value =
      type === "url" && arg && (arg.type === "word" || arg.type === "string")
        ? unescapeCSS(arg.value)
        : identifier(valueParser.stringify(first.nodes))
    if (!value) continue
    let format: string | undefined
    let supported = true
    for (const item of nodes) {
      if (item.type !== "function" || item.unclosed || item.value.toLowerCase() !== "format") {
        supported = false
        break
      }
      format = identifier(valueParser.stringify(item.nodes)).toLowerCase()
      if (
        ![
          "woff",
          "woff2",
          "truetype",
          "opentype",
          "woff2-variations",
          "truetype-variations",
          "opentype-variations",
        ].includes(format)
      )
        supported = false
    }
    if (supported) sources.push({ type, value, format })
    if (sources.length >= 32) break
  }
  return sources
}

export function weightNumber(value: string | number = "normal") {
  if (value === "normal") return 400
  if (value === "bold") return 700
  const n = Number(value)
  return n >= 1 && n <= 1000 ? n : NaN
}
function ranges(text: string) {
  const ranges: Interval[] = []
  for (const token of list.comma(text)) {
    const m = /^u\+([0-9a-f?]{1,6})(?:-([0-9a-f]{1,6}))?$/i.exec(token)
    if (!m || ranges.length >= 256) return
    const wildcard = m[1].includes("?")
    if (wildcard && (m[2] || /\?[^?]/.test(m[1]))) return
    const start = parseInt(m[1].replaceAll("?", "0"), 16)
    const end = Math.min(0x10ffff, parseInt(m[2] ?? m[1].replaceAll("?", "f"), 16))
    if (start > end) return
    ranges.push([start, end])
  }
  return ranges.length ? ranges : undefined
}

function parseRule(node: AtRule, options: ParseOptions): FontRule | undefined {
  if (!node.nodes) return
  const media = options.media ? [options.media] : [],
    supports: string[] = []
  for (let p = node.parent; p && p.type !== "root"; p = p.parent) {
    if (p.type !== "atrule") return
    const name = p.name.toLowerCase()
    if (name === "media") media.push(p.params)
    else if (name === "supports") supports.push(p.params)
    else if (name !== "layer") return
  }
  const desc: Record<string, string> = Object.create(null)
  for (const child of node.nodes) {
    if (child.type !== "decl" || child.important) continue
    const name = child.prop.toLowerCase()
    desc[name === "font-width" ? "font-stretch" : name] = child.value.trim()
  }
  if (!desc["font-family"] || !desc.src) return
  const family = identifier(desc["font-family"])
  const sources = sourceList(desc.src)
  if (!family || !sources.length) return
  const weight = desc["font-weight"]?.toLowerCase() ?? "normal"
  const values = list.space(weight).map(weightNumber)
  if (!values.length || values.length > 2 || !values.every(Number.isFinite)) return
  const weights: Interval = [Math.min(...values), Math.max(...values)]
  const style = desc["font-style"]?.toLowerCase() ?? "normal"
  if (!/^(normal|italic|oblique(?:\s+[+-]?[\d.]+deg){0,2})$/.test(style)) return
  const stretch = desc["font-stretch"]?.toLowerCase() ?? "normal"
  const display = desc["font-display"]?.toLowerCase() ?? "auto"
  const unicode = ranges(desc["unicode-range"] ?? "U+0-10FFFF")
  if (!unicode) return
  const unicodeRange = unicode
    .map(([a, b]) => ("U+" + a.toString(16) + (a === b ? "" : "-" + b.toString(16))).toUpperCase())
    .join(", ")
  const baseURL =
    typeof options.baseURL === "function"
      ? options.baseURL(node.source?.start?.offset ?? 0)
      : (options.baseURL ?? "")
  return {
    family,
    style,
    weight,
    weights,
    stretch,
    display,
    unicodeRange,
    ranges: unicode,
    sources,
    baseURL,
    media,
    supports,
  }
}

/** Parse CSS declarations in source order. Network and local font access belong to the caller. */
export function parseFontFaces(css: string, options: ParseOptions = {}): FontRule[] {
  const limit = options.limit ?? 128
  if (!Number.isSafeInteger(limit) || limit < 0) throw new RangeError("Expected a nonnegative face limit")
  const rules: FontRule[] = []
  if (!/@font-face\b/i.test(css)) return rules
  const root = parse(css)
  root.walkAtRules(/^font-face$/i, (node) => {
    const rule = parseRule(node, options)
    if (rule) {
      if (rules.length >= limit) throw new RangeError("Font face limit exceeded")
      rules.push(rule)
    }
  })
  return rules
}

export interface FontQuery {
  families: readonly string[]
  weight?: string | number
  style?: string
  stretch?: string
}
const sizes =
  /^(?:0|(?:\d+\.?\d*|\.\d+)(?:px|pt|pc|cm|mm|in|em|rem|ex|ch|vw|vh|vmin|vmax|%)|(?:xx?-)?(?:small|large)|medium|smaller|larger)$/i
const stretchKeywords = /^(?:ultra-|extra-|semi-)?(?:condensed|expanded)$/
function invalid(): never {
  throw new SyntaxError("Expected a CSS font shorthand with size and family")
}
export function parseFontQuery(shorthand: string): FontQuery {
  const tokens = valueParser(shorthand).nodes.filter((n) => n.type !== "space" && n.type !== "comment")
  const query: FontQuery = { families: [] }
  let i = 0
  for (; i < tokens.length; i++) {
    const token = tokens[i]
    if (token.type !== "word") invalid()
    const v = token.value.toLowerCase()
    if (sizes.test(v)) break
    if (v === "normal" || v === "small-caps") continue
    if ((v === "italic" || v === "oblique") && !query.style) {
      query.style = v
      if (v === "oblique" && /^[+-]?(?:\d*\.)?\d+deg$/i.test(tokens[i + 1]?.value)) i++
    } else if (stretchKeywords.test(v) && !query.stretch) query.stretch = v
    else if (Number.isFinite(weightNumber(v)) && !query.weight) query.weight = v
    else invalid()
  }
  if (++i >= tokens.length) invalid()
  if (tokens[i].type === "div" && tokens[i].value === "/") {
    i++
    if (!tokens[i] || !/^(?:normal|[\d.]+(?:[a-z%]+)?)$/i.test(tokens[i].value)) invalid()
    i++
  }
  if (!tokens[i]) invalid()
  const family = shorthand.slice(tokens[i].sourceIndex)
  if (/^,|,\s*$/.test(family)) invalid()
  query.families = list.comma(family).map(identifier)
  if (!query.families.length || query.families.some((v) => !v || /[;{}]/.test(v))) invalid()
  return query
}
