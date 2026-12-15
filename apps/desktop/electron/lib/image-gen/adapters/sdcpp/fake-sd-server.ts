import http from 'node:http'
import { makePng } from '../fake/fakes'
import type { SdLauncher, SdProcess } from './server-manager'

/**
 * A stand-in for `sd-server` that speaks the same native API (`/sdcpp/v1/*`), so the adapter is
 * exercised end to end over real HTTP without the binary or any weights. Each poll of a job
 * advances one sampling step.
 */
export interface FakeSdServerLog {
  /** Arguments each "process" was started with. */
  launches: string[][]
  /** Bodies posted to `img_gen`. */
  bodies: Array<Record<string, unknown>>
  cancels: string[]
  kills: number
}

export function fakeSdLauncher(options: { failJobWith?: string; exitAtStart?: boolean } = {}): { launcher: SdLauncher; log: FakeSdServerLog } {
  const log: FakeSdServerLog = { launches: [], bodies: [], cancels: [], kills: 0 }

  const launcher: SdLauncher = (_binary, args): SdProcess => {
    log.launches.push(args)
    const exitListeners: Array<(code: number | null) => void> = []
    const jobs = new Map<string, { step: number; steps: number; width: number; height: number; cancelled: boolean }>()
    let next = 0
    let closed = false

    const server = http.createServer((req, res) => {
      const send = (status: number, body: unknown) => {
        res.writeHead(status, { 'content-type': 'application/json' })
        res.end(JSON.stringify(body))
      }
      const url = req.url ?? ''
      if (req.method === 'GET' && url === '/sdcpp/v1/capabilities') return send(200, { ok: true })

      if (req.method === 'POST' && url === '/sdcpp/v1/img_gen') {
        let raw = ''
        req.on('data', (chunk) => (raw += chunk))
        req.on('end', () => {
          const body = JSON.parse(raw) as { width: number; height: number; sample_params: { sample_steps: number } }
          log.bodies.push(body)
          const id = `job_${++next}`
          jobs.set(id, { step: 0, steps: body.sample_params.sample_steps, width: body.width, height: body.height, cancelled: false })
          send(202, { id, status: 'queued' })
        })
        return
      }

      const cancel = /^\/sdcpp\/v1\/jobs\/([^/]+)\/cancel$/.exec(url)
      if (req.method === 'POST' && cancel) {
        const job = jobs.get(cancel[1])
        if (job) job.cancelled = true
        log.cancels.push(cancel[1])
        return send(200, { id: cancel[1], status: 'cancelled' })
      }

      const poll = /^\/sdcpp\/v1\/jobs\/([^/]+)$/.exec(url)
      if (req.method === 'GET' && poll) {
        const job = jobs.get(poll[1])
        if (!job) return send(404, { error: 'unknown job' })
        if (job.cancelled) return send(200, { id: poll[1], status: 'cancelled', error: { code: 'cancelled', message: 'job cancelled by client' } })
        if (options.failJobWith) return send(200, { id: poll[1], status: 'failed', error: { code: 'generation_failed', message: options.failJobWith } })
        job.step += 1
        if (job.step <= job.steps) {
          return send(200, {
            id: poll[1],
            status: 'generating',
            progress: { stage: 'sampling', pass: 1, completed: job.step, total: job.steps, unit: 'steps' },
          })
        }
        const b64 = Buffer.from(makePng(job.width, job.height)).toString('base64')
        return send(200, { id: poll[1], status: 'completed', result: { images: [{ b64_json: b64 }] } })
      }
      send(404, { error: 'not found' })
    })

    const port = Number(args[args.indexOf('--listen-port') + 1])
    if (options.exitAtStart) {
      queueMicrotask(() => exitListeners.forEach((listener) => listener(1)))
    } else {
      server.listen(port, '127.0.0.1')
    }

    return {
      kill: () => {
        if (closed) return
        closed = true
        log.kills++
        server.closeAllConnections?.()
        server.close()
        exitListeners.forEach((listener) => listener(null))
      },
      onExit: (listener) => exitListeners.push(listener),
      tail: () => (options.exitAtStart ? 'fake: failed to load the model' : ''),
    }
  }
  return { launcher, log }
}
