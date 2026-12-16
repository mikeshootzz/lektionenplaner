import { afterEach, describe, expect, test, vi } from 'vitest'
import { generatePlan, isAiSupported } from './engine'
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
function fakeEngine(answers: string[], duringStream?: () => void, finishReason = 'stop') {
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
            yield { choices: [{ delta: { content: answer.slice(5) }, finish_reason: finishReason }] }
          })()
        },
      },
    },
  }
}

// ponytail: the fake only covers the slice of MLCEngineInterface that generatePlan uses
const asEngine = (f: ReturnType<typeof fakeEngine>) => f as unknown as Parameters<typeof generatePlan>[0]

describe('generatePlan', () => {
  test('sends only the latest plan and the latest request, to stay inside the context window (review #3)', async () => {
    const fake = fakeEngine([JSON.stringify(valid)])
    const older = { ...valid, thema: 'Alt' }
    await generatePlan(asEngine(fake), [
      { role: 'user', text: '45 min A' },
      { role: 'assistant', plan: older },
      { role: 'user', text: 'B' },
      { role: 'assistant', plan: valid },
      { role: 'user', text: 'C' },
    ])
    expect(fake.calls[0].messages).toEqual([
      { role: 'system', content: SYSTEM_PROMPT },
      { role: 'assistant', content: JSON.stringify(valid) },
      { role: 'user', content: 'C' },
    ])
  })

  test('a cut-off answer is not retried (review #4)', async () => {
    const fake = fakeEngine(['{"thema": "abgeschnit'], undefined, 'length')
    await expect(generatePlan(asEngine(fake), [{ role: 'user', text: 'A' }])).rejects.toThrow(
      'Der Plan wurde zu lang. Bitte weniger Blöcke oder kürzere Beschreibung verlangen.',
    )
    expect(fake.calls).toHaveLength(1)
  })

  test('engine errors become a German GenerateError (review #3)', async () => {
    const fake = fakeEngine([])
    fake.chat.completions.create = async () => {
      throw new Error('ContextWindowSizeExceededError: prompt too long')
    }
    await expect(generatePlan(asEngine(fake), [{ role: 'user', text: 'A' }])).rejects.toThrow(
      'Fehler im KI-Modell: ContextWindowSizeExceededError: prompt too long',
    )
  })

  test('sends system prompt, the previous plan as JSON and the request', async () => {
    const fake = fakeEngine([JSON.stringify(valid)])
    await generatePlan(asEngine(fake), [
      { role: 'user', text: '45 min A' },
      { role: 'assistant', plan: valid },
      { role: 'user', text: 'länger üben' },
    ])
    expect(fake.calls[0].messages).toEqual([
      { role: 'system', content: SYSTEM_PROMPT },
      { role: 'assistant', content: JSON.stringify(valid) },
      { role: 'user', content: 'länger üben' },
    ])
    expect(fake.calls[0]).toMatchObject({ temperature: 0.4, max_tokens: 1500, stream: true })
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

describe('isAiSupported', () => {
  function device({ gpu, coarse }: { gpu: boolean; coarse: boolean }) {
    if (gpu) Object.defineProperty(navigator, 'gpu', { value: {}, configurable: true })
    window.matchMedia = vi.fn((query: string) => ({ matches: query === '(pointer: coarse)' && coarse }) as MediaQueryList)
  }

  afterEach(() => {
    Reflect.deleteProperty(navigator, 'gpu')
  })

  test('laptop with WebGPU', () => {
    device({ gpu: true, coarse: false })
    expect(isAiSupported()).toBe(true)
  })

  test('browser without WebGPU', () => {
    device({ gpu: false, coarse: false })
    expect(isAiSupported()).toBe(false)
  })

  test('phone or tablet, even with WebGPU', () => {
    device({ gpu: true, coarse: true })
    expect(isAiSupported()).toBe(false)
  })
})
