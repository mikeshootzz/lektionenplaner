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
  // ponytail: remainder may push the longest block below 1 only for absurd targets (< block count); not worth handling
  scaled[longest].minutes += target - scaled.reduce((a, b) => a + b.minutes, 0)
  return scaled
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

const MINUTES = /(\d+)\s*(?:minuten\b|min\b|')/i
const HOURS = /(\d+(?:[.,]\d+)?)\s*(?:stunden?\b|std\b\.?|h\b)/i

/** The lesson duration in minutes from the latest text that names one, or null. */
export function targetMinutesFrom(texts: string[]): number | null {
  for (const t of [...texts].reverse()) {
    const m = MINUTES.exec(t)
    const h = HOURS.exec(t)
    if (m && (!h || m.index < h.index)) return Number(m[1])
    if (h) return Math.round(Number(h[1].replace(',', '.')) * 60)
  }
  return null
}

export function toPlan(g: GeneratedPlan): Plan {
  return { ...createPlan(), ...g, blocks: g.blocks.map((b) => ({ ...createBlock(), ...b })) }
}
