import { describe, expect, it } from 'vitest'
import type { TurnDetector, TurnVerdict } from '../ports/turn-detector'
import { createTestCall, FakeClock, sleep } from '../testing'

async function ask(call: Awaited<ReturnType<typeof createTestCall>>, text = 'pergunta') {
  call.stt.enqueue({ final: text })
  await call.driver.speak(500)
  await call.driver.silence(800)
}

describe('tool narration', () => {
  it('speaks the lead and the final text but not what is written between tool events', async () => {
    const call = await createTestCall()
    call.agent.enqueue(
      { delta: 'Vou verificar isso' },
      { tool: 'search' },
      { delta: 'Pesquisando agora na web. Aguarde.' },
      { toolEnd: 'search' },
      { delta: 'Achei três resultados.' },
    )
    await ask(call)
    await call.clock.advance(3000)
    expect(call.tts.calls).toEqual(['Vou verificar isso', 'Achei três resultados.'])
    expect(call.eventsOfType('agent-sentence').map((e) => e.displayText)).toEqual(['Vou verificar isso', 'Achei três resultados.'])
    // The captions still get everything.
    expect(call.eventsOfType('agent-text').map((e) => e.text).join('')).toContain('Pesquisando')
    expect(call.session.phase).toBe('listening')
  })

  it('uses the injected speech normaliser and reports display and spoken text', async () => {
    const call = await createTestCall({ toSpeech: (text) => text.replace('3,5', 'três vírgula cinco') })
    call.agent.enqueue({ delta: 'Custa 3,5 reais.' })
    await ask(call)
    await call.clock.advance(1500)
    expect(call.eventsOfType('agent-sentence')[0]).toEqual({
      type: 'agent-sentence',
      displayText: 'Custa 3,5 reais.',
      spokenText: 'Custa três vírgula cinco reais.',
    })
    expect(call.tts.calls).toEqual(['Custa três vírgula cinco reais.'])
  })
})

describe('failures', () => {
  it('does not leave the call stuck in thinking when the agent fails, then recovers', async () => {
    const call = await createTestCall()
    call.agent.enqueue({ fail: 'boom' })
    call.agent.enqueue({ delta: 'Agora sim.' })
    await ask(call, 'primeira')
    await call.clock.advance(100)
    expect(call.session.phase).toBe('listening')
    const error = call.eventsOfType('error')[0].error
    expect(error).toMatchObject({ code: 'agent-failed', fatal: false })

    await ask(call, 'segunda')
    await call.clock.advance(2000)
    expect(call.tts.calls).toEqual(['Agora sim.'])
    expect(call.session.phase).toBe('listening')
  })

  it('ends the call after repeated agent failures', async () => {
    const call = await createTestCall()
    for (let i = 0; i < 3; i++) call.agent.enqueue({ fail: 'boom' })
    for (let i = 0; i < 3; i++) await ask(call, `pergunta ${i}`)
    await call.clock.advance(100)
    expect(call.session.phase).toBe('ended')
    expect(call.eventsOfType('error').map((e) => e.error.fatal)).toEqual([false, false, true])
  })

  it('skips a sentence the voice fails on and keeps going', async () => {
    const call = await createTestCall({ tts: { failOn: (text) => text.includes('quebra') } })
    call.agent.enqueue({ delta: 'Primeira. Esta quebra. Terceira.' })
    await ask(call)
    await call.clock.advance(3000)
    const errors = call.eventsOfType('error').map((e) => e.error)
    expect(errors).toEqual([expect.objectContaining({ code: 'tts-unavailable', fatal: false })])
    expect(call.sink.allChunks).toHaveLength(4)
    expect(call.session.phase).toBe('listening')
  })

  it('returns to listening when every sentence fails to synthesise', async () => {
    const call = await createTestCall({ tts: { failOn: () => true } })
    call.agent.enqueue({ delta: 'Nada sai.' })
    await ask(call)
    await call.clock.advance(500)
    expect(call.session.phase).toBe('listening')
  })

  it('ends the call when the recogniser cannot be opened', async () => {
    const call = await createTestCall({ stt: { failOpen: true } })
    await call.driver.speak(300)
    expect(call.session.phase).toBe('ended')
    expect(call.eventsOfType('error')[0].error).toMatchObject({ code: 'stt-unavailable', fatal: true })
  })
})

