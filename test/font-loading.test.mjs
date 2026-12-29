import assert from "node:assert/strict"
import { test } from "node:test"
import { readFile } from "node:fs/promises"
import { FontCatalog, parseFontFaces, parseFontQuery, decodeFont } from "font-loading-typescript"
const sheet = new URL("../examples/faces.css", import.meta.url)
const css = await readFile(sheet, "utf8")
const rules = parseFontFaces(css, { baseURL: sheet.href })
const fixture = (i) => readFile(new URL(rules[i].sources[0].value, sheet))
const face = (src, extra = "") => `@font-face{font-family:Atlas;src:${src};${extra}}`
const remote = (css) => parseFontFaces(css, { baseURL: "https://fonts.test/assets/atlas.css" })

test("CSS parsing preserves nested conditions, import origins, escapes and source ordering", () => {
  const input = `@layer type{@media print{@supports (display:block){@font-face{
    font-family:"River, Blue";font-weight:300 650; font-display:swap;unicode-range:U+4??,U+10-20;
    src: local("River Blue"), url("unused.svg") format("svg"), url(../A\\ B.woff2) format("woff2"), url("a,b.woff") format(woff)
  }}}}`
  let at
  const [rule] = parseFontFaces(input, {
    baseURL: (offset) => {
      at = offset
      return sheet.href
    },
    media: "all",
  })
  assert.equal(at, input.indexOf("@font-face"))
  assert.equal(rule.family, "River, Blue")
  assert.deepEqual(rule.weights, [300, 650])
  assert.deepEqual(rule.media, ["all", "print"])
  assert.deepEqual(rule.supports, ["(display:block)"])
  assert.deepEqual(rule.ranges, [
    [0x400, 0x4ff],
    [16, 32],
  ])
  assert.equal(rule.display, "swap")
  assert.deepEqual(
    rule.sources.map((s) => s.value),
    ["River Blue", "../A B.woff2", "a,b.woff"],
  )
  assert.deepEqual(parseFontFaces(face("url(a.woff)", "unicode-range:U+BAD-1")), [])
  assert.throws(() => parseFontFaces(css, { limit: 2 }), /limit/)
})

test("CSS font shorthands include quoted family lists, slant, weight and line height", () => {
  assert.deepEqual(parseFontQuery('italic 700 24px/1.2 "Blue, River", Fine Type, serif'), {
    families: ["Blue, River", "Fine Type", "serif"],
    weight: "700",
    style: "italic",
  })
  assert.equal(parseFontQuery("oblique 12deg 14px Atlas").style, "oblique")
  for (const input of [
    "",
    "bold",
    "font-size: 16px",
    "12px 123",
    "12px",
    "12px Foo,",
    "italic italic 24px Atlas",
  ])
    assert.throws(() => parseFontQuery(input), SyntaxError)
})

test("concurrent WOFF2 loads retain independent data across later decoder calls", async () => {
  const bytes = await Promise.all([fixture(0), fixture(1), fixture(2)])
  const fonts = await Promise.all(Array.from({ length: 9 }, (_, i) => decodeFont(bytes[i % 3])))
  for (const [i, font] of fonts.entries()) {
    const fresh = await decodeFont(font.data)
    assert.equal(fresh.format, "truetype")
    assert.equal(fresh.familyName, ["Liberation Mono", "Liberation Serif", "Space Grotesk"][i % 3])
    assert.equal(font.format, i % 3 === 2 ? "woff" : "woff2")
    assert.equal(font.postscriptName, fresh.postscriptName)
    assert.notEqual(font.data.buffer, fresh.data.buffer)
  }
})

test("one fetch per resolved URL, ordered source fallback and separate catalog lifetimes", async () => {
  const requests = []
  const declarations = remote(
    face('local("Missing"),url(broken.ttf),url(../main.woff2#regular)') +
      face("url(../main.woff2#again)", "font-weight:bold"),
  )
  const options = {
    fetch: async (url) => {
      requests.push(url)
      if (url.includes("broken")) return new Uint8Array(22)
      return fixture(0)
    },
  }
  const catalog = new FontCatalog(declarations, options)
  assert.equal(catalog.status, "loading")
  assert.equal(catalog.check("18px Atlas"), false)
  assert.equal(await catalog.ready, catalog)
  assert.equal(catalog.status, "loaded")
  assert.deepEqual(catalog.errors, [])
  assert.deepEqual(requests.sort(), ["https://fonts.test/assets/broken.ttf", "https://fonts.test/main.woff2"])
  assert.equal(catalog.faces[0].font, catalog.faces[1].font)
  assert.equal(catalog.check("18px Atlas"), true)
  assert.equal((await catalog.load("bold 18px Atlas"))[0], catalog.faces[1])
  const next = await new FontCatalog(declarations, options).ready
  assert.notEqual(next.faces[0].font, catalog.faces[0].font)
  assert.equal(requests.length, 4)
})

