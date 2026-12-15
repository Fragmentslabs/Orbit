import { describe, expect, it } from 'vitest'
import { createTestCall } from '../testing'

const long = (word: string, n: number) => Array.from({ length: n }, () => word).join(' ')

async function ask(call: Awaited<ReturnType<typeof createTestCall>>, text: string) {
  call.stt.enqueue({ final: text })
  await call.driver.speak(500)
  await call.driver.silence(800)
}

describe('voice delivery on a call', () => {
  const story = `Era uma vez uma menina. ${long('detalhe', 70)}. Fim.`

  it('"lê tudo": reads a long answer whole, with nothing held', async () => {
    const call = await createTestCall()
    call.agent.enqueue({ delta: story })
    await ask(call, 'me conta uma história, lê tudo')
    await call.clock.advance(6000)
    expect(call.tts.calls.join(' ')).toContain('Fim.')
    expect(call.eventsOfType('held-text').at(-1)?.text ?? '').toBe('')
    expect(call.session.phase).toBe('listening')
  })

  it('default digest cuts the long answer and announces the held rest', async () => {
    const call = await createTestCall()
    call.agent.enqueue({ delta: story })
    await ask(call, 'o que aconteceu na história?')
    await call.clock.advance(3000)
    const spoken = call.tts.calls.join(' ')
    expect(spoken).toContain('Era uma vez uma menina.')
    expect(spoken).not.toContain('detalhe')
    const held = call.eventsOfType('held-text').at(-1)?.text ?? ''
    expect(held).toContain('detalhe')
    expect(held).not.toContain('Era uma vez')
  })

  it('"continua" reads the held rest with no new agent turn', async () => {
    const call = await createTestCall()
    call.agent.enqueue({ delta: story })
    await ask(call, 'o que aconteceu na história?')
    await call.clock.advance(3000)
    const requests = call.agent.requests.length
    const spokenBefore = call.tts.calls.length
    await ask(call, 'continua')
    await call.clock.advance(4000)
    expect(call.agent.requests).toHaveLength(requests)
    const spokenAfter = call.tts.calls.slice(spokenBefore).join(' ')
    expect(spokenAfter).toContain('detalhe')
    expect(spokenAfter).not.toContain('Era uma vez')
    expect(call.eventsOfType('held-text').at(-1)?.text ?? '').toBe('')
    expect(call.session.phase).toBe('listening')
  })

  it('"continua" without a held rest goes to the agent as a normal turn', async () => {
    const call = await createTestCall()
    call.agent.enqueue({ delta: 'Claro.' })
    await ask(call, 'continua')
    await call.clock.advance(1500)
    expect(call.agent.requests.map((r) => r.text)).toEqual(['continua'])
    expect(call.tts.calls.join(' ')).toContain('Claro.')
  })

  it('"só na tela" stays silent and keeps the whole answer on the held rest', async () => {
    const call = await createTestCall()
    call.agent.enqueue({ delta: 'Abre às oito e fecha às dez.' })
    await ask(call, 'que horas abre? só na tela')
    await call.clock.advance(1000)
    expect(call.tts.calls).toEqual([])
    expect(call.session.phase).toBe('listening')
    expect(call.eventsOfType('held-text').at(-1)?.text).toBe('Abre às oito e fecha às dez.')
  })

  it('speak(text) reads written text aloud with no agent turn and refuses while busy', async () => {
    const call = await createTestCall()
    expect(call.session.speak('   ')).toBe(false)
    expect(call.session.speak('O resto da resposta.')).toBe(true)
    expect(call.session.speak('Outra coisa.')).toBe(false)
    await call.clock.advance(2000)
    expect(call.agent.requests).toHaveLength(0)
    expect(call.tts.calls).toEqual(['O resto da resposta.'])
    expect(call.session.phase).toBe('listening')
  })
})
