# Font Loading TypeScript - Load web fonts and match CSS to OpenType faces

Give `FontCatalog` a stylesheet and a loader. It matches CSS font requests to OpenType faces for text layout, drawing or PDF generation. Each catalog caches sources, tracks loading and limits how much decoded font data it holds.

Node.js 22.22.2+ · [Quick start](#quick-start) · [Install from source](#install-from-source) · [Measure the selected face](#measure-the-selected-face) · [Features](https://github.com/Lakehouse-Typescript/font-loading-typescript/blob/main/FEATURES.md) · [Ecosystem](https://github.com/Lakehouse-Typescript/lakehouse-ecosystem-docs) · [Apache 2.0](LICENSE)

![Type specimen showing three Atlas faces and their source formats](examples/specimen.png)

<a id="run-the-specimen"></a>

## Quick start

From the repository root, build a [type specimen](examples/specimen.mjs) with the three bundled fonts.

```sh
npm ci
npm test
npm run demo
```

Open `build/specimen.html` to compare regular, bold and bold italic text. The [example](examples/specimen.mjs) reads [one stylesheet](examples/faces.css) and embeds all three fonts in the HTML file.

## Load a stylesheet

Save this as `heading.mjs` in the repository root after the quick start. It asks for bold italic Atlas at 48px to render “Field guide”.

```ts
import { readFile } from "node:fs/promises"
import { FontCatalog, parseFontFaces } from "font-loading-typescript"

const sheet = new URL("./examples/faces.css", import.meta.url)
const css = await readFile(sheet, "utf8")
const rules = parseFontFaces(css, { baseURL: sheet.href })
const fonts = new FontCatalog(rules, {
  fetch: (url) => readFile(new URL(url)),
})

await fonts.ready
const [heading] = await fonts.load("italic 700 48px Atlas", "Field guide")
console.log(heading.font?.postscriptName, heading.font?.data.byteLength)
```

Run `node heading.mjs` to see which font matched. It prints `LiberationSerif-BoldItalic` and the decoded size in bytes.

This loader reads trusted local files. For a web page, supply a `fetch(url, signal)` callback that checks origins and redirects, enforces timeouts and transfer limits, and returns a `Uint8Array`. Use `local(name)` to offer fonts already on the device. The loader tries sources in CSS order until one loads.

## Selection and lifecycle

- `parseFontFaces(css, options)` reads family, weight, slant, stretch, display, Unicode ranges and source order. It keeps each rule’s `@media` and `@supports` conditions. For combined stylesheets, pass a base URL or a function that resolves one from the rule’s source offset.
- `new FontCatalog(rules, options)` loads several sources at a time and shares requests for identical URLs. The catalog moves from `loading` to `loaded` when all attempts finish. Check each face’s `status` and the catalog’s `errors` for details. Pass an `AbortSignal` to cancel.
- `match(query, text?, include?)` selects faces by family, stretch, slant and weight. Pass CSS shorthand or an object such as `{ families: ["Atlas", "serif"], weight: 500 }`. The optional predicate filters by active media conditions. Omit `text` to get all applicable Unicode subsets in priority order.
- `check(cssFont, text)` returns `true` when every matching face has loaded, including when zero rules match.
- `load(cssFont, text)` returns matching faces once loading finishes. If a face exhausts its sources, catch the `NetworkError` rejection to choose a fallback. Both `check` and `load` default to a single space for `text`, following the [CSS Font Loading API](https://www.w3.org/TR/css-font-loading-3/).
- `decodeFont(bytes)` validates a single TrueType or OpenType face and expands WOFF or WOFF2 containers. It returns the original format, family and PostScript names, units per em and a separate copy of the sfnt bytes.

Matching follows [CSS Fonts](https://www.w3.org/TR/css-fonts-4/#font-matching-algorithm). For weight 400, the catalog tries weights 400–500 before lighter faces. It uses range descriptors to choose a face and leaves the original variation settings for your shaping engine.

By default the parser accepts 128 rules and 32 sources per rule. The catalog loads four sources at a time and allows 16 MiB per font and 32 MiB of decoded data in total. Set `limit` when parsing and `concurrency`, `maxFontBytes` or `maxDecodedBytes` when creating the catalog.

## Measure the selected face

Use the same text for regular and bold in the specimen. Pass each selected font to [Text Layout](https://github.com/Lakehouse-Typescript/text-layout-typescript) and compare the widths before deciding where to wrap a label.

## Install from source

Run these commands from the repository root to test the package in a temporary project. The final command prints `FontCatalog`, confirming that the installed package exports it.

```sh
npm install
app=$(mktemp -d)
npm pack --silent --pack-destination "$app"
npm --prefix "$app" install "$app"/*.tgz
(cd "$app" && node --input-type=module -e "import { FontCatalog } from 'font-loading-typescript'; console.log(FontCatalog.name)")
```

## Verification

- `npm test` covers CSS parsing, fallback order, candidate caching, independent WOFF2 decodes, Unicode matching, size limits and cancellation.
- `npm run test:browser` compares face selection and geometric text advances with Chromium. Install the browser once with `npx playwright install chromium`.
- `npm run test:package` installs a fresh archive in a temporary project, compiles a strict consumer and generates the specimen using installed files.

The specimen includes Liberation Mono Regular and Liberation Serif Bold Italic, converted to WOFF2 from the Liberation fonts in the browser project, under the [SIL Open Font License](examples/OFL.txt). The original Space Grotesk Bold Latin WOFF comes from the Skia companion project and carries its own [SIL Open Font License](examples/OFL-SpaceGrotesk.txt).
