#!/usr/bin/env node
/**
 * Builds `sd-server` and `sd-cli` (stable-diffusion.cpp), the helper processes of the local
 * image engine (see electron/lib/image-gen/adapters/sdcpp).
 *
 *   node scripts/build-sdcpp.mjs [--arch arm64|x64] [--force] [--soft]
 *
 * Output: resources/image-engine/<platform>-<arch>/{sd-server,sd-cli} — dev reads from there,
 * and electron-builder copies the folder to `Resources/image-engine` of the app (extraResources).
 *
 * Like the whisper build: STATIC, with the Metal shaders embedded on macOS (one executable,
 * no dylib or `.metal` to find at runtime) and `GGML_NATIVE=OFF` so it runs on any machine of
 * the same architecture. The difference from a plain build is SD_OPENSSL=OFF: the default links
 * the Homebrew OpenSSL dynamically, which does not exist on the person's machine. The engine
 * only talks to 127.0.0.1 over plain HTTP, so TLS is not needed.
 *
 * `npm run dev` calls it with `--soft`: the first run compiles (a few minutes), after that the
 * stamp makes it free. A failure in soft mode only warns; the Images page then says the engine is
 * unavailable. In the release build it is fatal.
 *
 * macOS: Metal. Linux and Windows: CPU only for now (slow; a Vulkan/CUDA build is a later step).
 */
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const TAG = process.env.SDCPP_TAG || 'master-1221-9e2415c'
const REPO = 'https://github.com/leejet/stable-diffusion.cpp.git'
const BINARIES = ['sd-server', 'sd-cli']

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const args = process.argv.slice(2)
const argValue = (name) => {
  const i = args.indexOf(name)
  return i >= 0 ? args[i + 1] : undefined
}
const arch = argValue('--arch') || process.arch
const force = args.includes('--force')
const soft = args.includes('--soft')
const platform = process.platform
const exe = (name) => (platform === 'win32' ? `${name}.exe` : name)

const work = path.join(root, '.sdcpp-build')
const src = path.join(work, 'stable-diffusion.cpp')
const build = path.join(work, `build-${platform}-${arch}`)
const outDir = path.join(root, 'resources', 'image-engine', `${platform}-${arch}`)
const stamp = path.join(outDir, 'VERSION')
const signature = `${TAG} openssl=off`

const run = (cmd, argv, opts = {}) => execFileSync(cmd, argv, { stdio: 'inherit', ...opts })
const has = (cmd) => {
  try {
    execFileSync(cmd, ['--version'], { stdio: 'ignore' })
    return true
  } catch {
    return false
  }
}

if (!force && BINARIES.every((name) => fs.existsSync(path.join(outDir, exe(name)))) && fs.existsSync(stamp) && fs.readFileSync(stamp, 'utf8').trim() === signature) {
  console.log(`» sd.cpp ${TAG} (${platform}-${arch}) already built: ${path.relative(root, outDir)}`)
  process.exit(0)
}

function compile() {
  let cmake = 'cmake'
  if (!has(cmake)) {
    const venv = path.join(work, '.venv')
    cmake = path.join(venv, platform === 'win32' ? 'Scripts/cmake.exe' : 'bin/cmake')
    if (!fs.existsSync(cmake)) {
      console.log('» local cmake (venv in .sdcpp-build/.venv)')
      run('python3', ['-m', 'venv', venv])
      run(path.join(venv, platform === 'win32' ? 'Scripts/pip' : 'bin/pip'), ['install', '-q', 'cmake'])
    }
  }

  const currentTag = () => {
    try {
      return execFileSync('git', ['-C', src, 'describe', '--tags'], { encoding: 'utf8' }).trim()
    } catch {
      return null
    }
  }
  if (currentTag() !== TAG) {
    console.log(`» downloading stable-diffusion.cpp ${TAG}`)
    fs.rmSync(src, { recursive: true, force: true })
    run('git', ['clone', '-q', '--depth', '1', '--branch', TAG, REPO, src])
    // The submodules carry ggml and the image codecs the CLI links. A separate step: cloning
    // with --recurse-submodules and --depth together failed with "invalid index-pack output".
    run('git', ['-C', src, 'submodule', 'update', '--init', '--recursive', '--depth', '1'])
  }

  const flags = [
    '-DCMAKE_BUILD_TYPE=Release',
    '-DBUILD_SHARED_LIBS=OFF',
    '-DSD_BUILD_EXAMPLES=ON',
    '-DSD_OPENSSL=OFF',
    `-DGGML_NATIVE=${process.env.ORBIT_SDCPP_NATIVE === '1' ? 'ON' : 'OFF'}`,
  ]
  if (platform === 'darwin') {
    flags.push(
      '-DSD_METAL=ON',
      '-DGGML_METAL_EMBED_LIBRARY=ON',
      `-DCMAKE_OSX_ARCHITECTURES=${arch === 'x64' ? 'x86_64' : 'arm64'}`,
      // Same floor as the app (electron-builder.json5 → mac.minimumSystemVersion).
      '-DCMAKE_OSX_DEPLOYMENT_TARGET=12.0',
    )
  }

  console.log(`» compiling sd.cpp ${TAG} (${platform}-${arch}, static, no OpenSSL)`)
  run(cmake, ['-S', src, '-B', build, ...flags])
  const jobs = String(os.availableParallelism?.() ?? os.cpus().length)
  run(cmake, ['--build', build, '--config', 'Release', '--target', ...BINARIES, '-j', jobs])

  fs.rmSync(outDir, { recursive: true, force: true })
  fs.mkdirSync(outDir, { recursive: true })
  for (const name of BINARIES) {
    const candidates = [path.join(build, 'bin', exe(name)), path.join(build, 'bin', 'Release', exe(name))]
    const built = candidates.find((file) => fs.existsSync(file))
    if (!built) throw new Error(`${name} did not show up in ${candidates.join(' nor in ')}`)
    const target = path.join(outDir, exe(name))
    fs.copyFileSync(built, target)
    fs.chmodSync(target, 0o755)

    // Nothing may depend on a library that only this machine has (OpenSSL from Homebrew, an
    // @rpath dylib): it would work here and fail in the person's app.
    if (platform === 'darwin') {
      const libs = execFileSync('otool', ['-L', target], { encoding: 'utf8' })
      const bad = libs.split('\n').slice(1).filter((line) => /@rpath|\/opt\/homebrew|\/usr\/local/.test(line))
      if (bad.length > 0) throw new Error(`${name} came out depending on libraries outside the system:\n${bad.join('\n')}`)
    }
  }
  fs.writeFileSync(stamp, `${signature}\n`)
  console.log(`» ready: ${path.relative(root, outDir)}`)
}

try {
  fs.mkdirSync(work, { recursive: true })
  compile()
} catch (err) {
  if (soft) {
    console.warn(`» sd.cpp: ${err?.message ?? err}`)
    console.warn('» going on without the image engine — the Images page stays unavailable until `npm run sdcpp:build` succeeds')
  } else {
    console.error(err)
    process.exitCode = 1
  }
}
