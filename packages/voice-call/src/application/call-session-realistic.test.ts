import { describe, expect, it } from 'vitest'
import { ANSWER_FIXTURES, createTestCall, streamIn, type AnswerFixture, type TestCall } from '../testing'

/**
 * What the person HEARS for answers written the way models really write them, streamed in pieces
 * of different sizes through the whole call (agent -> filters -> sentences -> voice).
 */

const normalise = (text: string): string => text.replace(/\s+/g, ' ').trim()
const wordsOf = (text: string): number => text.split(/\s+/).filter(Boolean).length

/**
 * Lets the call finish. A fake clock only lets a bounded number of promise turns through per step,
 * and an answer streamed character by character needs far more than that, so time moves in steps
 * until the call is back to listening.
 */
async function settle(call: TestCall, maxMs = 120_000): Promise<void> {
  for (let elapsed = 0; elapsed < maxMs && call.session.phase !== 'listening'; elapsed += 500) await call.clock.advance(500)
  await call.clock.advance(500)
}

async function hear(fixture: AnswerFixture, chunkSize: number): Promise<{ call: TestCall; spoken: string; sentences: string[] }> {
  const call = await createTestCall()
  call.agent.enqueue(...streamIn(fixture.text, chunkSize).map((delta) => ({ delta })))
  call.stt.enqueue({ final: 'pergunta' })
  await call.driver.speak(500)
  await call.driver.silence(800)
  await settle(call)
  const sentences = call.eventsOfType('agent-sentence').map((event) => event.displayText)
  return { call, spoken: call.tts.calls.join(' '), sentences }
}

describe.each(ANSWER_FIXTURES.map((fixture) => [fixture.name, fixture] as const))('what is heard: %s', (_name, fixture) => {
  it('says the openings and never what only makes sense on screen', async () => {
    const { spoken } = await hear(fixture, 11)
    for (const fragment of fixture.heard) expect(spoken, `missing: ${fragment}`).toContain(fragment)
    for (const fragment of fixture.silent) expect(spoken, `leaked: ${fragment}`).not.toContain(fragment)
    if (fixture.maxWords) expect(wordsOf(spoken)).toBeLessThanOrEqual(fixture.maxWords)
  })

  it('is the same whatever size the pieces arrive in', async () => {
    const reference = normalise((await hear(fixture, 0)).spoken)
    for (const size of [1, 3, 7, 29]) {
      expect(normalise((await hear(fixture, size)).spoken), `chunks of ${size}`).toBe(reference)
    }
  })

  it('only shows as captions text that is in the written answer, in order', async () => {
    const { sentences } = await hear(fixture, 5)
    const written = normalise(fixture.text.replace(/\*\*/g, ''))
    let from = 0
    for (const sentence of sentences) {
      const at = written.indexOf(normalise(sentence).replace(/\*\*/g, ''), from)
      expect(at, `not in the answer, or out of order: ${sentence}`).toBeGreaterThanOrEqual(from)
      from = at + 1
    }
  })

  it('never produces silence: whatever was spoken is non-empty text', async () => {
    const { call } = await hear(fixture, 9)
    for (const text of call.tts.calls) expect(text.trim().length).toBeGreaterThan(0)
  })
})

describe('what is heard around tools', () => {
  it('keeps the narration between tools quiet and still applies the digest to the final answer', async () => {
    const call = await createTestCall()
    const final = ANSWER_FIXTURES.find((fixture) => fixture.name === 'mermaid diagram')!.text
    call.agent.enqueue(
      { delta: 'Vou pesquisar isso.' },
      { tool: 'websearch' },
      { delta: 'Lendo o primeiro resultado com calma, aguarde.' },
      { toolEnd: 'websearch' },
      ...streamIn(final, 8).map((delta) => ({ delta })),
    )
    call.stt.enqueue({ final: 'pergunta' })
    await call.driver.speak(500)
    await call.driver.silence(800)
    await settle(call)
    const spoken = call.tts.calls.join(' ')
    expect(spoken).toContain('Vou pesquisar isso')
    expect(spoken).not.toContain('Lendo o primeiro resultado')
    expect(spoken).toContain('O servidor valida e abre a sessão')
    expect(spoken).not.toContain('-->')
    expect(call.session.phase).toBe('listening')
  })

  it('an answer made only of a diagram says nothing and the call goes back to listening', async () => {
    const call = await createTestCall()
    call.agent.enqueue(...streamIn('```mermaid\ngraph TD\n  A --> B\n```', 6).map((delta) => ({ delta })))
    call.stt.enqueue({ final: 'pergunta' })
    await call.driver.speak(500)
    await call.driver.silence(800)
    await settle(call)
    expect(call.tts.calls).toEqual([])
    expect(call.session.phase).toBe('listening')
  })
})
