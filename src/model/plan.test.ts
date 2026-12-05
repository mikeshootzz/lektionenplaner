import { describe, expect, test } from 'vitest'
import { autoDauer, createBlock, createPlan, effectiveDauer, parseAblauf } from './plan'

function planWithMinutes(minutes: (number | null)[]) {
  const plan = createPlan()
  plan.blocks = minutes.map((m) => ({ ...createBlock(), minutes: m }))
  return plan
}

describe('createPlan', () => {
  test('starts with one empty block and auto dauer', () => {
    const plan = createPlan()
    expect(plan.schemaVersion).toBe(1)
    expect(plan.blocks).toHaveLength(1)
    expect(plan.dauer).toBeNull()
    expect(plan.blocks[0]).toMatchObject({ minutes: null, title: '', ablauf: '', hinweise: '', drawing: null })
  })
})

describe('autoDauer', () => {
  test('sums non-null minutes', () => {
    expect(autoDauer(planWithMinutes([5, 5, null, 10]))).toBe("20'")
  })
  test('is empty without minutes', () => {
    expect(autoDauer(planWithMinutes([null]))).toBe('')
  })
})

describe('effectiveDauer', () => {
  test('prefers manual value', () => {
    const plan = { ...planWithMinutes([5]), dauer: "45'" }
    expect(effectiveDauer(plan)).toBe("45'")
  })
  test('falls back to auto', () => {
    expect(effectiveDauer(planWithMinutes([5, 10]))).toBe("15'")
  })
})

describe('parseAblauf', () => {
  test('detects bullets and keeps empty lines', () => {
    expect(parseAblauf('Thema nennen\n- Ziel\n  -Motivation\n')).toEqual([
      { bullet: false, text: 'Thema nennen' },
      { bullet: true, text: 'Ziel' },
      { bullet: true, text: 'Motivation' },
      { bullet: false, text: '' },
    ])
  })
})
