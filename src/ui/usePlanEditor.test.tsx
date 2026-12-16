import { act, renderHook, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, test, vi } from 'vitest'
import { createPlan } from '../model/plan'
import { serializePlan } from '../model/planFile'
import { clearPlans, getPlan, listPlans, savePlan, setLastOpenId } from '../storage/planStore'
import { usePlanEditor } from './usePlanEditor'

beforeEach(async () => {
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
})
