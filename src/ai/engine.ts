import type { ChatCompletionMessageParam, InitProgressReport, MLCEngineInterface } from '@mlc-ai/web-llm'
import { GenerateError, parseGenerated, targetMinutesFrom, type GeneratedPlan } from './generated'
import { OUTPUT_SCHEMA, SYSTEM_PROMPT } from './systemPrompt'

export const MODEL_ID = 'gemma-4-E2B-it-q4f16_1-MLC'

export type ChatTurn = { role: 'user'; text: string } | { role: 'assistant'; plan: GeneratedPlan }

/**
 * The assistant needs WebGPU and ~3.4 GB of graphics memory: only offered on laptops/PCs.
 * Touch devices (phones, tablets) are excluded; their browsers kill tabs that use that much memory.
 */
export function isAiSupported(): boolean {
  // ponytail: primary pointer as the device heuristic; an iPad with a mouse still counts as touch, a touchscreen laptop does not
  return 'gpu' in navigator && !window.matchMedia('(pointer: coarse)').matches
}

/** Downloads (first time) and starts the model. web-llm is imported here only, so it stays out of the main bundle. */
export async function loadEngine(onProgress: (p: InitProgressReport) => void): Promise<MLCEngineInterface> {
  const webllm = await import('@mlc-ai/web-llm')
  return webllm.CreateMLCEngine(MODEL_ID, { initProgressCallback: onProgress })
}

/** Whether the model files are already stored in this browser. */
export async function isModelCached(): Promise<boolean> {
  const webllm = await import('@mlc-ai/web-llm')
  return webllm.hasModelInCache(MODEL_ID)
}

/** Removes the model files from this browser's cache. Plans (IndexedDB) are not affected. */
export async function deleteModel(): Promise<void> {
  const webllm = await import('@mlc-ai/web-llm')
  await webllm.deleteModelAllInfoInCache(MODEL_ID)
}

type Engine = Pick<MLCEngineInterface, 'chat' | 'interruptGenerate'>

const aborted = () => new GenerateError('Abgebrochen.')

async function complete(engine: Engine, messages: ChatCompletionMessageParam[], signal?: AbortSignal) {
  let text = ''
  let cutOff = false
  try {
    const stream = await engine.chat.completions.create({
      messages,
      temperature: 0.4,
      // gemma-4-E2B has a 4096-token window; the system prompt takes ~1.7k, a previous plan ~0.8k
      max_tokens: 1500,
      stream: true,
      response_format: { type: 'json_object', schema: JSON.stringify(OUTPUT_SCHEMA) },
    })
    for await (const chunk of stream) {
      text += chunk.choices[0]?.delta?.content ?? ''
      if (chunk.choices[0]?.finish_reason === 'length') cutOff = true
      if (signal?.aborted) break
    }
  } catch (e) {
    if (signal?.aborted) throw aborted()
    throw new GenerateError(`Fehler im KI-Modell: ${e instanceof Error ? e.message : String(e)}`)
  }
  return { text, cutOff }
}

/**
 * Asks the model for a plan. Only the latest plan and the latest request are sent (the context window is small);
 * the lesson duration is still taken from all user turns. Retries once on unusable output.
 */
export async function generatePlan(engine: Engine, history: ChatTurn[], signal?: AbortSignal): Promise<GeneratedPlan> {
  if (signal?.aborted) throw aborted()
  const onAbort = () => engine.interruptGenerate()
  signal?.addEventListener('abort', onAbort, { once: true })
  try {
    const lastPlan = history.findLast((t) => t.role === 'assistant')
    const lastRequest = history.findLast((t) => t.role === 'user')
    const messages: ChatCompletionMessageParam[] = [{ role: 'system', content: SYSTEM_PROMPT }]
    if (lastPlan) messages.push({ role: 'assistant', content: JSON.stringify(lastPlan.plan) })
    if (lastRequest) messages.push({ role: 'user', content: lastRequest.text })
    const target = targetMinutesFrom(history.flatMap((t) => (t.role === 'user' ? [t.text] : [])))
    for (let attempt = 0; attempt < 2; attempt++) {
      const { text, cutOff } = await complete(engine, messages, signal)
      if (signal?.aborted) throw aborted()
      try {
        return parseGenerated(text, target)
      } catch (e) {
        if (!(e instanceof GenerateError)) throw e
        if (cutOff) throw new GenerateError('Der Plan wurde zu lang. Bitte weniger Blöcke oder kürzere Beschreibung verlangen.')
      }
    }
    throw new GenerateError('Konnte keinen gültigen Plan erzeugen. Bitte nochmals versuchen.')
  } finally {
    signal?.removeEventListener('abort', onAbort)
  }
}
