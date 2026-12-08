import { describe, expect, it } from 'vitest'
import { createTestCall } from '../testing'

const LONG_ANSWER = ['Primeira frase da resposta. ', 'Segunda frase bem mais longa aqui. ', 'Terceira frase final.']

describe('merge window', () => {
  it('reopens the turn, aborts the agent run and answers the merged text', async () => {
    const call = await createTestCall()
    call.stt.enqueue({ final: 'eu queria saber' }, { final: 'sobre o preço' })
    call.agent.enqueue({ wait: 5000 }, { delta: 'nunca falado.' })
    call.agent.enqueue({ delta: 'O preço é baixo.' })

    await call.driver.speak(600)
    await call.driver.silence(800) // committed, the agent is thinking
    expect(call.session.phase).toBe('thinking')
    await call.driver.silence(200)
    await call.driver.speak(600) // continues the sentence inside the merge window
    expect(call.agent.requests[0].aborted).toBe(true)
    expect(call.session.phase).toBe('hearing')
    await call.driver.silence(800)

    const turns = call.eventsOfType('turn-committed').map((e) => e.turn)
    expect(turns).toHaveLength(2)
    expect(turns[1]).toMatchObject({ text: 'eu queria saber sobre o preço', fragments: 2 })
    expect(call.agent.requests.map((r) => r.text)).toEqual(['eu queria saber', 'eu queria saber sobre o preço'])
    await call.clock.advance(2000)
    expect(call.tts.calls).toEqual(['O preço é baixo.'])
  })

  it('does not merge once the agent is audible: it is an interruption instead', async () => {
    const call = await createTestCall()
    call.stt.enqueue({ final: 'primeira pergunta' }, { partials: ['espera um', 'espera um momento'], final: 'espera um momento' })
    call.agent.enqueue({ delta: LONG_ANSWER.join('') })
    call.agent.enqueue({ delta: 'Certo.' })
    await call.driver.speak(600)
    await call.driver.silence(800)
    await call.clock.advance(300)
    expect(call.session.phase).toBe('speaking')
    await call.driver.speak(800)
    expect(call.eventsOfType('interrupted')).toHaveLength(1)
    await call.driver.silence(900)
    expect(call.eventsOfType('turn-committed').map((e) => e.turn.text)).toEqual(['primeira pergunta', 'espera um momento'])
    expect(call.eventsOfType('turn-committed')[1].turn.fragments).toBe(1)
  })
})

describe('interruption', () => {
  async function speakingCall(minWords?: number) {
    const call = await createTestCall({
      tts: { chunkMs: 500 },
      config: minWords === undefined ? {} : { interruption: { enabled: true, minSpeechMs: 350, minWords } },
    })
    call.stt.enqueue({ final: 'conta uma história' })
    call.agent.enqueue({ delta: LONG_ANSWER.join('') })
    await call.driver.speak(600)
    await call.driver.silence(800)
    await call.clock.advance(1200) // about 1.2 s of the answer is heard
    expect(call.session.phase).toBe('speaking')
    return call
  }

  it('cuts the answer when the person speaks enough words, and keeps the first words', async () => {
    const call = await speakingCall()
    call.stt.enqueue({ partials: ['espera', 'espera um momento'], final: 'espera um momento por favor' })
    call.agent.enqueue({ delta: 'Claro.' })

    await call.driver.speak(900)
    expect(call.eventsOfType('interrupted')).toHaveLength(1)
    expect(call.sink.flushes).toBeGreaterThan(0)
    expect(call.session.phase).toBe('hearing')

    const spoken = call.agent.spoken[0]
    const full = LONG_ANSWER.join('').replace(/\s+/g, ' ')
    expect(spoken.length).toBeGreaterThan(0)
    expect(spoken.length).toBeLessThan(full.trim().length)
    expect(full.startsWith(spoken)).toBe(true)
    expect([' ', undefined]).toContain(full[spoken.length])
    expect(call.eventsOfType('interrupted')[0].spokenText).toBe(spoken)
    expect(call.eventsOfType('speaking-ended').map((e) => e.reason)).toEqual(['interrupted'])

    await call.driver.silence(900)
    const turn = call.eventsOfType('turn-committed')[1].turn
    expect(turn.text).toBe('espera um momento por favor')
    expect(call.agent.requests[0].aborted).toBe(true)
    expect(call.tts.log.some((entry) => entry.startsWith('abort:'))).toBe(false) // all synthesised already
  })

  it('does not cut the agent for a backchannel under minWords', async () => {
    const call = await speakingCall()
    call.stt.enqueue({ partials: ['uhum'], final: 'uhum' })
    await call.driver.speak(600)
    await call.driver.silence(300)
    expect(call.eventsOfType('interrupted')).toHaveLength(0)
    expect(call.session.phase).toBe('speaking')
    expect(call.sink.flushes).toBe(0)
    expect(call.agent.spoken).toEqual([])
    expect(call.stt.sessions[1].cancelled).toBe(true)
  })

  it('does not cut the agent for a cough shorter than minSpeechMs', async () => {
    const call = await speakingCall(0)
    await call.driver.speak(200)
    await call.driver.silence(200)
    expect(call.eventsOfType('interrupted')).toHaveLength(0)
    expect(call.session.phase).toBe('speaking')
  })

  it('cuts on duration alone when minWords is 0', async () => {
    const call = await speakingCall(0)
    await call.driver.speak(500)
    expect(call.eventsOfType('interrupted')).toHaveLength(1)
  })

  it('counts a short phrase recognised only after the speech ended', async () => {
    const call = await speakingCall()
    call.stt.enqueue({ final: 'para aí agora' })
    await call.driver.speak(400)
    await call.driver.silence(100)
    expect(call.eventsOfType('interrupted')).toHaveLength(1)
    expect(call.session.phase).toBe('hearing')
  })

  it('lets the button cut the answer without word checks', async () => {
    const call = await speakingCall()
    call.session.interrupt()
    expect(call.session.phase).toBe('listening')
    expect(call.sink.flushes).toBeGreaterThan(0)
    expect(call.agent.requests[0].aborted).toBe(true)
    expect(call.agent.spoken).toHaveLength(1)
    expect(call.agent.spoken[0].length).toBeGreaterThan(0)
    expect(call.eventsOfType('interrupted')).toHaveLength(1)
    // The person can take the turn right away.
    call.stt.enqueue({ final: 'outra coisa' })
    await call.driver.speak(500)
    expect(call.session.phase).toBe('hearing')
  })

  it('ignores the button when nothing is being answered', async () => {
    const call = await createTestCall()
    call.session.interrupt()
    expect(call.eventsOfType('interrupted')).toHaveLength(0)
    expect(call.session.phase).toBe('listening')
  })

  it('ignores speech while the agent talks when interruption is disabled', async () => {
    const call = await createTestCall({ config: { interruption: { enabled: false, minSpeechMs: 350, minWords: 2 } } })
    call.stt.enqueue({ final: 'conta' })
    call.agent.enqueue({ delta: LONG_ANSWER.join('') })
    await call.driver.speak(600)
    await call.driver.silence(800)
    await call.clock.advance(500)
    await call.driver.speak(800)
    expect(call.eventsOfType('interrupted')).toHaveLength(0)
    expect(call.session.phase).toBe('speaking')
  })
})
