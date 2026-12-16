export interface Block {
  id: string
  minutes: number | null
  title: string
  ablauf: string
  hinweise: string
  drawing: string | null
}

export interface Plan {
  schemaVersion: 1
  id: string
  updatedAt: string
  thema: string
  ortDatumZeit: string
  dauer: string | null
  zielsetzung: string
  teilnehmer: string
  material: string
  blocks: Block[]
}

export function newId(): string {
  return crypto.randomUUID()
}

export function createBlock(): Block {
  return { id: newId(), minutes: null, title: '', ablauf: '', hinweise: '', drawing: null }
}

export function createPlan(): Plan {
  return {
    schemaVersion: 1,
    id: newId(),
    updatedAt: new Date().toISOString(),
    thema: '',
    ortDatumZeit: '',
    dauer: null,
    zielsetzung: '',
    teilnehmer: '',
    material: '',
    blocks: [createBlock()],
  }
}

export function isStarterPlan(plan: Plan): boolean {
  if (plan.thema !== '' || plan.ortDatumZeit !== '' || plan.dauer !== null) return false
  if (plan.zielsetzung !== '' || plan.teilnehmer !== '' || plan.material !== '') return false
  if (plan.blocks.length !== 1) return false
  const b = plan.blocks[0]
  return b.minutes === null && b.title === '' && b.ablauf === '' && b.hinweise === '' && b.drawing === null
}

export function formatMinutes(minutes: number | null): string {
  return minutes === null ? '' : `${minutes}'`
}

export function autoDauer(plan: Plan): string {
  const values = plan.blocks.map((b) => b.minutes).filter((m): m is number => m !== null)
  if (values.length === 0) return ''
  return formatMinutes(values.reduce((a, b) => a + b, 0))
}

export function effectiveDauer(plan: Plan): string {
  return plan.dauer ?? autoDauer(plan)
}

export interface AblaufLine {
  bullet: boolean
  text: string
}

export function parseAblauf(text: string): AblaufLine[] {
  return text.split('\n').map((line) => {
    const trimmed = line.trim()
    if (trimmed.startsWith('-')) return { bullet: true, text: trimmed.slice(1).trim() }
    return { bullet: false, text: trimmed }
  })
}
