#!/usr/bin/env node
/**
 * Builds `audiocpp_server` (audio.cpp, Apache-2.0, ShugoAI), the helper process of the Lab's
 * Voice section (see electron/lib/voice-gen/adapters/audiocpp).
 *
 *   node scripts/build-audiocpp.mjs [--arch arm64|x64] [--force] [--soft]
 *
 * Output: resources/audio-engine/<platform>-<arch>/{audiocpp_server,LICENSE,NOTICE.txt,VERSION}.
 * Dev reads from there; electron-builder copies the folder to `Resources/audio-engine`
 * (extraResources). The licence and the notice travel with the binary: Apache-2.0 requires it.
 *
 * Reproducible: the source is pinned to ONE commit (AUDIOCPP_COMMIT), fetched shallowly with its
 * submodules; the stamp in VERSION makes a second run free. Only the model families the Lab
 * ships are compiled (audio8_tts, omnivoice), with the model specs compiled in
 * (AUDIOCPP_DEPLOYMENT_BUILD=ON), so the binary needs no folder of JSON next to it.
 *
 * Like the sd.cpp and whisper builds: static, Metal shaders embedded on macOS (no `.metal` file
 * to find at runtime), no OpenMP (it would link Homebrew's libomp), no OpenSSL. After the build
 * the script refuses a binary that depends on any library outside the system.
 *
 * `npm run dev` calls it with `--soft`: the first run compiles (several minutes), after that the
 * stamp makes it free. A failure in soft mode only warns; the Voice section then says the engine
 * is unavailable. In the release build it is fatal.
 *
 * macOS: Metal. Linux and Windows: CPU only for now.
 *
 * NOT RUN in the change that added it (it compiles a large C++ project): run it once and check
 * the Voice section before shipping.
 */
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

// Pinned: the commit the engine was validated with (Nov 2026).
const COMMIT = process.env.AUDIOCPP_COMMIT || '06c13737cc39481787a03465697b58b1c954b56f'
const REPO = 'https://github.com/0xShug0/audio.cpp.git'
const MODELS = 'audio8_tts;omnivoice'
const BINARY = 'audiocpp_server'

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

const work = path.join(root, '.audiocpp-build')
const src = path.join(work, 'audio.cpp')
const build = path.join(work, `build-${platform}-${arch}`)
const outDir = path.join(root, 'resources', 'audio-engine', `${platform}-${arch}`)
const stamp = path.join(outDir, 'VERSION')
const signature = `${COMMIT} models=${MODELS} deployment=on openmp=off`

const run = (cmd, argv, opts = {}) => execFileSync(cmd, argv, { stdio: 'inherit', ...opts })
const has = (cmd) => {
  try {
    execFileSync(cmd, ['--version'], { stdio: 'ignore' })
    return true
  } catch {
    return false
  }
}

if (!force && fs.existsSync(path.join(outDir, exe(BINARY))) && fs.existsSync(stamp) && fs.readFileSync(stamp, 'utf8').trim() === signature) {
  console.log(`» audio.cpp ${COMMIT.slice(0, 9)} (${platform}-${arch}) already built: ${path.relative(root, outDir)}`)
  process.exit(0)
}

