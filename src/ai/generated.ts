import { createBlock, createPlan, type Plan } from '../model/plan'

export interface GeneratedBlock {
  minutes: number
  title: string
  ablauf: string
  hinweise: string
}

export interface GeneratedPlan {
  thema: string
  zielsetzung: string
  teilnehmer: string
  material: string
  blocks: GeneratedBlock[]
}

export class GenerateError extends Error {}

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim().replace(/ß/g, 'ss').replace(/ẞ/g, 'SS') : ''
}

function block(value: unknown): GeneratedBlock | null {
  const b = (value ?? {}) as Record<string, unknown>
  const title = text(b.title)
  const ablauf = text(b.ablauf)
    .split('\n')
    .filter((line) => line.trim() !== '')
    .join('\n')
  const hinweise = text(b.hinweise)
  if (!title && !ablauf && !hinweise) return null
  const minutes = Math.round(Number(b.minutes))
  if (!Number.isFinite(minutes) || minutes < 1) throw new GenerateError('Ungültige Zeitangabe im Plan.')
  return { minutes, title, ablauf, hinweise }
}

function scale(blocks: GeneratedBlock[], target: number): GeneratedBlock[] {
  const sum = blocks.reduce((a, b) => a + b.minutes, 0)
  if (sum === target) return blocks
  const scaled = blocks.map((b) => ({ ...b, minutes: Math.max(1, Math.round((b.minutes * target) / sum)) }))
  const longest = scaled.reduce((max, b, i) => (b.minutes > scaled[max].minutes ? i : max), 0)
  scaled[longest].minutes += target - scaled.reduce((a, b) => a + b.minutes, 0)
  // target too small for this many blocks: keep the model's minutes rather than invent negative ones
  return scaled[longest].minutes < 1 ? blocks : scaled
}

/** Parses and normalises the model's answer. Throws GenerateError if it is not a usable plan. */
export function parseGenerated(raw: string, targetMinutes: number | null): GeneratedPlan {
  const start = raw.indexOf('{')
  const end = raw.lastIndexOf('}')
  let data: Record<string, unknown>
  try {
    data = JSON.parse(raw.slice(start, end + 1))
  } catch {
    throw new GenerateError('Ungültige Antwort des Modells.')
  }
  if (start < 0 || typeof data !== 'object' || data === null) throw new GenerateError('Ungültige Antwort des Modells.')
  const rawBlocks = Array.isArray(data.blocks) ? data.blocks : []
  const blocks = rawBlocks.map(block).filter((b): b is GeneratedBlock => b !== null)
  if (blocks.length === 0) throw new GenerateError('Der Plan enthält keine Blöcke.')
  return {
    thema: text(data.thema),
    zielsetzung: text(data.zielsetzung),
    teilnehmer: text(data.teilnehmer),
    material: text(data.material),
    blocks: targetMinutes === null ? blocks : scale(blocks, targetMinutes),
  }
}

const HOURS_AND_MINUTES = /(?<![\d.,])(\d)\s*(?:stunden?|std\.?|h)\s*(\d{1,2})\s*(?:minuten|min)\b/gi
const HOURS = /(?<![\d.,'])(\d{1,2}(?:[.,]\d+)?)\s*(?:stunden?\b|std\b\.?|h\b)/gi
const MINUTES = /(?<![\d.,'])(\d+)\s*(?:minuten\b|min\b|'(?!\d))/gi
const MAX_LESSON_HOURS = 8
// ponytail: a single duration under 15 min is read as a phase ("Einstieg nur 3 min"), not the lesson length
const MIN_LESSON_MINUTES = 15

function durations(text: string): number[] {
  const found: number[] = []
  const rest = text.replace(HOURS_AND_MINUTES, (_, h: string, m: string) => {
    found.push(Number(h) * 60 + Number(m))
    return ' '
  })
  for (const [, h] of rest.matchAll(HOURS)) {
    const hours = Number(h.replace(',', '.'))
    if (hours > 0 && hours <= MAX_LESSON_HOURS) found.push(Math.round(hours * 60))
  }
  for (const [, m] of rest.matchAll(MINUTES)) found.push(Number(m))
  return found
}

/**
 * The lesson duration in minutes, or null. Takes the latest text that names exactly one duration of at least
 * 15 minutes; texts with several durations list phases and are ambiguous, so they are skipped.
 */
export function targetMinutesFrom(texts: string[]): number | null {
  for (const t of [...texts].reverse()) {
    const found = durations(t)
    if (found.length === 1 && found[0] >= MIN_LESSON_MINUTES) return found[0]
  }
  return null
}

export function toPlan(g: GeneratedPlan): Plan {
  return { ...createPlan(), ...g, blocks: g.blocks.map((b) => ({ ...createBlock(), ...b })) }
}
