# Font Loading TypeScript — Match CSS fonts and decode web fonts

Resolve a CSS font stack into portable OpenType bytes. Each catalog keeps its own source cache, face status and decoded-byte budget. Applications choose where font data comes from and pass the matching faces to their text layout, drawing or PDF engines.

Node.js 22.22.2+ · [Quick start](#quick-start) · [Features](https://github.com/Lakehouse-Typescript/font-loading-typescript/blob/main/FEATURES.md) · [Ecosystem](https://github.com/Lakehouse-Typescript/lakehouse-ecosystem-docs) · [Apache 2.0](LICENSE)

![Type specimen showing three Atlas faces and their source formats](examples/specimen.png)

<a id="run-the-specimen"></a>

## Quick start

Build a [type specimen](examples/specimen.mjs) from the repository root using the three bundled fonts.

```sh
npm ci
npm test
npm run demo
```

Open `build/specimen.html` to compare regular, bold and bold italic styles. The [example](examples/specimen.mjs) resolves three local sources from [one stylesheet](examples/faces.css) and embeds the decoded fonts into a self-contained HTML file.

## Load a stylesheet

Save this code in a module at the repository root so the stylesheet URL points to the bundled fonts.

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

The example reads trusted local files. For a page loader, supply a `fetch(url, signal)` callback that enforces its origin policy, redirect checks, timeouts and transfer limits. Return a `Uint8Array`. The optional `local(name)` callback resolves explicitly available local faces. The loader tries candidates in CSS order until one loads.

## Selection and lifecycle

- `parseFontFaces(css, options)` reads family, weight, slant, stretch, display, Unicode ranges and ordered source candidates. Pass a base URL string or a function of the rule's source offset for combined stylesheets. Each rule retains its media and supports conditions.
- `new FontCatalog(rules, options)` starts bounded concurrent loading and shares identical URLs across the set. The `status` moves from `loading` to `loaded` when all attempts settle. Each face has its own `status`. Inspect `errors` for details about exhausted source lists, or cancel through an `AbortSignal`.
- `match(query, text?, include?)` selects candidates by family, stretch, slant and weight. Pass a CSS font shorthand or an object such as `{ families: ["Atlas", "serif"], weight: 500 }`. The optional predicate selects active media conditions. Omitting text returns all applicable Unicode subsets in priority order.
- `check(cssFont, text)` reports whether all matching faces are loaded. With zero matching rules, `check` returns `true` immediately. `load(cssFont, text)` returns matching faces after the catalog settles. If a matching face exhausts its sources, the promise rejects with `NetworkError`. These methods default to one space, following the [CSS Font Loading API](https://www.w3.org/TR/css-font-loading-3/).
- `decodeFont(bytes)` validates a single TrueType or OpenType face and expands WOFF or WOFF2 containers. The result includes the original format, family and PostScript names, units per em and owned sfnt bytes.

The matching order follows [CSS Fonts](https://www.w3.org/TR/css-fonts-4/#font-matching-algorithm). For example, a requested weight of 400 tries available weights through 500 before lighter choices. Range descriptors select an eligible face. The selected font retains its original variation settings for the caller's shaping engine.

The defaults allow four concurrent source loads, 128 parsed rules, 32 candidate sources per rule, 16 MiB per font and 32 MiB of decoded data per catalog. Set `limit` when parsing and `concurrency`, `maxFontBytes` or `maxDecodedBytes` when creating the catalog.

## Verification

- `npm test` covers CSS parsing, fallback order, candidate caching, independent WOFF2 decodes, Unicode matching, size limits and cancellation.
- `npm run test:browser` compares face selection and geometric text advances with Chromium. Install the browser once with `npx playwright install chromium`.
- `npm run test:package` installs a fresh archive in a temporary project, compiles a strict consumer and generates the specimen using installed files.

The specimen includes Liberation Mono Regular and Liberation Serif Bold Italic, converted to WOFF2 from the Liberation fonts in the browser project, under the [SIL Open Font License](examples/OFL.txt). The original Space Grotesk Bold Latin WOFF comes from the Skia companion project and carries its own [SIL Open Font License](examples/OFL-SpaceGrotesk.txt).
