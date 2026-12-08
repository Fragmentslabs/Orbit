import { describe, expect, it } from 'vitest'
import { createTestCall } from '../testing'

describe('call session: a normal turn', () => {
  it('goes listening -> hearing -> thinking -> speaking -> listening and emits the events', async () => {
    const call = await createTestCall()
    call.stt.enqueue({ partials: ['olá'], final: 'olá tudo bem' })
    call.agent.enqueue({ delta: 'Tudo bem. ' }, { delta: 'E você?' })

    await call.driver.speak(1000)
    await call.driver.silence(800)
    await call.clock.advance(2000)

    expect(call.phases()).toEqual(['listening', 'hearing', 'thinking', 'speaking', 'listening'])
    const types = call.events.map((e) => e.type)
    for (const expected of [
      'speech-started',
      'speech-ended',
      'partial-transcript',
      'turn-committed',
      'agent-text',
      'agent-sentence',
      'agent-finished',
      'speaking-started',
      'speaking-ended',
      'latency',
    ]) {
      expect(types).toContain(expected)
    }
    const turn = call.eventsOfType('turn-committed')[0].turn
    expect(turn).toMatchObject({ text: 'olá tudo bem', fragments: 1 })
    expect(call.agent.requests.map((r) => r.text)).toEqual(['olá tudo bem'])
    expect(call.eventsOfType('speaking-ended')[0].reason).toBe('finished')
    expect(call.eventsOfType('agent-finished')[0].text).toBe('Tudo bem. E você?')
    expect(call.tts.calls).toEqual(['Tudo bem.', 'E você?'])
    expect(call.sink.allChunks).toHaveLength(4)
  })

  it('opens the recogniser with the configured language and vocabulary', async () => {
    const call = await createTestCall({ config: { language: 'pt', vocabulary: ['Orbit'] } })
    call.stt.enqueue({ final: 'oi' })
    await call.driver.speak(200)
    expect(call.stt.openOptions[0]).toEqual({ language: 'pt', vocabulary: ['Orbit'] })
  })

  it('ignores audio before start and after hang-up', async () => {
    const call = await createTestCall()
    await call.session.hangUp()
    await call.driver.speak(200)
    expect(call.stt.sessions).toHaveLength(0)
    expect(call.session.phase).toBe('ended')
  })

  it('discards a noise-only turn without calling the agent', async () => {
    const call = await createTestCall()
    call.stt.enqueue({ final: '' })
    await call.driver.speak(200)
    await call.driver.silence(900)
    expect(call.agent.requests).toHaveLength(0)
    expect(call.session.phase).toBe('listening')
  })

  it('resamples input of another rate for the VAD and the recogniser', async () => {
    const call = await createTestCall({ vadSampleRate: 8000, stt: { sampleRate: 16000 } })
    call.stt.enqueue({ final: 'oi' })
    // 48 kHz input, 20 ms frames.
    const { speechChunk } = await import('../testing')
    for (let i = 0; i < 20; i++) {
      call.session.pushAudio(speechChunk(20, 48000, i * 20))
      await call.clock.advance(20)
    }
    const pushed = call.stt.sessions[0].pushedMs
    expect(pushed).toBeGreaterThan(300)
    expect(call.session.phase).toBe('hearing')
  })
})

describe('endpointing', () => {
  it('does not split the turn on a 400 ms breath inside a sentence', async () => {
    const call = await createTestCall()
    call.stt.enqueue({ final: 'quero saber o preço do plano anual' })
    await call.driver.speak(1000)
    await call.driver.silence(400)
    await call.driver.speak(1000)
    await call.driver.silence(900)
    expect(call.eventsOfType('turn-committed')).toHaveLength(1)
    expect(call.stt.sessions).toHaveLength(1)
    expect(call.agent.requests).toHaveLength(1)
  })

  it('commits after a long pause and starts a second turn for later speech', async () => {
    const call = await createTestCall()
    call.stt.enqueue({ final: 'primeira pergunta' }, { final: 'segunda pergunta' })
    call.agent.enqueue({ delta: 'Resposta um.' }, { delta: 'Resposta dois.' })
    await call.driver.speak(800)
    await call.driver.silence(800)
    expect(call.eventsOfType('turn-committed')).toHaveLength(1)
    await call.clock.advance(5000)
    await call.driver.speak(800)
    await call.driver.silence(800)
    expect(call.eventsOfType('turn-committed').map((e) => e.turn.text)).toEqual(['primeira pergunta', 'segunda pergunta'])
  })

  it('waits the unfinished extra when the transcript ends in a connector', async () => {
    const call = await createTestCall()
    call.stt.enqueue({ partials: ['eu queria saber se'], final: 'eu queria saber se funciona' })
    await call.driver.speak(600)
    await call.driver.silence(1000)
    expect(call.eventsOfType('turn-committed')).toHaveLength(0)
    await call.driver.silence(400)
    expect(call.eventsOfType('turn-committed')).toHaveLength(1)
  })

  it('commits an unfinished turn anyway at maxSilenceMs', async () => {
    const call = await createTestCall({ config: { endpointing: { minSilenceMs: 700, maxSilenceMs: 1000, mergeWindowMs: 1200, unfinishedExtraMs: 5000 } } })
    call.stt.enqueue({ partials: ['eu queria e'], final: 'eu queria e' })
    await call.driver.speak(600)
    await call.driver.silence(1100)
    expect(call.eventsOfType('turn-committed')).toHaveLength(1)
  })
})
