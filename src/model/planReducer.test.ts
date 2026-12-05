import { describe, expect, test } from 'vitest'
import { createBlock, createPlan, type Plan } from './plan'
import { planReducer } from './planReducer'

function planWithBlocks(ids: string[]): Plan {
  const plan = createPlan()
  plan.updatedAt = '2000-01-01T00:00:00.000Z'
  plan.blocks = ids.map((id) => ({ ...createBlock(), id }))
  return plan
}

describe('planReducer', () => {
  test('addBlock appends an empty block', () => {
    const next = planReducer(planWithBlocks(['a']), { type: 'addBlock' })
    expect(next.blocks).toHaveLength(2)
    expect(next.blocks[0].id).toBe('a')
    expect(next.blocks[1].id).not.toBe('a')
  })

  test('removeBlock removes by id', () => {
    const next = planReducer(planWithBlocks(['a', 'b']), { type: 'removeBlock', id: 'a' })
    expect(next.blocks.map((b) => b.id)).toEqual(['b'])
  })

  test('moveBlock moves active to the position of over', () => {
    const next = planReducer(planWithBlocks(['a', 'b', 'c']), { type: 'moveBlock', activeId: 'c', overId: 'a' })
    expect(next.blocks.map((b) => b.id)).toEqual(['c', 'a', 'b'])
  })

  test('updateBlock patches only the target', () => {
    const next = planReducer(planWithBlocks(['a', 'b']), { type: 'updateBlock', id: 'b', patch: { title: 'Vormachen', minutes: 5 } })
    expect(next.blocks[0].title).toBe('')
    expect(next.blocks[1]).toMatchObject({ id: 'b', title: 'Vormachen', minutes: 5 })
  })

  test('setField dauer null resets to auto', () => {
    const plan = { ...planWithBlocks(['a']), dauer: "30'" }
    expect(planReducer(plan, { type: 'setField', field: 'dauer', value: null }).dauer).toBeNull()
  })

  test('setField sets text fields', () => {
    expect(planReducer(planWithBlocks([]), { type: 'setField', field: 'thema', value: 'A7' }).thema).toBe('A7')
  })

  test('refreshes updatedAt and does not mutate input', () => {
    const plan = planWithBlocks(['a'])
    const next = planReducer(plan, { type: 'addBlock' })
    expect(next.updatedAt).not.toBe('2000-01-01T00:00:00.000Z')
    expect(plan.blocks).toHaveLength(1)
  })
})
