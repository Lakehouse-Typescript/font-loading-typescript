import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { copyFileSync, mkdtempSync, readFileSync, writeFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"

const cwd = mkdtempSync(join(tmpdir(), "font-loading-consumer-"))
const run = (file, args) => execFileSync(file, args, { cwd, encoding: "utf8" })
const json = (file, value) => writeFileSync(join(cwd, file), JSON.stringify(value))
try {
  const [pack] = JSON.parse(
    execFileSync("npm", ["pack", "--silent", "--json", "--pack-destination", cwd], { encoding: "utf8" }),
  )
  const files = new Set(pack.files.map((f) => f.path))
  for (const file of [
    "dist/index.js",
    "dist/index.d.ts",
    "dist/css.js",
    "dist/decode.js",
    "README.md",
    "LICENSE",
    "examples/faces.css",
    "examples/specimen.mjs",
    "examples/specimen.png",
    "examples/OFL.txt",
    "examples/OFL-SpaceGrotesk.txt",
    "examples/LiberationMono-Regular.woff2",
    "examples/LiberationSerif-BoldItalic.woff2",
    "examples/SpaceGrotesk-Bold.woff",
  ])
    assert.ok(files.has(file), "Missing " + file)
  for (const file of files) assert.doesNotMatch(file, /^(src|test|node_modules|build|scripts)\//)
  json("package.json", { private: true, type: "module" })
  run("npm", [
    "install",
    "--no-audit",
    "--no-fund",
    "--prefer-offline",
    "--ignore-scripts",
    join(cwd, pack.filename),
  ])
  copyFileSync("test/api.ts", join(cwd, "consumer.ts"))
  json("tsconfig.json", {
    compilerOptions: {
      strict: true,
      module: "NodeNext",
      target: "ES2023",
      types: [],
      lib: ["ES2023", "DOM"],
      noEmitOnError: true,
      verbatimModuleSyntax: true,
    },
    files: ["consumer.ts"],
  })
  run(resolve("node_modules/.bin/tsc"), ["--project", "tsconfig.json"])
  run(process.execPath, ["consumer.js"])
  run(process.execPath, ["node_modules/font-loading-typescript/examples/specimen.mjs"])
  const html = readFileSync(join(cwd, "build/specimen.html"), "utf8")
  assert.equal(html.match(/data:font\/ttf;base64,/g).length, 3)
  assert.match(html, /Liberation Mono/)
  assert.match(html, /Space Grotesk/)
  console.log("Verified strict public types, installed font loading and three embedded specimen faces.")
} finally {
  rmSync(cwd, { recursive: true, force: true })
}
