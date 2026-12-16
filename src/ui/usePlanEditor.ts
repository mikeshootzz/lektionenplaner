import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { toPlan, type GeneratedPlan } from '../ai/generated'
import { createPlan, newId, type Plan } from '../model/plan'
import { parsePlanFile, PlanFileError } from '../model/planFile'
import { planReducer, type PlanAction } from '../model/planReducer'
import { useSync, type SyncHandle } from '../sync/useSync'
import type { RemoteChange } from '../sync/engine'
import { deletePlan, getLastOpenId, getPlan, listPlans, savePlan, setLastOpenId } from '../storage/planStore'

const AUTOSAVE_DELAY_MS = 500

export function planLabel(plan: Plan): string {
  return plan.thema.trim() || 'Ohne Thema'
}

export function usePlanEditor() {
  const [plans, setPlans] = useState<Plan[]>([])
  const [current, setCurrent] = useState<Plan | null>(null)
  const [error, setError] = useState<string | null>(null)
  const started = useRef(false)
  const clean = useRef<Plan | null>(null)
  const pending = useRef<Plan | null>(null)
  const timer = useRef<number | undefined>(undefined)

  const syncRef = useRef<SyncHandle | null>(null)
  const onChangeRef = useRef<(change: RemoteChange) => void>(() => {})
  const sync = useSync(
    {
      getPending: () => pending.current,
      onChange: (change) => onChangeRef.current(change),
    },
    current !== null,
  )
  useEffect(() => {
    syncRef.current = sync
  })

  const flush = useCallback(async () => {
    window.clearTimeout(timer.current)
    const plan = pending.current
    pending.current = null
    if (plan) {
      await savePlan(plan)
      syncRef.current?.pushLocalEdit(plan)
    }
  }, [])

  const show = useCallback((plan: Plan) => {
    clean.current = plan
    setCurrent(plan)
    setLastOpenId(plan.id)
  }, [])

  useEffect(() => {
    if (started.current) return
    started.current = true
    void (async () => {
      let list = await listPlans()
      if (list.length === 0) {
        const plan = createPlan()
        await savePlan(plan)
        list = [plan]
      }
      const lastId = getLastOpenId()
      setPlans(list)
      show(list.find((p) => p.id === lastId) ?? list[0])
    })()
  }, [show])

  useEffect(() => {
    if (!current || current === clean.current) return
    setPlans((ps) => ps.map((p) => (p.id === current.id ? current : p)))
    pending.current = current
    window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => void flush(), AUTOSAVE_DELAY_MS)
  }, [current, flush])

  useEffect(() => {
    const onHide = () => void flush()
    window.addEventListener('pagehide', onHide)
    document.addEventListener('visibilitychange', onHide)
    return () => {
      window.removeEventListener('pagehide', onHide)
      document.removeEventListener('visibilitychange', onHide)
    }
  }, [flush])

  const dispatch = useCallback((action: PlanAction) => {
    setCurrent((plan) => (plan ? planReducer(plan, action) : plan))
  }, [])

  const addAndShow = useCallback(
    async (plan: Plan) => {
      await flush()
      await savePlan(plan)
      syncRef.current?.pushLocalEdit(plan)
      setPlans((ps) => [plan, ...ps])
      show(plan)
    },
    [flush, show],
  )

  const open = useCallback(
    async (id: string) => {
      await flush()
      const plan = await getPlan(id)
      if (plan) show(plan)
    },
    [flush, show],
  )

  const create = useCallback(() => addAndShow(createPlan()), [addAndShow])

  const createFrom = useCallback((generated: GeneratedPlan) => addAndShow(toPlan(generated)), [addAndShow])

  const duplicate = useCallback(async () => {
    if (!current) return
    const copy: Plan = {
      ...structuredClone(current),
      id: newId(),
      thema: `${current.thema} (Kopie)`.trim(),
      updatedAt: new Date().toISOString(),
    }
    await addAndShow(copy)
  }, [current, addAndShow])

  const remove = useCallback(
    async (id: string) => {
      const plan = plans.find((p) => p.id === id)
      if (!plan || !window.confirm(`Plan „${planLabel(plan)}“ löschen?`)) return
      if (pending.current?.id === id) {
        window.clearTimeout(timer.current)
        pending.current = null
      }
      await deletePlan(id)
      syncRef.current?.recordDelete(id)
      const rest = plans.filter((p) => p.id !== id)
      setPlans(rest)
      if (current?.id !== id) return
      if (rest.length > 0) show(rest[0])
      else await addAndShow(createPlan())
    },
    [plans, current, show, addAndShow],
  )

  const importFile = useCallback(
    async (file: File) => {
      try {
        const plan = parsePlanFile(await file.text())
        await addAndShow(plan)
      } catch (e) {
        setError(e instanceof PlanFileError ? e.message : 'Die Datei konnte nicht gelesen werden.')
      }
    },
    [addAndShow],
  )

  useEffect(() => {
    onChangeRef.current = ({ upserted, deletedIds, reset }) => {
      void (async () => {
        const list = await listPlans()
        setPlans(list)
        const currentId = clean.current?.id
        if (!currentId) return
        if (reset || deletedIds.includes(currentId)) {
          pending.current = null
          window.clearTimeout(timer.current)
          if (list.length > 0) show(list[0])
          else await addAndShow(createPlan())
          return
        }
        const updated = upserted.find((p) => p.id === currentId)
        if (updated && !pending.current) show(list.find((p) => p.id === currentId) ?? updated)
      })()
    }
  }, [show, addAndShow])

  const logout = useCallback(async () => {
    await flush()
    await sync.logout()
  }, [flush, sync])
  const syncHandle = useMemo(() => ({ ...sync, logout }), [sync, logout])

  return {
    plans,
    current,
    dispatch,
    open,
    create,
    createFrom,
    duplicate,
    remove,
    importFile,
    error,
    setError,
    sync: syncHandle,
  }
}
