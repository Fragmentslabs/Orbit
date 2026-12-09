import { describe, expect, it } from 'vitest'
import { createTestCall } from '../testing'

const NOTE = 'A tarefa terminou: a nota foi traduzida.'

describe('announce (the agent speaks without being asked)', () => {
  it('speaks at once when the line is quiet, without showing a turn the person never said', async () => {
    const call = await createTestCall()
    call.agent.enqueue({ delta: 'Pronto, a nota ficou em inglês.' })
    expect(call.session.announce(NOTE)).toBe(true)
    await call.clock.advance(3000)
    expect(call.agent.requests).toHaveLength(1)
    expect(call.agent.requests[0]).toMatchObject({ text: NOTE, origin: 'system' })
    expect(call.tts.calls).toEqual(['Pronto, a nota ficou em inglês.'])
    // The turn-committed event is what puts the person's words on screen: there are none.
    expect(call.eventsOfType('turn-committed')).toHaveLength(0)
    expect(call.session.phase).toBe('listening')
  })

  it('passes through thinking and speaking like any answer', async () => {
    const call = await createTestCall()
    call.agent.enqueue({ delta: 'Feito.' })
    call.session.announce(NOTE)
    await call.clock.advance(3000)
    expect(call.phases().join('>')).toBe('listening>thinking>speaking>listening')
  })

  it('waits while the person is talking, and goes once their turn is answered', async () => {
    const call = await createTestCall()
    call.stt.enqueue({ final: 'e o horário da reunião' })
    call.agent.enqueue({ delta: 'É às três.' })
    call.agent.enqueue({ delta: 'A tarefa terminou.' })
    await call.driver.speak(600)
    expect(call.session.phase).toBe('hearing')
    call.session.announce(NOTE)
    expect(call.agent.requests).toHaveLength(0)
    await call.driver.silence(800)
    await call.clock.advance(10_000)
    expect(call.agent.requests.map((r) => [r.text, r.origin ?? 'person'])).toEqual([
      ['e o horário da reunião', 'person'],
      [NOTE, 'system'],
    ])
    expect(call.tts.calls).toEqual(['É às três.', 'A tarefa terminou.'])
  })

  it('waits for the answer that is being spoken to end', async () => {
    const call = await createTestCall({ tts: { chunkMs: 500 } })
    call.stt.enqueue({ final: 'conta algo' })
    call.agent.enqueue({ delta: 'Uma resposta com duas partes. Segunda parte aqui.' })
    call.agent.enqueue({ delta: 'Aviso.' })
    await call.driver.speak(600)
    await call.driver.silence(800)
    await call.clock.advance(300)
    expect(call.session.phase).toBe('speaking')
    call.session.announce(NOTE)
    expect(call.agent.requests).toHaveLength(1)
    await call.clock.advance(20_000)
    expect(call.agent.requests).toHaveLength(2)
    // In order: the first answer is whole before the notice starts.
    expect(call.tts.calls.at(-1)).toBe('Aviso.')
  })

  it('the person can cut the notice off like any answer', async () => {
    const call = await createTestCall({ tts: { chunkMs: 500 } })
    call.stt.enqueue({ partials: ['espera um', 'espera um momento'], final: 'espera um momento' })
    call.agent.enqueue({ delta: 'Uma frase longa do aviso que demora a ser dita. Outra frase longa para continuar falando.' })
    call.agent.enqueue({ delta: 'Certo.' })
    call.session.announce(NOTE)
    await call.clock.advance(1200)
    expect(call.session.phase).toBe('speaking')
    await call.driver.speak(800)
    expect(call.eventsOfType('interrupted')).toHaveLength(1)
    expect(call.agent.requests[0].aborted).toBe(true)
  })

  it('queues several notices and says them one after the other', async () => {
    const call = await createTestCall()
    call.agent.enqueue({ delta: 'Primeiro aviso.' })
    call.agent.enqueue({ delta: 'Segundo aviso.' })
    call.session.announce('um')
    call.session.announce('dois')
    await call.clock.advance(10_000)
    expect(call.agent.requests.map((r) => r.text)).toEqual(['um', 'dois'])
    expect(call.tts.calls).toEqual(['Primeiro aviso.', 'Segundo aviso.'])
  })

  it('refuses after the call ended and ignores an empty note', async () => {
    const call = await createTestCall()
    expect(call.session.announce('   ')).toBe(false)
    await call.session.hangUp()
    expect(call.session.announce(NOTE)).toBe(false)
    expect(call.agent.requests).toHaveLength(0)
  })

  it('a failure in the notice does not take the call down at once', async () => {
    const call = await createTestCall()
    call.agent.enqueue({ fail: 'boom' })
    call.session.announce(NOTE)
    await call.clock.advance(3000)
    expect(call.eventsOfType('error')[0].error).toMatchObject({ code: 'agent-failed', fatal: false })
    expect(call.session.phase).toBe('listening')
  })
})
