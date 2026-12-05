import { newId, type Block, type Plan } from './plan'

export class PlanFileError extends Error {
  constructor() {
    super('Die Datei ist kein gültiger Lektionsplan.')
    this.name = 'PlanFileError'
  }
}

export function serializePlan(plan: Plan): string {
  return JSON.stringify(plan, null, 2)
}

function str(value: unknown): string {
  if (value === undefined || value === null) return ''
  if (typeof value !== 'string') throw new PlanFileError()
  return value
}

function parseBlock(raw: unknown): Block {
  if (typeof raw !== 'object' || raw === null) throw new PlanFileError()
  const b = raw as Record<string, unknown>
  const minutes = b.minutes ?? null
  if (minutes !== null && (typeof minutes !== 'number' || !Number.isFinite(minutes))) throw new PlanFileError()
  const drawing = b.drawing ?? null
  if (drawing !== null && (typeof drawing !== 'string' || !drawing.startsWith('data:image/png'))) throw new PlanFileError()
  return {
    id: typeof b.id === 'string' && b.id ? b.id : newId(),
    minutes,
    title: str(b.title),
    ablauf: str(b.ablauf),
    hinweise: str(b.hinweise),
    drawing,
  }
}

export function parsePlanFile(text: string): Plan {
  let data: unknown
  try {
    data = JSON.parse(text)
  } catch {
    throw new PlanFileError()
  }
  if (typeof data !== 'object' || data === null) throw new PlanFileError()
  const p = data as Record<string, unknown>
  if (p.schemaVersion !== 1 || !Array.isArray(p.blocks)) throw new PlanFileError()
  const dauer = p.dauer ?? null
  if (dauer !== null && typeof dauer !== 'string') throw new PlanFileError()
  return {
    schemaVersion: 1,
    id: newId(),
    updatedAt:
      typeof p.updatedAt === 'string' && !Number.isNaN(Date.parse(p.updatedAt)) ? p.updatedAt : new Date().toISOString(),
    thema: str(p.thema),
    ortDatumZeit: str(p.ortDatumZeit),
    dauer,
    zielsetzung: str(p.zielsetzung),
    teilnehmer: str(p.teilnehmer),
    material: str(p.material),
    blocks: p.blocks.map(parseBlock),
  }
}
