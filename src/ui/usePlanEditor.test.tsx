import { act, renderHook, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, test, vi } from 'vitest'
import { createPlan } from '../model/plan'
import { serializePlan } from '../model/planFile'
import { clearPlans, deletePlan, getPlan, listPlans, savePlan, setLastOpenId } from '../storage/planStore'
import type { SyncEngineDeps } from '../sync/engine'
import { usePlanEditor } from './usePlanEditor'

const fake = vi.hoisted(() => ({
  deps: null as SyncEngineDeps | null,
  engine: {
    start: vi.fn(async () => {}),
    sync: vi.fn(async () => {}),
    pushLocalEdit: vi.fn(async () => {}),
    recordDelete: vi.fn(async () => {}),
    logout: vi.fn(async () => {}),
  },
}))
vi.mock('../sync/engine', () => ({
  createSyncEngine: (deps: SyncEngineDeps) => {
    fake.deps = deps
    return fake.engine
  },
}))

beforeEach(async () => {
  vi.clearAllMocks()
  await clearPlans()
  localStorage.clear()
})

async function mounted() {
  const hook = renderHook(() => usePlanEditor())
  await waitFor(() => expect(hook.result.current.current).not.toBeNull())
  return hook
}

describe('usePlanEditor', () => {
  test('first mount creates and stores a plan', async () => {
    const { result } = await mounted()
    await waitFor(async () => expect(await listPlans()).toHaveLength(1))
    expect(result.current.plans).toHaveLength(1)
    expect(result.current.plans[0].id).toBe(result.current.current!.id)
  })

  test('opens the last opened plan', async () => {
    const a = { ...createPlan(), thema: 'A', updatedAt: '2026-01-01T00:00:00.000Z' }
    const b = { ...createPlan(), thema: 'B', updatedAt: '2026-06-01T00:00:00.000Z' }
    await savePlan(a)
    await savePlan(b)
    setLastOpenId(a.id)
    const { result } = await mounted()
    expect(result.current.current!.thema).toBe('A')
  })

  test('autosaves changes', async () => {
    const { result } = await mounted()
    act(() => result.current.dispatch({ type: 'setField', field: 'thema', value: 'Kartenlesen' }))
    const id = result.current.current!.id
    await waitFor(async () => expect((await getPlan(id))?.thema).toBe('Kartenlesen'), { timeout: 2000 })
    expect(result.current.plans.find((p) => p.id === id)?.thema).toBe('Kartenlesen')
  })

  test('importing an invalid file sets an error and keeps plans', async () => {
    const { result } = await mounted()
    const before = result.current.plans.map((p) => p.id)
    await act(() => result.current.importFile(new File(['{kaputt'], 'x.json')))
    expect(result.current.error).toBe('Die Datei ist kein gültiger Lektionsplan.')
    expect(result.current.plans.map((p) => p.id)).toEqual(before)
    expect((await listPlans()).map((p) => p.id)).toEqual(before)
  })

  test('importing a valid file adds and opens it', async () => {
    const { result } = await mounted()
    const file = new File([serializePlan({ ...createPlan(), thema: 'Import' })], 'p.json')
    await act(() => result.current.importFile(file))
    expect(result.current.current!.thema).toBe('Import')
    expect(result.current.plans).toHaveLength(2)
  })

  test('duplicate creates a copy and opens it', async () => {
    const { result } = await mounted()
    act(() => result.current.dispatch({ type: 'setField', field: 'thema', value: 'Original' }))
    await act(() => result.current.duplicate())
    expect(result.current.current!.thema).toBe('Original (Kopie)')
    expect(result.current.plans).toHaveLength(2)
  })

  test('remove deletes after confirmation and opens another plan', async () => {
    const { result } = await mounted()
    await act(() => result.current.create())
    const doomed = result.current.current!.id
    vi.spyOn(window, 'confirm').mockReturnValue(true)
    await act(() => result.current.remove(doomed))
    expect(await getPlan(doomed)).toBeUndefined()
    expect(result.current.plans.map((p) => p.id)).not.toContain(doomed)
    expect(result.current.current!.id).not.toBe(doomed)
  })

  test('remove does nothing when not confirmed', async () => {
    const { result } = await mounted()
    const id = result.current.current!.id
    vi.spyOn(window, 'confirm').mockReturnValue(false)
    await act(() => result.current.remove(id))
    expect(result.current.plans.map((p) => p.id)).toContain(id)
  })

  test('createFrom adds and opens a new plan, leaving the current one untouched', async () => {
    const { result } = await mounted()
    const before = result.current.current!
    await waitFor(async () => expect(await getPlan(before.id)).toEqual(before))
    await act(() =>
      result.current.createFrom({
        thema: 'KI',
        zielsetzung: '',
        teilnehmer: '',
        material: '',
        blocks: [{ minutes: 10, title: 'Einstieg', ablauf: 'A', hinweise: '' }],
      }),
    )
    expect(result.current.current!.thema).toBe('KI')
    expect(result.current.current!.id).not.toBe(before.id)
    expect(result.current.plans).toHaveLength(2)
    expect(await getPlan(result.current.current!.id)).toMatchObject({ thema: 'KI' })
    expect(await getPlan(before.id)).toEqual(before)
  })

  describe('sync', () => {
    test('pushes after autosave', async () => {
      const { result } = await mounted()
      act(() => result.current.dispatch({ type: 'setField', field: 'thema', value: 'Push' }))
      await waitFor(() => expect(fake.engine.pushLocalEdit).toHaveBeenCalledWith(expect.objectContaining({ thema: 'Push' })), {
        timeout: 2000,
      })
    })

    test('records delete', async () => {
      const { result } = await mounted()
      await act(() => result.current.create())
      const id = result.current.current!.id
      vi.spyOn(window, 'confirm').mockReturnValue(true)
      await act(() => result.current.remove(id))
      expect(fake.engine.recordDelete).toHaveBeenCalledWith(id)
    })

    test('remote update replaces the open plan when there is no pending edit', async () => {
      const { result } = await mounted()
      const open = result.current.current!
      const newer = { ...open, thema: 'Remote', updatedAt: '2099-01-01T00:00:00.000Z' }
      await savePlan(newer)
      await act(async () => fake.deps!.onChange({ upserted: [newer], deletedIds: [], reset: false }))
      await waitFor(() => expect(result.current.current!.thema).toBe('Remote'))
    })

    test('remote update does not replace a pending edit', async () => {
      const { result } = await mounted()
      const open = result.current.current!
      act(() => result.current.dispatch({ type: 'setField', field: 'thema', value: 'Lokal' }))
      const newer = { ...open, thema: 'Remote', updatedAt: '2099-01-01T00:00:00.000Z' }
      await savePlan(newer)
      await act(async () => {
        fake.deps!.onChange({ upserted: [newer], deletedIds: [], reset: false })
        await new Promise((r) => setTimeout(r, 50))
      })
      expect(result.current.current!.thema).toBe('Lokal')
    })

    test('remote deletion of the open plan shows another plan', async () => {
      const other = { ...createPlan(), thema: 'Other', updatedAt: '2000-01-01T00:00:00.000Z' }
      await savePlan(other)
      const { result } = await mounted()
      const openId = result.current.current!.id
      await deletePlan(openId)
      await act(async () => fake.deps!.onChange({ upserted: [], deletedIds: [openId], reset: false }))
      await waitFor(() => expect(result.current.current!.id).not.toBe(openId))
    })

    test('reset with no plans left creates an empty plan', async () => {
      const { result } = await mounted()
      const openId = result.current.current!.id
      await clearPlans()
      await act(async () => fake.deps!.onChange({ upserted: [], deletedIds: [], reset: true }))
      await waitFor(() => expect(result.current.current!.id).not.toBe(openId))
      expect(await listPlans()).toHaveLength(1)
    })

    test('onChange while loading just reloads the list', async () => {
      const { result } = renderHook(() => usePlanEditor())
      await act(async () => fake.deps!.onChange({ upserted: [], deletedIds: [], reset: true }))
      await waitFor(() => expect(result.current.current).not.toBeNull())
    })

    test('start is called only after the initial load', async () => {
      const { result } = renderHook(() => usePlanEditor())
      expect(fake.engine.start).not.toHaveBeenCalled()
      await waitFor(() => expect(result.current.current).not.toBeNull())
      await waitFor(() => expect(fake.engine.start).toHaveBeenCalledTimes(1))
    })

    test('remote deletion of A does not switch away from B opened during reload', async () => {
      const a = { ...createPlan(), thema: 'A', updatedAt: '2026-01-01T00:00:00.000Z' }
      const b = { ...createPlan(), thema: 'B', updatedAt: '2025-01-01T00:00:00.000Z' }
      await savePlan(a)
      await savePlan(b)
      setLastOpenId(a.id)
      const { result } = await mounted()
      expect(result.current.current!.id).toBe(a.id)
      await act(async () => {
        fake.deps!.onChange({ upserted: [], deletedIds: [a.id], reset: false })
        await result.current.open(b.id)
      })
      await new Promise((r) => setTimeout(r, 50))
      expect(result.current.current!.id).toBe(b.id)
    })

    test('logout flushes pending edit before engine logout', async () => {
      const { result } = await mounted()
      act(() => result.current.dispatch({ type: 'setField', field: 'thema', value: 'Bye' }))
      await act(() => result.current.sync.logout())
      expect(fake.engine.pushLocalEdit.mock.invocationCallOrder[0]).toBeLessThan(fake.engine.logout.mock.invocationCallOrder[0])
    })
  })
})