describe('hang up', () => {
  it('cancels the answer mid-way, flushes the sink and is idempotent', async () => {
    const call = await createTestCall({ tts: { chunkMs: 500 } })
    call.agent.enqueue({ delta: 'Uma frase longa. Outra frase longa. Mais uma frase.' })
    await ask(call)
    await call.clock.advance(700)
    expect(call.session.phase).toBe('speaking')

    await call.session.hangUp()
    await call.session.hangUp()
    expect(call.session.phase).toBe('ended')
    expect(call.sink.flushes).toBeGreaterThan(0)
    expect(call.agent.requests[0].aborted).toBe(true)
    expect(call.eventsOfType('speaking-ended').map((e) => e.reason)).toEqual(['hung-up'])
    expect(call.agent.spoken).toHaveLength(1)
    const chunks = call.sink.allChunks.length
    await call.clock.advance(5000)
    expect(call.sink.allChunks).toHaveLength(chunks)
    expect(call.clock.pendingTimers).toBe(0)
  })

  it('works before the call started and while the agent is thinking', async () => {
    const call = await createTestCall()
    call.agent.enqueue({ hang: true })
    await ask(call)
    expect(call.session.phase).toBe('thinking')
    await call.session.hangUp()
    expect(call.agent.requests[0].aborted).toBe(true)
    expect(call.session.phase).toBe('ended')
  })
})

describe('speech queue', () => {
  it('keeps at most `prefetch` sentences synthesised ahead and plays them in order', async () => {
    const call = await createTestCall({ tts: { chunkMs: 400, chunkDelayMs: 300 }, config: { speech: { maxChunkChars: 160, prefetch: 1 } } })
    call.agent.enqueue({ delta: 'Um. Dois. Três. Quatro.' })
    await ask(call)
    // Right after the text arrives, only the first two sentences are being synthesised.
    expect(call.tts.calls).toEqual(['Um.', 'Dois.'])
    await call.clock.advance(300)
    expect(call.tts.calls).toEqual(['Um.', 'Dois.'])
    await call.clock.advance(400)
    expect(call.tts.calls).toContain('Três.')
    await call.clock.advance(5000)
    expect(call.tts.calls).toEqual(['Um.', 'Dois.', 'Três.', 'Quatro.'])
    // Audio reached the sink in sentence order.
    const order = call.tts.log.filter((e) => e.startsWith('end:'))
    expect(order).toEqual(['end:Um.', 'end:Dois.', 'end:Três.', 'end:Quatro.'])
    expect(call.sink.allChunks).toHaveLength(8)
  })

  it('with prefetch 0 synthesises one sentence at a time', async () => {
    const call = await createTestCall({ tts: { chunkDelayMs: 100 }, config: { speech: { maxChunkChars: 160, prefetch: 0 } } })
    call.agent.enqueue({ delta: 'Um. Dois.' })
    await ask(call)
    expect(call.tts.calls).toEqual(['Um.'])
    await call.clock.advance(1000)
    expect(call.tts.calls).toEqual(['Um.', 'Dois.'])
  })
})

