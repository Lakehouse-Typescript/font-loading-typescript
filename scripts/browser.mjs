import { readFile } from "node:fs/promises"
import assert from "node:assert/strict"
import { chromium } from "playwright"
import { create } from "fontkit"
import { FontCatalog, parseFontFaces } from "font-loading-typescript"

const sheet = new URL("../examples/faces.css", import.meta.url)
const css = await readFile(sheet, "utf8")
const rules = parseFontFaces(css, { baseURL: sheet.href })
const catalog = new FontCatalog(rules, { fetch: (url) => readFile(new URL(url)) })
await catalog.ready
assert.deepEqual(catalog.errors, [])
let embedded = css
for (const rule of rules) {
  const src = rule.sources[0].value
  const bytes = await readFile(new URL(src, sheet))
  embedded = embedded.replace(
    src,
    "data:font/" + rule.sources[0].format + ";base64," + bytes.toString("base64"),
  )
}
const browser = await chromium.launch()
try {
  const page = await browser.newPage()
  await page.setContent("<style>" + embedded + "</style>")
  const text = "Atlas 2026"
  for (const shorthand of [
    "32px Atlas",
    "500 32px Atlas",
    "600 32px Atlas",
    "900 32px Atlas",
    "italic 32px Atlas",
    "oblique 700 32px Atlas",
    "bold 32px Unknown, Atlas",
  ]) {
    const actual = await page.evaluate(
      async ({ shorthand, text }) => {
        const faces = await document.fonts.load(shorthand, text)
        const ctx = document.createElement("canvas").getContext("2d")
        ctx.font = shorthand
        ctx.fontKerning = "normal"
        ctx.textRendering = "geometricPrecision"
        return { faces: faces.map((f) => [f.family, f.weight, f.style]), width: ctx.measureText(text).width }
      },
      { shorthand, text },
    )
    const matches = await catalog.load(shorthand, text)
    assert.deepEqual(
      matches.map(({ rule }) => [rule.family, rule.weight, rule.style]),
      actual.faces,
      shorthand,
    )
    const font = create(matches[0].font.data)
    const width = (font.layout(text).advanceWidth * 32) / font.unitsPerEm
    const delta = Math.abs(actual.width - width)
    console.log(
      shorthand + " — " + matches[0].font.postscriptName + ", advance difference " + delta.toFixed(3) + "px",
    )
    assert.ok(delta < 0.01, shorthand)
  }
  for (const query of ["16px Missing", "16px Atlas", "wrong"]) {
    const browserResult = await page.evaluate((q) => {
      try {
        return document.fonts.check(q)
      } catch (e) {
        return e.name
      }
    }, query)
    let result
    try {
      result = catalog.check(query)
    } catch (error) {
      result = error.name
    }
    assert.equal(result, browserResult)
  }
} finally {
  await browser.close()
}
