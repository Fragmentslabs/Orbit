import http from 'node:http'
import type { ServerLauncher, ServerProcess } from '../../../lab/process'
import { encodeWav, tone } from '../../domain/wav'

/**
 * A stand-in for `audiocpp_server` that speaks the same two routes (`/health` and
 * `/v1/audio/speech`), so the adapter is exercised end to end over real HTTP without the binary
 * or any weights.
 */
export interface FakeAudioServerLog {
  /** Arguments each "process" was started with. */
  launches: string[][]
  /** Bodies posted to `/v1/audio/speech`. */
  bodies: Array<Record<string, unknown>>
  kills: number
}

export interface FakeAudioServerOptions {
  /** Answers the first N requests with this error body and status 500 (then behaves). */
  failFirst?: { count: number; message: string }
  /** Delay before answering, so a test can cancel in the middle. */
  delayMs?: number
}

export function fakeAudioLauncher(options: FakeAudioServerOptions = {}): { launcher: ServerLauncher; log: FakeAudioServerLog } {
  const log: FakeAudioServerLog = { launches: [], bodies: [], kills: 0 }
  let failures = options.failFirst?.count ?? 0

  const launcher: ServerLauncher = (_binary, args): ServerProcess => {
    log.launches.push(args)
    const exitListeners: Array<(code: number | null) => void> = []
    let closed = false
    const sockets = new Set<import('node:net').Socket>()

    const server = http.createServer((req, res) => {
      if (req.method === 'GET' && req.url === '/health') {
        res.writeHead(200, { 'content-type': 'application/json' })
        return res.end('{"ok":true}')
      }
      if (req.method === 'POST' && req.url === '/v1/audio/speech') {
        let raw = ''
        req.on('data', (chunk) => (raw += chunk))
        req.on('end', () => {
          const body = JSON.parse(raw) as Record<string, unknown>
          log.bodies.push(body)
          const answer = () => {
            if (failures > 0) {
              failures -= 1
              res.writeHead(500, { 'content-type': 'text/plain' })
              return res.end(options.failFirst!.message)
            }
            const text = String(body.input ?? '')
            const wav = encodeWav(tone(Math.max(200, text.length * 40), 24000, body.voice_ref ? 330 : 220), 24000)
            res.writeHead(200, { 'content-type': 'audio/wav' })
            res.end(Buffer.from(wav))
          }
          if (options.delayMs) setTimeout(answer, options.delayMs)
          else answer()
        })
        return
      }
      res.writeHead(404)
      res.end()
    })
    server.on('connection', (socket) => {
      sockets.add(socket)
      socket.on('close', () => sockets.delete(socket))
    })

    // The launcher is told the config file, not the port: read the port from it like the real server would.
    const configFile = args[args.indexOf('--config') + 1]
    void import('node:fs').then((fs) => {
      const port = (JSON.parse(fs.readFileSync(configFile, 'utf8')) as { port: number }).port
      server.listen(port, '127.0.0.1')
    })

    const close = () => {
      if (closed) return
      closed = true
      for (const socket of sockets) socket.destroy()
      server.close()
      for (const listener of exitListeners) listener(null)
    }
    return {
      kill: () => {
        log.kills += 1
        close()
      },
      onExit: (listener) => {
        exitListeners.push(listener)
      },
      tail: () => '',
    }
  }
  return { launcher, log }
}
