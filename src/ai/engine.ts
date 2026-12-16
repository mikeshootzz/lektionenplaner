import type { ChatCompletionMessageParam, InitProgressReport, MLCEngineInterface } from '@mlc-ai/web-llm'
import { GenerateError, parseGenerated, targetMinutesFrom, type GeneratedPlan } from './generated'
import { OUTPUT_SCHEMA, SYSTEM_PROMPT } from './systemPrompt'

export const MODEL_ID = 'gemma-4-E2B-it-q4f16_1-MLC'

export type ChatTurn = { role: 'user'; text: string } | { role: 'assistant'; plan: GeneratedPlan }

export function hasWebGPU(): boolean {
  return 'gpu' in navigator
}

/** Downloads (first time) and starts the model. web-llm is imported here only, so it stays out of the main bundle. */
export async function loadEngine(onProgress: (p: InitProgressReport) => void): Promise<MLCEngineInterface> {
  const webllm = await import('@mlc-ai/web-llm')
  return webllm.CreateMLCEngine(MODEL_ID, { initProgressCallback: onProgress })
}

type Engine = Pick<MLCEngineInterface, 'chat' | 'interruptGenerate'>

const aborted = () => new GenerateError('Abgebrochen.')

async function complete(engine: Engine, messages: ChatCompletionMessageParam[], signal?: AbortSignal) {
  const stream = await engine.chat.completions.create({
    messages,
    temperature: 0.4,
    max_tokens: 2000,
    stream: true,
    response_format: { type: 'json_object', schema: JSON.stringify(OUTPUT_SCHEMA) },
  })
  let text = ''
  for await (const chunk of stream) {
    text += chunk.choices[0]?.delta?.content ?? ''
    if (signal?.aborted) break
  }
  return text
}

/** Asks the model for a plan for the conversation so far. Retries once on unusable output. */
export async function generatePlan(engine: Engine, history: ChatTurn[], signal?: AbortSignal): Promise<GeneratedPlan> {
  if (signal?.aborted) throw aborted()
  const onAbort = () => engine.interruptGenerate()
  signal?.addEventListener('abort', onAbort, { once: true })
  try {
    const messages: ChatCompletionMessageParam[] = [
      { role: 'system', content: SYSTEM_PROMPT },
      ...history.map((t): ChatCompletionMessageParam =>
        t.role === 'user' ? { role: 'user', content: t.text } : { role: 'assistant', content: JSON.stringify(t.plan) },
      ),
    ]
    const target = targetMinutesFrom(history.flatMap((t) => (t.role === 'user' ? [t.text] : [])))
    for (let attempt = 0; attempt < 2; attempt++) {
      const text = await complete(engine, messages, signal)
      if (signal?.aborted) throw aborted()
      try {
        return parseGenerated(text, target)
      } catch (e) {
        if (!(e instanceof GenerateError)) throw e
      }
    }
    throw new GenerateError('Konnte keinen gültigen Plan erzeugen. Bitte nochmals versuchen.')
  } finally {
    signal?.removeEventListener('abort', onAbort)
  }
}
