import { useEffect, useMemo, useRef, useState } from 'react'
import type { Plan } from '../model/plan'
import { loginUrl } from './api'
import { createSyncEngine, type SyncEngine, type SyncEngineDeps, type SyncState } from './engine'

export interface SyncHandle extends SyncState {
  login(): void
  logout(): Promise<void>
  pushLocalEdit(plan: Plan): void
  recordDelete(id: string): void
}

const SWITCH_PROMPT = 'Auf diesem Gerät sind Pläne eines anderen Kontos. In dein Konto übernehmen? (Abbrechen entfernt sie von diesem Gerät.)'

export function useSync(deps: Omit<SyncEngineDeps, 'onState' | 'confirmAccountSwitch'>, ready: boolean): SyncHandle {
  const [state, setState] = useState<SyncState>({ status: 'off', userName: null, error: null })
  const depsRef = useRef(deps)
  const engine = useRef<SyncEngine | null>(null)
  const started = useRef(false)

  useEffect(() => {
    depsRef.current = deps
  })

  useEffect(() => {
    if (!engine.current) {
      engine.current = createSyncEngine({
        getPending: () => depsRef.current.getPending(),
        onChange: (change) => depsRef.current.onChange(change),
        onState: setState,
        confirmAccountSwitch: () => window.confirm(SWITCH_PROMPT),
      })
    }
    const e = engine.current
    const onOnline = () => void e.sync()
    const onVisible = () => {
      if (document.visibilityState === 'visible') void e.sync()
    }
    window.addEventListener('online', onOnline)
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      window.removeEventListener('online', onOnline)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [])

  useEffect(() => {
    if (!ready || started.current) return
    started.current = true
    void engine.current?.start()
  }, [ready])

  const actions = useMemo(
    () => ({
      login: () => window.location.assign(loginUrl(window.location.href)),
      logout: async () => {
        await engine.current?.logout()
      },
      pushLocalEdit: (plan: Plan) => void engine.current?.pushLocalEdit(plan),
      recordDelete: (id: string) => void engine.current?.recordDelete(id),
    }),
    [],
  )

  return useMemo(() => ({ ...state, ...actions }), [state, actions])
}
