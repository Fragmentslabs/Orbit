/**
 * Puts the Overlay router model INSIDE the app.
 *
 *   node scripts/bundle-router-model.mjs                 # strict: fails the build when it cannot
 *   node scripts/bundle-router-model.mjs --soft          # development: loud warning, build goes on
 *   node scripts/bundle-router-model.mjs --print-checksums <folder>   # size + sha256 to pin
 *
 * Copies the pinned files to `resources/router-model`, which electron-builder packs in
 * `extraResources`. The logic lives in electron/lib/overlay/router/model/bundle.mjs (tested there).
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { RouterBundleError, bundleRouterModel, printChecksums, ROUTER_BUNDLE_DIR } from '../electron/lib/overlay/router/model/bundle.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))
const appRoot = path.join(here, '..')
const readJson = (file) => JSON.parse(fs.readFileSync(file, 'utf8'))
const manifest = readJson(path.join(appRoot, 'electron', 'lib', 'overlay', 'router', 'model', 'router-model.json'))
const sourceConfig = readJson(path.join(here, 'router-model-source.json'))
const args = process.argv.slice(2)

try {
  const at = args.indexOf('--print-checksums')
  if (at >= 0) {
    if (!args[at + 1]) throw new RouterBundleError('usage: --print-checksums <folder with onnx/model_int8.onnx and tokenizer.json>')
    await printChecksums(manifest, path.resolve(args[at + 1]))
  } else {
    await bundleRouterModel({
      manifest,
      sourceConfig,
      dest: path.join(appRoot, 'resources', ROUTER_BUNDLE_DIR),
      soft: args.includes('--soft'),
    })
  }
} catch (err) {
  if (err instanceof RouterBundleError) {
    console.error(`\n✗ router model: ${err.message}\n`)
    process.exit(1)
  }
  throw err
}