function compile() {
  let cmake = 'cmake'
  if (!has(cmake)) {
    const venv = path.join(work, '.venv')
    cmake = path.join(venv, platform === 'win32' ? 'Scripts/cmake.exe' : 'bin/cmake')
    if (!fs.existsSync(cmake)) {
      console.log('» local cmake (venv in .audiocpp-build/.venv)')
      run('python3', ['-m', 'venv', venv])
      run(path.join(venv, platform === 'win32' ? 'Scripts/pip' : 'bin/pip'), ['install', '-q', 'cmake'])
    }
  }

  const currentCommit = () => {
    try {
      return execFileSync('git', ['-C', src, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()
    } catch {
      return null
    }
  }
  if (currentCommit() !== COMMIT) {
    console.log(`» downloading audio.cpp ${COMMIT.slice(0, 9)}`)
    fs.rmSync(src, { recursive: true, force: true })
    fs.mkdirSync(src, { recursive: true })
    // A commit (not a tag) is pinned: fetch exactly it, shallow.
    run('git', ['-C', src, 'init', '-q'])
    run('git', ['-C', src, 'remote', 'add', 'origin', REPO])
    run('git', ['-C', src, 'fetch', '-q', '--depth', '1', 'origin', COMMIT])
    run('git', ['-C', src, 'checkout', '-q', 'FETCH_HEAD'])
    run('git', ['-C', src, 'submodule', 'update', '--init', '--recursive', '--depth', '1'])
    if (currentCommit() !== COMMIT) throw new Error(`fetched a different commit than ${COMMIT}`)
  }

  const flags = [
    '-DCMAKE_BUILD_TYPE=Release',
    '-DENGINE_ENABLE_CUDA=OFF',
    '-DENGINE_ENABLE_VULKAN=OFF',
    '-DENGINE_ENABLE_OPENMP=OFF',
    '-DGGML_OPENMP=OFF',
    '-DENGINE_ENABLE_NATIVE_CPU=OFF', // runs on any machine of the same architecture
    '-DENGINE_BUILD_TESTS=OFF',
    '-DENGINE_BUILD_EXAMPLES=OFF',
    '-DAUDIOCPP_DEPLOYMENT_BUILD=ON',
    '-DAUDIOCPP_BUILD_NATIVE_MODEL_MANAGER=OFF',
    '-DAUDIOCPP_USE_SYSTEM_OPENSSL=OFF',
    '-DAUDIOCPP_MODEL_SET=custom',
    `-DAUDIOCPP_MODELS=${MODELS}`,
  ]
  if (platform === 'darwin') {
    flags.push(
      '-DENGINE_ENABLE_METAL=ON',
      '-DGGML_METAL_EMBED_LIBRARY=ON',
      `-DCMAKE_OSX_ARCHITECTURES=${arch === 'x64' ? 'x86_64' : 'arm64'}`,
      // audio.cpp uses std::to_chars(double), which libc++ only provides from macOS 13.3. This is
      // above the app floor (12.0), so the audio engine needs 13.3+; the app itself still runs on 12.
      '-DCMAKE_OSX_DEPLOYMENT_TARGET=13.3',
    )
  } else {
    flags.push('-DENGINE_ENABLE_METAL=OFF')
  }

  console.log(`» compiling audio.cpp ${COMMIT.slice(0, 9)} (${platform}-${arch}, ${platform === 'darwin' ? 'Metal' : 'CPU'})`)
  run(cmake, ['-S', src, '-B', build, ...flags])
  const jobs = String(os.availableParallelism?.() ?? os.cpus().length)
  run(cmake, ['--build', build, '--config', 'Release', '--target', BINARY, '-j', jobs])

  fs.rmSync(outDir, { recursive: true, force: true })
  fs.mkdirSync(outDir, { recursive: true })
  const candidates = [path.join(build, 'bin', exe(BINARY)), path.join(build, 'bin', 'Release', exe(BINARY))]
  const built = candidates.find((file) => fs.existsSync(file))
  if (!built) throw new Error(`${BINARY} did not show up in ${candidates.join(' nor in ')}`)
  const target = path.join(outDir, exe(BINARY))
  fs.copyFileSync(built, target)
  fs.chmodSync(target, 0o755)

  // Nothing may depend on a library that only this machine has (Homebrew's libomp, an @rpath
  // dylib): it would work here and fail in the person's app.
  if (platform === 'darwin') {
    const libs = execFileSync('otool', ['-L', target], { encoding: 'utf8' })
    const bad = libs.split('\n').slice(1).filter((line) => /@rpath|\/opt\/homebrew|\/usr\/local/.test(line))
    if (bad.length > 0) throw new Error(`${BINARY} came out depending on libraries outside the system:\n${bad.join('\n')}`)
  }

  // Apache-2.0 §4: the licence travels with the binary, with a notice of what it is and where it came from.
  fs.copyFileSync(path.join(src, 'LICENSE'), path.join(outDir, 'LICENSE'))
  fs.writeFileSync(
    path.join(outDir, 'NOTICE.txt'),
    [
      'audiocpp_server — audio.cpp, Copyright 2026 ShugoAI LLC, licensed under the Apache License, Version 2.0.',
      `Source: ${REPO} at commit ${COMMIT}`,
      'It also contains ggml (MIT), cJSON (MIT), cpp-httplib (MIT), sentencepiece (Apache-2.0), utf8proc (MIT) and libyaml (MIT);',
      'their notices are in the source tree above.',
      '',
      'The model weights are NOT part of this binary and are not distributed with the app: each one is downloaded by the user',
      'under its own licence (shown in the Lab before the download).',
      '',
    ].join('\n'),
  )
  fs.writeFileSync(stamp, `${signature}\n`)
  console.log(`» ready: ${path.relative(root, outDir)}`)
}

try {
  fs.mkdirSync(work, { recursive: true })
  compile()
} catch (err) {
  if (soft) {
    console.warn(`» audio.cpp: ${err?.message ?? err}`)
    console.warn('» going on without the voice engine — the Lab Voice section stays unavailable until `npm run audiocpp:build` succeeds')
  } else {
    console.error(err)
    process.exitCode = 1
  }
}
