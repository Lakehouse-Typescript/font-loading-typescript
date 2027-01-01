# Font Loading TypeScript features

[Project overview](README.md) · [Quick start](README.md#quick-start)

[Build a type specimen](README.md#quick-start) with `npm run demo` and open `build/specimen.html`. The [specimen code](examples/specimen.mjs) takes three faces from [one stylesheet](examples/faces.css) and embeds them in a portable HTML file.

## Choose a face

- [Read a stylesheet](README.md#load-a-stylesheet) with `parseFontFaces`. Resolve relative sources against the stylesheet URL and retain the order of each rule’s candidates.
- Match a family by stretch, slant and weight. Supply sample text to select the relevant Unicode ranges, or a predicate to choose active media conditions.
- Set a width range with `font-width: 70% 90%` or `font-stretch: 70% 90%`. Both include `semi-condensed` at 87.5%. Matching uses the nearest edge for requests outside the range and follows the CSS search direction around 100%.
- Decode TrueType, OpenType, WOFF and WOFF2 data with `decodeFont`. Read the family and PostScript names, units per em and decoded bytes for the selected face.

## Manage a catalog

Use [catalog status and matching](README.md#selection-and-lifecycle) to check a face before drawing. The catalog shares downloads for matching URLs. Your application controls the source callbacks, concurrency, cancellation and decoded-byte budget.
