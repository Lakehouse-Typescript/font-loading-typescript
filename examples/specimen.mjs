// Run `npm run demo` from the repository root.

import { mkdir, readFile, writeFile } from "node:fs/promises"
import { FontCatalog, parseFontFaces } from "font-loading-typescript"

const sheet = new URL("./faces.css", import.meta.url)
const rules = parseFontFaces(await readFile(sheet, "utf8"), { baseURL: sheet.href })
const catalog = new FontCatalog(rules, { fetch: (url) => readFile(new URL(url)) })
await catalog.ready
if (catalog.errors.length) throw new Error(catalog.errors[0].message)
const embedded = catalog.faces
  .map(
    ({ rule, font }) =>
      `@font-face{font-family:Atlas;font-weight:${rule.weight};font-style:${rule.style};src:url(data:font/ttf;base64,${Buffer.from(font.data).toString("base64")}) format("truetype")}`,
  )
  .join("\n")
const fonts = catalog.faces
  .map(
    ({ rule, font }) =>
      `<li><b>${font.familyName}</b><span>${rule.weight} / ${rule.style}</span><span>${font.format.toUpperCase()}</span></li>`,
  )
  .join("")
const html = `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width">
<title>A field guide to letters</title>
<style>
${embedded}
*{box-sizing:border-box}body{margin:0;background:#eedec6;color:#202e32;font:14px Atlas}
main{margin:auto;width:min(920px,100%);padding:clamp(22px,6vw,62px)}
header,footer{display:flex;justify-content:space-between;align-items:center;text-transform:uppercase;letter-spacing:.12em}
header{border-bottom:2px solid;padding-bottom:20px}
i{display:inline-block;vertical-align:middle;width:12px;height:12px;background:#cc492e;border-radius:50%;margin-right:10px}
h1{font:700 clamp(56px,10vw,104px)/.95 Atlas;letter-spacing:-.064em;margin:.42em 0 .5em}
em{font:italic 700 1.12em/.82 Atlas;color:#b43a25;letter-spacing:-.04em}
section{display:grid;grid-template-columns:repeat(3,1fr);gap:12px;margin:0 0 36px}
article{position:relative;display:flex;align-items:center;justify-content:center;aspect-ratio:1.3;background:#f8eedb;border-radius:4px;font:clamp(40px,9vw,100px)/1 Atlas;letter-spacing:-.1em;padding-bottom:12px}
article:nth-child(2){font-weight:700;font-style:italic;background:#c54b31;color:#fff1d9}article:nth-child(3){font-weight:700;background:#193e3b;color:#eedec6}
small{position:absolute;left:12px;bottom:11px;letter-spacing:.08em;font:11px Atlas}
ul{list-style:none;padding:0;margin:0 0 28px}li{display:grid;grid-template-columns:1.6fr 1fr .5fr;gap:6px;border-top:1px solid #786f5e;padding:13px 0;align-items:center}
li b{font:700 19px Atlas}li span:last-child{text-align:right}footer{font-size:11px;padding-top:18px;border-top:2px solid}
@media(max-width:520px){li{font-size:11px}li b{font-size:14px}header{font-size:10px}small{font-size:9px;left:6px;bottom:6px}}
</style>
<main><header><span><i></i>Type studies</span><span>Specimen 01 / 03</span></header>
<h1>A field guide<br>to <em>letters.</em></h1>
<section><article>Ag<small>01 / MONO</small></article><article>Ag<small>02 / SERIF</small></article><article>Ag<small>03 / SANS</small></article></section>
<ul>${fonts}</ul><footer><span>Atlas family</span><span>Three faces in two formats</span></footer>
</main></html>`
await mkdir("build", { recursive: true })
await writeFile("build/specimen.html", html)
console.log("Created build/specimen.html")
