import { describe, expect, test } from 'vitest'
import { createPlan } from './plan'
import { parsePlanFile, PlanFileError, serializePlan } from './planFile'

describe('plan file', () => {
  test('round-trips except id', () => {
    const plan = createPlan()
    plan.thema = 'Kartenlesen'
    plan.blocks[0] = { ...plan.blocks[0], minutes: 5, title: 'Einführung', drawing: 'data:image/png;base64,AAAA' }
    const parsed = parsePlanFile(serializePlan(plan))
    expect(parsed.id).not.toBe(plan.id)
    expect({ ...parsed, id: plan.id }).toEqual(plan)
  })

  test('fills missing optional strings', () => {
    const parsed = parsePlanFile(JSON.stringify({ schemaVersion: 1, blocks: [{ minutes: 5 }] }))
    expect(parsed.thema).toBe('')
    expect(parsed.blocks[0]).toMatchObject({ minutes: 5, title: '', ablauf: '', hinweise: '', drawing: null })
    expect(parsed.blocks[0].id).toBeTruthy()
  })

  test.each([
    ['not json', 'nope'],
    ['foreign json', '{"foo":1}'],
    ['future version', '{"schemaVersion":2,"blocks":[]}'],
    ['bad minutes', '{"schemaVersion":1,"blocks":[{"minutes":"5"}]}'],
    ['bad drawing', '{"schemaVersion":1,"blocks":[{"drawing":"http://evil"}]}'],
  ])('rejects %s', (_name, text) => {
    expect(() => parsePlanFile(text)).toThrow(PlanFileError)
    expect(() => parsePlanFile(text)).toThrow('Die Datei ist kein gültiger Lektionsplan.')
  })
})

test.each(['', 'gestern', '05.12.2026'])('replaces invalid updatedAt %j with a valid date', (updatedAt) => {
  const parsed = parsePlanFile(JSON.stringify({ schemaVersion: 1, updatedAt, blocks: [] }))
  expect(Number.isNaN(Date.parse(parsed.updatedAt))).toBe(false)
})

describe('keepId', () => {
  test('keeps id and updatedAt', () => {
    const plan = createPlan()
    plan.updatedAt = '2024-05-06T07:08:09.000Z'
    const parsed = parsePlanFile(serializePlan(plan), { keepId: true })
    expect(parsed.id).toBe(plan.id)
    expect(parsed.updatedAt).toBe(plan.updatedAt)
  })

  test('throws on missing id or bad updatedAt', () => {
    const noId: Record<string, unknown> = { ...createPlan() }
    delete noId.id
    expect(() => parsePlanFile(JSON.stringify(noId), { keepId: true })).toThrow(PlanFileError)
    const badDate = { ...createPlan(), updatedAt: 'nope' }
    expect(() => parsePlanFile(JSON.stringify(badDate), { keepId: true })).toThrow(PlanFileError)
  })
})
