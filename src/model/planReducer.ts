import { createBlock, type Block, type Plan } from './plan'

export type HeaderFieldName = 'thema' | 'ortDatumZeit' | 'dauer' | 'zielsetzung' | 'teilnehmer' | 'material'

export type PlanAction =
  | { type: 'setField'; field: HeaderFieldName; value: string | null }
  | { type: 'addBlock' }
  | { type: 'updateBlock'; id: string; patch: Partial<Omit<Block, 'id'>> }
  | { type: 'removeBlock'; id: string }
  | { type: 'moveBlock'; activeId: string; overId: string }

function moveItem<T>(items: T[], from: number, to: number): T[] {
  const copy = items.slice()
  const [item] = copy.splice(from, 1)
  copy.splice(to, 0, item)
  return copy
}

function apply(plan: Plan, action: PlanAction): Plan {
  switch (action.type) {
    case 'setField':
      if (action.field === 'dauer') return { ...plan, dauer: action.value }
      return { ...plan, [action.field]: action.value ?? '' }
    case 'addBlock':
      return { ...plan, blocks: [...plan.blocks, createBlock()] }
    case 'updateBlock':
      return { ...plan, blocks: plan.blocks.map((b) => (b.id === action.id ? { ...b, ...action.patch } : b)) }
    case 'removeBlock':
      return { ...plan, blocks: plan.blocks.filter((b) => b.id !== action.id) }
    case 'moveBlock': {
      const from = plan.blocks.findIndex((b) => b.id === action.activeId)
      const to = plan.blocks.findIndex((b) => b.id === action.overId)
      if (from < 0 || to < 0 || from === to) return plan
      return { ...plan, blocks: moveItem(plan.blocks, from, to) }
    }
  }
}

export function planReducer(plan: Plan, action: PlanAction): Plan {
  return { ...apply(plan, action), updatedAt: new Date().toISOString() }
}
