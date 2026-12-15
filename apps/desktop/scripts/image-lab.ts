/**
 * A test bench for the image engine, without the app: list, download and try models from a
 * terminal, and compare them. It uses the same composition root as the app, so what works here
 * works there.
 *
 *   npx vite-node -c vitest.config.ts scripts/image-lab.ts -- list
 *   npx vite-node -c vitest.config.ts scripts/image-lab.ts -- download z-image-turbo-q4
 *   npx vite-node -c vitest.config.ts scripts/image-lab.ts -- generate z-image-turbo-q4 "a red fox in the snow" --size 512 --out fox.png
 *   npx vite-node -c vitest.config.ts scripts/image-lab.ts -- upscale realesrgan-x4plus fox.png --out fox-4x.png
 *   npx vite-node -c vitest.config.ts scripts/image-lab.ts -- edit flux2-klein-4b-q4 fox.png "make the scarf blue" [--mask mask.png] [--expand 0,256,0,0] --out edited.png
 *
 * Needs the sd.cpp binaries: ORBIT_SD_BIN_DIR=<folder with sd-server and sd-cli>.
 * Data (models, history, custom-models.json) goes to --data-dir (default ~/.orbit-image-lab).
 *
 * To try a model that is not in the catalog, declare it in <data-dir>/custom-models.json
 * (an array of model specs; `files[].localPath` points at weights you already have) and it shows
 * up in `list`. See `shared/src/image-gen.ts` (`ImageModelSpec`) for the fields.
 */
import fsp from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import type { ImageJobEvent } from '@shared/image-gen'
import { createImageEngine } from '../electron/lib/image-gen/compose'

function flag(args: string[], name: string): string | undefined {
  const i = args.indexOf(`--${name}`)
  return i >= 0 ? args[i + 1] : undefined
}

function positional(args: string[]): string[] {
  const out: string[] = []
  for (let i = 0; i < args.length; i++) {
    if (args[i].startsWith('--')) i++
    else out.push(args[i])
  }
  return out
}

const gb = (bytes: number) => `${(bytes / 1024 ** 3).toFixed(1)} GB`

async function main(): Promise<void> {
  const args = process.argv.slice(2).filter((a) => a !== '--')
  const [command, ...rest] = positional(args)
  const dataDir = flag(args, 'data-dir') ?? path.join(os.homedir(), '.orbit-image-lab')
  await fsp.mkdir(dataDir, { recursive: true })

  const finished = new Map<string, (event: ImageJobEvent) => void>()
  const { service, catalog } = createImageEngine({
    dataDir,
    totalMemGb: () => os.totalmem() / 1024 ** 3,
    binaries: { envDir: process.env.ORBIT_SD_BIN_DIR, platform: process.platform, arch: process.arch },
    events: {
      job: (event) => {
        if (event.stage === 'sampling' && event.total) process.stdout.write(`\r  sampling ${event.completed ?? 0}/${event.total}   `)
        else if (event.stage !== 'queued') process.stdout.write(`\r  ${event.stage}                    `)
        if (['done', 'error', 'cancelled'].includes(event.stage)) finished.get(event.jobId)?.(event)
      },
      download: (p) => {
        const pct = p.totalBytes ? Math.floor((p.receivedBytes / p.totalBytes) * 100) : 0
        process.stdout.write(`\r  ${p.modelId}: ${pct}% (${gb(p.receivedBytes)} of ${gb(p.totalBytes)})${p.error ? ` — ${p.error}` : ''}   `)
      },
    },
  })

  const waitJob = (jobId: string) => new Promise<ImageJobEvent>((resolve) => finished.set(jobId, resolve))

  async function save(event: ImageJobEvent, out: string | undefined): Promise<void> {
    process.stdout.write('\n')
    if (event.stage !== 'done' || !event.record) {
      console.error(event.stage === 'error' ? `failed: ${event.error}` : event.stage)
      process.exitCode = 1
      return
    }
    const target = out ?? `${event.record.id}.png`
    await fsp.writeFile(target, await service.image(event.record.id))
    const r = event.record
    console.log(`${target}  ${r.width}x${r.height}  ${(r.durationMs / 1000).toFixed(1)} s  model=${r.modelId}${r.seed !== undefined ? ` seed=${r.seed}` : ''}`)
  }

  switch (command) {
    case 'list': {
      for (const m of await service.models()) {
        const s = m.spec
        console.log(`${s.id.padEnd(28)} ${s.kind.padEnd(9)} ${m.state.padEnd(13)} ${gb(m.totalBytes).padStart(8)}  fit=${m.fit}  ${s.license.name}${s.origin === 'custom' ? '  (custom)' : ''}`)
      }
      for (const problem of await catalog.problems()) console.warn(`custom-models.json: ${problem}`)
      break
    }
    case 'download': {
      const id = rest[0]
      await service.startDownload(id)
      while ((await service.models()).find((m) => m.spec.id === id)?.state === 'downloading') {
        await new Promise((r) => setTimeout(r, 500))
      }
      process.stdout.write('\n')
      break
    }
    case 'generate': {
      const [modelId, prompt] = rest
      const size = flag(args, 'size')
      const { jobId } = await service.generate({
        modelId,
        prompt,
        negativePrompt: flag(args, 'negative'),
        width: size ? Number(size) : flag(args, 'width') ? Number(flag(args, 'width')) : undefined,
        height: size ? Number(size) : flag(args, 'height') ? Number(flag(args, 'height')) : undefined,
        steps: flag(args, 'steps') ? Number(flag(args, 'steps')) : undefined,
        guidance: flag(args, 'guidance') ? Number(flag(args, 'guidance')) : undefined,
        seed: flag(args, 'seed') ? Number(flag(args, 'seed')) : undefined,
      })
      await save(await waitJob(jobId), flag(args, 'out'))
      break
    }
    case 'edit': {
      const [modelId, input, prompt] = rest
      const imported = await service.importImage({ png: (await fsp.readFile(input)).toString('base64'), name: path.basename(input) })
      const mask = flag(args, 'mask')
      const expand = flag(args, 'expand')?.split(',').map(Number)
      const { jobId } = await service.generate({
        modelId,
        prompt: prompt ?? '',
        seed: flag(args, 'seed') ? Number(flag(args, 'seed')) : undefined,
        width: flag(args, 'size') ? Number(flag(args, 'size')) : undefined,
        edit: {
          imageId: imported.id,
          mask: mask ? (await fsp.readFile(mask)).toString('base64') : undefined,
          expand: expand ? { top: expand[0], right: expand[1], bottom: expand[2], left: expand[3] } : undefined,
          strength: flag(args, 'strength') ? Number(flag(args, 'strength')) : undefined,
        },
      })
      await save(await waitJob(jobId), flag(args, 'out'))
      break
    }
    case 'upscale': {
      const [modelId, input] = rest
      // Bring the file into the library first so the result keeps its link to the original.
      const imported = await service.importImage({ png: (await fsp.readFile(input)).toString('base64'), name: path.basename(input) })
      const id = imported.id
      const { jobId } = await service.upscale({ modelId, imageId: id })
      await save(await waitJob(jobId), flag(args, 'out'))
      break
    }
    default:
      console.log('commands: list | download <model> | generate <model> "<prompt>" [--size N --steps N --seed N --negative "..." --out file.png] | upscale <model> <png> [--out file.png] | edit <model> <png> "<prompt>" [--mask m.png --expand t,r,b,l --strength 0.6 --out file.png]')
  }
  await service.releaseAll()
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err)
  process.exit(1)
})
