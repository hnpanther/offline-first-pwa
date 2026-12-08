// Copies the data files pdf.js fetches at run time — character maps, the standard fonts, the
// image decoders and the colour profiles — from node_modules into public/vendor/pdfjs/, so the
// reference-document viewer (backend V60) needs nothing from the internet. The plant has none.
//
// Run by the predev / prebuild scripts; the output is generated, never committed (.gitignore).
// The library and its worker are not copied: Vite bundles those from the import.
//
// Left out on purpose: quickjs (the JavaScript sandbox for PDF scripts, which the viewer never
// enables) and the source maps.
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const source = join(root, 'node_modules', 'pdfjs-dist')
const target = join(root, 'public', 'vendor', 'pdfjs')

if (!existsSync(source)) {
  console.error('pdfjs-dist is not installed; run npm install first.')
  process.exit(1)
}

const version = JSON.parse(readFileSync(join(source, 'package.json'), 'utf8')).version
const stamp = join(target, 'VERSION.txt')
if (existsSync(stamp) && readFileSync(stamp, 'utf8').trim() === version) {
  process.exit(0)
}

rmSync(target, { recursive: true, force: true })
mkdirSync(target, { recursive: true })
for (const dir of ['cmaps', 'standard_fonts', 'iccs']) {
  cpSync(join(source, dir), join(target, dir), { recursive: true })
}
cpSync(join(source, 'wasm'), join(target, 'wasm'), {
  recursive: true,
  filter: path => !/quickjs/i.test(path)
})
cpSync(join(source, 'LICENSE'), join(target, 'LICENSE'))
writeFileSync(stamp, `${version}\n`)
console.log(`pdf.js ${version} data files copied to public/vendor/pdfjs/`)
