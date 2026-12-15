#!/usr/bin/env node
/**
 * Writes `electron/lib/image-gen/adapters/sdcpp/engine-manifest.json` from the engine binaries
 * that the release workflow built, so the app can download them and check size and sha256.
 *
 *   node scripts/sdcpp-manifest.mjs <assets-dir> <release-tag> [--repo owner/name]
 *
 * <assets-dir> holds files named `<binary>-<platform>-<arch>[.exe]` (sd-server-darwin-arm64,
 * sd-cli-win32-x64.exe, ...). In the app they are saved as `<binary>[.exe]` under `<userData>/image-gen/bin/`.
 */
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const [dir, tag, ...rest] = process.argv.slice(2)
if (!dir || !tag) {
  console.error('usage: sdcpp-manifest.mjs <assets-dir> <release-tag> [--repo owner/name]')
  process.exit(1)
}
const repo = rest.includes('--repo') ? rest[rest.indexOf('--repo') + 1] : 'Fragmentslabs/Orbit'
const NAME = /^(sd-server|sd-cli)-(darwin|linux|win32)-(arm64|x64)(\.exe)?$/

const platforms = {}
for (const asset of fs.readdirSync(dir).sort()) {
  const match = NAME.exec(asset)
  if (!match) continue
  const [, binary, platform, arch, exe] = match
  const file = path.join(dir, asset)
  const bytes = fs.statSync(file).size
  const sha256 = crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')
  const key = `${platform}-${arch}`
  ;(platforms[key] ??= []).push({
    name: `${binary}${exe ?? ''}`,
    url: `https://github.com/${repo}/releases/download/${tag}/${asset}`,
    bytes,
    sha256,
  })
}
for (const [key, files] of Object.entries(platforms)) {
  if (files.length !== 2) throw new Error(`${key} needs sd-server and sd-cli, found ${files.map((f) => f.name).join(', ')}`)
}

const out = path.join(root, 'electron/lib/image-gen/adapters/sdcpp/engine-manifest.json')
fs.writeFileSync(out, `${JSON.stringify({ version: tag, platforms }, null, 2)}\n`)
console.log(`» ${path.relative(root, out)}: ${Object.keys(platforms).join(', ') || 'no platforms'}`)