describe('latency report', () => {
  it('reports every stage of an answer', async () => {
    const call = await createTestCall({ tts: { chunkDelayMs: 100 } })
    call.agent.enqueue({ wait: 300 }, { delta: 'Resposta.' })
    await ask(call)
    await call.clock.advance(2000)
    const reports = call.eventsOfType('latency')
    expect(reports).toHaveLength(1)
    const report = reports[0].metrics
    expect(report.turnId).toBe(call.eventsOfType('turn-committed')[0].turn.id)
    expect(report.endpointingMs).toBeGreaterThanOrEqual(700)
    expect(report.endpointingMs).toBeLessThan(800)
    expect(report.transcriptionMs).toBe(0)
    expect(report.agentFirstTextMs).toBe(300)
    expect(report.voiceFirstAudioMs).toBe(100)
    expect(report.totalMs).toBe((report.endpointingMs ?? 0) + (report.transcriptionMs ?? 0) + 300 + 100)
  })

  it('omits the voice fields when nothing was spoken', async () => {
    const call = await createTestCall({ toSpeech: () => '' })
    call.agent.enqueue({ delta: 'Silêncio.' })
    await ask(call)
    await call.clock.advance(500)
    const report = call.eventsOfType('latency')[0].metrics
    expect(report.voiceFirstAudioMs).toBeUndefined()
    expect(report.totalMs).toBeUndefined()
    expect(report.agentFirstTextMs).toBeDefined()
  })
})

describe('turn detector port', () => {
  function detector(clock: FakeClock, answer: (silenceMs: number) => Promise<TurnVerdict>): TurnDetector & { calls: unknown[] } {
    const calls: unknown[] = []
    return {
      id: 'fake-detector',
      calls,
      evaluate: (input) => {
        calls.push(input)
        void clock
        return answer(input.silenceMs)
      },
    }
  }

  it('commits as soon as the detector says the turn is complete, with transcript and audio tail', async () => {
    const clock0 = new FakeClock()
    const det = detector(clock0, async () => ({ complete: true, confidence: 0.9 }))
    // Text that the heuristic would hold back; the detector overrides it.
    const call = await createTestCall({ turnDetector: det })
    call.stt.enqueue({ partials: ['eu queria saber se'], final: 'eu queria saber se' })
    await call.driver.speak(600)
    await call.driver.silence(800)
    expect(call.eventsOfType('turn-committed')).toHaveLength(1)
    const input = det.calls[0] as { transcript: string; silenceMs: number; audioTail: { samples: Int16Array } | null }
    expect(input.transcript).toBe('eu queria saber se')
    expect(input.silenceMs).toBeGreaterThanOrEqual(700)
    expect(input.audioTail?.samples.length).toBeGreaterThan(0)
  })

  it('keeps waiting while the detector says "not yet", up to maxSilenceMs', async () => {
    const det = detector(new FakeClock(), async () => ({ complete: false, confidence: 0.9 }))
    const call = await createTestCall({ turnDetector: det })
    call.stt.enqueue({ partials: ['oi'], final: 'oi' })
    await call.driver.speak(400)
    await call.driver.silence(2000)
    expect(call.eventsOfType('turn-committed')).toHaveLength(0)
    expect(det.calls.length).toBeGreaterThan(2)
    await call.driver.silence(700)
    expect(call.eventsOfType('turn-committed')).toHaveLength(1)
  })

  it('falls back to the heuristic when the detector throws', async () => {
    const det = detector(new FakeClock(), async () => {
      throw new Error('model crashed')
    })
    const call = await createTestCall({ turnDetector: det })
    call.stt.enqueue({ partials: ['tudo bem'], final: 'tudo bem' })
    await call.driver.speak(400)
    await call.driver.silence(800)
    expect(det.calls).toHaveLength(1)
    expect(call.eventsOfType('turn-committed')).toHaveLength(1)
  })

  it('falls back to the heuristic when the detector is too slow', async () => {
    let call!: Awaited<ReturnType<typeof createTestCall>>
    const det: TurnDetector = {
      id: 'slow',
      evaluate: async () => {
        await sleep(call.clock, 5000)
        return { complete: false, confidence: 1 }
      },
    }
    call = await createTestCall({ turnDetector: det })
    call.stt.enqueue({ partials: ['tudo bem'], final: 'tudo bem' })
    await call.driver.speak(400)
    await call.driver.silence(1300)
    // 700 ms pause + 400 ms detector timeout: decided by the heuristic, which sees a finished text.
    expect(call.eventsOfType('turn-committed')).toHaveLength(1)
  })
})