test("CSS matching searches widths, slants and asymmetric ranges before Unicode coverage", async () => {
  const descriptors = [
    "font-weight:300",
    "font-weight:500",
    "font-weight:700 900",
    "font-weight:700;font-style:italic",
    "font-stretch:condensed",
    "font-weight:500;unicode-range:U+41",
  ]
  const catalog = await new FontCatalog(remote(descriptors.map((d) => face("url(f.woff)", d)).join("")), {
    fetch: () => fixture(2),
  }).ready
  const index = (query, text = "i") => catalog.faces.indexOf(catalog.match(query, text)[0])
  assert.equal(index("400 20px Atlas"), 1)
  assert.equal(index("400 20px Atlas", "A"), 5)
  assert.equal(index("350 20px Atlas"), 0)
  assert.equal(index("600 20px Atlas"), 2)
  assert.equal(index("850 20px Atlas"), 2)
  assert.equal(index("italic 300 20px Atlas"), 3)
  assert.equal(index("oblique 20px Atlas"), 3)
  assert.equal(index("condensed bold 20px Atlas"), 4)
  assert.equal(catalog.check("12px Missing"), true)
  assert.deepEqual(await catalog.load("12px Missing"), [])
  assert.deepEqual(
    catalog.match("400 20px Atlas", "Ai").map((f) => f.rule.unicodeRange),
    ["U+41", "U+0-10FFFF"],
  )
})

test("local resolution is explicit and a failed load settles with indexed diagnostics", async () => {
  const bytes = await fixture(0)
  const declarations = remote(face('local("Installed")') + face("url(missing.ttf)", "font-weight:bold"))
  const catalog = await new FontCatalog(declarations, {
    local: (name) => (name === "Installed" ? bytes : undefined),
    fetch: async () => {
      throw new Error("HTTP 404")
    },
  }).ready
  assert.deepEqual(catalog.errors, [{ url: "https://fonts.test/assets/missing.ttf", message: "HTTP 404" }])
  assert.equal(catalog.check("20px Atlas"), true)
  assert.equal(catalog.check("bold 20px Atlas"), false)
  assert.equal(catalog.faces[0].font.familyName, "Liberation Mono")
  await assert.rejects(catalog.load("bold 20px Atlas"), { name: "NetworkError" })
})

test("compressed and decompressed limits, malformed files and remote stylesheet policies", async () => {
  const bytes = await fixture(0)
  await assert.rejects(decodeFont(bytes, bytes.length + 100), /exceeds/)
  const bad = bytes.slice(0, 20)
  await assert.rejects(decodeFont(bad), /Invalid/)
  const huge = Uint8Array.from(bytes)
  new DataView(huge.buffer).setUint32(16, 0xffffffff)
  await assert.rejects(decodeFont(huge), /exceeds/)
  const small = await new FontCatalog(rules, {
    fetch: (url) => readFile(new URL(url)),
    maxDecodedBytes: 400000,
    concurrency: 1,
  }).ready
  assert.equal(small.faces[0].status, "loaded")
  assert.equal(small.faces[1].status, "error")
  const remoteFile = await new FontCatalog(remote(face("url(file:///private/font.ttf)")), {
    fetch: async () => assert.fail("unexpected transport"),
  }).ready
  assert.match(remoteFile.errors[0].message, /local stylesheets/)
})

test("abort settles a load even when the transport ignores its signal", async () => {
  const controller = new AbortController()
  const catalog = new FontCatalog(rules, { signal: controller.signal, fetch: () => new Promise(() => {}) })
  await Promise.resolve()
  controller.abort()
  await assert.rejects(catalog.ready, { name: "AbortError" })
})

test("select the nearest edge of a width range before matching slant and weight", async () => {
  const declarations = remote(
    face("url(mono.woff2)", "font-stretch:75%") +
      face("url(grotesk.woff)", "font-stretch:70% 90%") +
      face("url(serif.woff2)", "font-stretch:125%;font-width:expanded 150%"),
  )
  const catalog = await new FontCatalog(declarations, {
    fetch: (url) => fixture(url.endsWith("grotesk.woff") ? 2 : url.endsWith("mono.woff2") ? 0 : 1),
  }).ready
  const selected = (stretch) => catalog.match({ families: ["Atlas"], stretch }, "Sample")[0].font.familyName
  assert.equal(selected("semi-condensed"), "Space Grotesk")
  assert.equal(selected("normal"), "Space Grotesk")
  assert.equal(selected("91%"), "Space Grotesk")
  assert.equal(selected("101%"), "Liberation Serif")
  assert.equal(selected("133%"), "Liberation Serif")
  assert.equal(selected("205%"), "Liberation Serif")
  assert.equal(catalog.faces[2].rule.stretch, "expanded 150%")
  assert.equal(catalog.faces.indexOf((await catalog.load("condensed 32px Atlas", "Sample"))[0]), 1)
  assert.equal(
    catalog.faces.indexOf(
      catalog.match("semi-condensed 32px Atlas", "Sample", (f) => f !== catalog.faces[1])[0],
    ),
    0,
  )
})

test("width ranges preserve CSS fallback order, Unicode subsets and descriptor aliases", async () => {
  const descriptors = [
    "font-width:condensed 50%;unicode-range:U+41",
    "font-stretch:50% 75%;unicode-range:U+1F6A2",
    "font-width:62500%;font-stretch:50000%;unicode-range:U+41",
  ]
  const catalog = await new FontCatalog(remote(descriptors.map((d) => face("url(f.woff)", d)).join("")), {
    fetch: () => fixture(2),
  }).ready
  const sample = "・🚢A".repeat(1000)
  const match = (query, text) => catalog.match(query, text).map((f) => catalog.faces.indexOf(f))
  assert.deepEqual(match("16px Unknown, Atlas", sample), [1, 0])
  assert.deepEqual(match("expanded 16px Atlas", sample), [2])
  assert.deepEqual(match("condensed 16px Atlas", ""), [])
  assert.deepEqual(match("condensed 16px Atlas"), [1, 0])
  assert.equal(catalog.faces[2].rule.stretch, "50000%")
})
