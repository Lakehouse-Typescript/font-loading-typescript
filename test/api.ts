import {
  FontCatalog,
  decodeFont,
  parseFontFaces,
  parseFontQuery,
  type FontFace,
  type LoadedFontFace,
  type FontRule,
  type FontQuery,
  type FontLoadOptions,
  type DecodedFont,
} from "font-loading-typescript"
const rules: FontRule[] = parseFontFaces(
  '@font-face{font-family: Atlas; font-weight: 400; src:local("Demo"), url(face.ttf)}',
  { baseURL: "https://example.com/" },
)
const query: FontQuery = parseFontQuery("italic 400 12pt Atlas, serif")
const options: FontLoadOptions = {
  fetch: async () => {
    throw new Error("Missing source")
  },
  maxFontBytes: 100000,
}
const catalog = new FontCatalog(rules, options)
const selected: FontFace[] = catalog.match(query)
if (selected.length !== 1) throw new Error("Expected a matching rule")
await catalog.ready
if (catalog.status !== "loaded" || catalog.errors.length !== 1 || catalog.check("12px Atlas"))
  throw new Error("Expected a settled failure")
for (const face of selected) {
  if (face.status === "loaded") {
    face.font.data.slice()
  }
  if (face.status === "error") {
    face.error.message.toUpperCase()
  }
  if (face.status === "loading") {
    // @ts-expect-error A loading face has no decoded bytes yet.
    face.font.data.slice()
  }
}
if (false) {
  const loaded: LoadedFontFace[] = await catalog.load("12px Atlas")
  const font: DecodedFont = loaded[0].font
  const url: string = loaded[0].url
  void [font, url]
  const parsed: DecodedFont = await decodeFont(new Uint8Array())
  void parsed
  // @ts-expect-error A caller supplies the transport.
  new FontCatalog(rules, {})
  // @ts-expect-error Font status is read-only.
  selected[0].status = "loaded"
}
