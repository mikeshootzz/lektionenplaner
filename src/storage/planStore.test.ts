import { beforeEach, describe, expect, test } from 'vitest'
import { createPlan } from '../model/plan'
import {
  clearPlans,
  clearTombstones,
  deletePlan,
  deleteTombstone,
  getLastOpenId,
  getPlan,
  getSyncSub,
  listPlans,
  listTombstones,
  savePlan,
  saveTombstone,
  setLastOpenId,
  setSyncSub,
} from './planStore'

beforeEach(async () => {
  await clearPlans()
  await clearTombstones()
  localStorage.clear()
})

describe('planStore', () => {
  test('lists newest first', async () => {
    const older = { ...createPlan(), thema: 'alt', updatedAt: '2026-01-01T00:00:00.000Z' }
    const newer = { ...createPlan(), thema: 'neu', updatedAt: '2026-06-01T00:00:00.000Z' }
    await savePlan(older)
    await savePlan(newer)
    expect((await listPlans()).map((p) => p.thema)).toEqual(['neu', 'alt'])
  })

  test('round-trips a plan with a large drawing', async () => {
    const plan = createPlan()
    plan.blocks[0].drawing = 'data:image/png;base64,' + 'A'.repeat(50_000)
    await savePlan(plan)
    expect(await getPlan(plan.id)).toEqual(plan)
  })

  test('deletes', async () => {
    const plan = createPlan()
    await savePlan(plan)
    await deletePlan(plan.id)
    expect(await getPlan(plan.id)).toBeUndefined()
    expect(await listPlans()).toEqual([])
  })

  test('remembers last open id', () => {
    expect(getLastOpenId()).toBeNull()
    setLastOpenId('abc')
    expect(getLastOpenId()).toBe('abc')
  })

  test('tombstones round-trip', async () => {
    await saveTombstone({ id: 'a', deletedAt: '2026-01-01T00:00:00.000Z' })
    await saveTombstone({ id: 'b', deletedAt: '2026-01-02T00:00:00.000Z' })
    expect((await listTombstones()).map((t) => t.id).sort()).toEqual(['a', 'b'])
    await deleteTombstone('a')
    expect((await listTombstones()).map((t) => t.id)).toEqual(['b'])
    await clearTombstones()
    expect(await listTombstones()).toEqual([])
  })

  test('remembers sync sub', () => {
    expect(getSyncSub()).toBeNull()
    setSyncSub('sub-1')
    expect(getSyncSub()).toBe('sub-1')
  })
})
