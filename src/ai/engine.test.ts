import { describe, expect, test, vi } from 'vitest'
import { generatePlan } from './engine'
import { SYSTEM_PROMPT } from './systemPrompt'

const valid = {
  thema: 'Druckverband',
  zielsetzung: 'Jeder Tn kann …',
  teilnehmer: '16 Rekr',
  material: 'Flipchart',
  blocks: [
    { minutes: 10, title: 'Einstieg', ablauf: 'Ziel nennen', hinweise: '' },
    { minutes: 20, title: 'Üben', ablauf: '- A', hinweise: 'Zweiergruppen' },
  ],
}

/** Answers each create() call with the next string from `answers`, streamed in two chunks. */
function fakeEngine(answers: string[], duringStream?: () => void) {
  const calls: Record<string, unknown>[] = []
  return {
    calls,
    interruptGenerate: vi.fn(),
    chat: {
      completions: {
        create: async (params: Record<string, unknown>) => {
          calls.push(params)
          const answer = answers[calls.length - 1] ?? ''
          return (async function* () {
            yield { choices: [{ delta: { content: answer.slice(0, 5) } }] }
            duringStream?.()
            yield { choices: [{ delta: { content: answer.slice(5) } }] }
          })()
        },
      },
    },
  }
}

// ponytail: the fake only covers the slice of MLCEngineInterface that generatePlan uses
const asEngine = (f: ReturnType<typeof fakeEngine>) => f as unknown as Parameters<typeof generatePlan>[0]

describe('generatePlan', () => {
  test('sends system prompt and history as messages, assistant turns as JSON', async () => {
    const fake = fakeEngine([JSON.stringify(valid)])
    await generatePlan(asEngine(fake), [
      { role: 'user', text: '45 min A' },
      { role: 'assistant', plan: valid },
      { role: 'user', text: 'länger üben' },
    ])
    expect(fake.calls[0].messages).toEqual([
      { role: 'system', content: SYSTEM_PROMPT },
      { role: 'user', content: '45 min A' },
      { role: 'assistant', content: JSON.stringify(valid) },
      { role: 'user', content: 'länger üben' },
    ])
    expect(fake.calls[0]).toMatchObject({ temperature: 0.4, max_tokens: 2000, stream: true })
    expect(fake.calls[0].response_format).toMatchObject({ type: 'json_object' })
  })

  test('applies the target minutes from the user turns', async () => {
    const g = await generatePlan(asEngine(fakeEngine([JSON.stringify(valid)])), [{ role: 'user', text: '45 min A' }])
    expect(g.blocks.reduce((a, b) => a + b.minutes, 0)).toBe(45)
  })

  test('retries once on invalid output', async () => {
    const fake = fakeEngine(['kaputt', JSON.stringify(valid)])
    await expect(generatePlan(asEngine(fake), [{ role: 'user', text: 'A' }])).resolves.toMatchObject({
      thema: valid.thema,
    })
    expect(fake.calls).toHaveLength(2)
  })

  test('gives up after the retry', async () => {
    const fake = fakeEngine(['kaputt', 'kaputt'])
    await expect(generatePlan(asEngine(fake), [{ role: 'user', text: 'A' }])).rejects.toThrow(
      'Konnte keinen gültigen Plan erzeugen. Bitte nochmals versuchen.',
    )
    expect(fake.calls).toHaveLength(2)
  })

  test('abort interrupts and does not retry', async () => {
    const ctrl = new AbortController()
    const fake = fakeEngine(['kaputt', JSON.stringify(valid)], () => ctrl.abort())
    await expect(generatePlan(asEngine(fake), [{ role: 'user', text: 'A' }], ctrl.signal)).rejects.toThrow(
      'Abgebrochen.',
    )
    expect(fake.interruptGenerate).toHaveBeenCalled()
    expect(fake.calls).toHaveLength(1)
  })

  test('an already aborted signal does not start generating', async () => {
    const ctrl = new AbortController()
    ctrl.abort()
    const fake = fakeEngine([JSON.stringify(valid)])
    await expect(generatePlan(asEngine(fake), [{ role: 'user', text: 'A' }], ctrl.signal)).rejects.toThrow(
      'Abgebrochen.',
    )
    expect(fake.calls).toHaveLength(0)
  })
})
