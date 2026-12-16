import { isStarterPlan, type Plan } from '../model/plan'
import {
  clearPlans,
  clearTombstones,
  deletePlan,
  deleteTombstone,
  getPlan,
  getSyncSub,
  listPlans,
  listTombstones,
  savePlan,
  saveTombstone,
  setSyncSub,
} from '../storage/planStore'
import {
  LoggedOutError,
  OfflineError,
  SyncHttpError,
  apiUrl,
  deleteRemote,
  getMe,
  getRemote,
  listRemote,
  postLogout,
  putRemote,
} from './api'
import { planSync } from './merge'

export type SyncStatus = 'off' | 'loggedOut' | 'syncing' | 'synced' | 'offline' | 'error'
export interface SyncState {
  status: SyncStatus
  userName: string | null
  error: string | null
}
export interface RemoteChange {
  upserted: Plan[]
  deletedIds: string[]
  reset: boolean
}
export interface SyncEngineDeps {
  getPending: () => Plan | null // the open plan's unsaved edit, if any
  onChange: (change: RemoteChange) => void // after IndexedDB was updated
  onState: (state: SyncState) => void
  confirmAccountSwitch: () => boolean // window.confirm with the German prompt
}
export interface SyncEngine {
  start(): Promise<void> // getMe + account check + full sync
  sync(): Promise<void> // full sync; coalesces (one running + at most one queued)
  pushLocalEdit(plan: Plan): Promise<void> // after a local save; 409 → re-stamp and retry once
  recordDelete(id: string): Promise<void> // saves tombstone, then pushes the delete
  logout(): Promise<void> // final sync (best effort), postLogout, status loggedOut
}

export function createSyncEngine(deps: SyncEngineDeps): SyncEngine {
  let me: { sub: string; name: string } | null = null
  let state: SyncState = { status: 'off', userName: null, error: null }
  let running: Promise<void> | null = null
  let queued: Promise<void> | null = null

  function setState(next: Partial<SyncState>): void {
    const s = { ...state, ...next }
    if (s.status === state.status && s.userName === state.userName && s.error === state.error) return
    state = s
    deps.onState(state)
  }

  function loggedIn(): boolean {
    return me !== null && state.status !== 'loggedOut' && state.status !== 'offline' && state.status !== 'off'
  }

  function fail(e: unknown): void {
    if (e instanceof LoggedOutError) {
      me = null
      setState({ status: 'loggedOut', userName: null, error: null })
    } else if (e instanceof OfflineError) {
      setState({ status: 'offline', error: null })
    } else {
      const message = e instanceof SyncHttpError ? `HTTP ${e.status}` : e instanceof Error ? e.message : String(e)
      setState({ status: 'error', error: message })
    }
  }

  // getMe + account check. A declined switch to another account wipes local data first.
  async function ensureMe(): Promise<{ sub: string; name: string }> {
    const user = await getMe()
    const prev = getSyncSub()
    if (prev && prev !== user.sub && !deps.confirmAccountSwitch()) {
      await clearPlans()
      await clearTombstones()
      deps.onChange({ upserted: [], deletedIds: [], reset: true })
    }
    me = user
    return user
  }

  async function fullSync(): Promise<void> {
    const [remote, local, tombstones] = await Promise.all([listRemote(), listPlans(), listTombstones()])
    const byId = new Map(local.map((p) => [p.id, p]))
    const tombById = new Map(tombstones.map((t) => [t.id, t]))
    const upserted: Plan[] = []
    const deletedIds: string[] = []

    // The user may edit, open or delete a plan while the sync awaits the network:
    // only write when the plan is not open with a pending edit and its local state
    // (plan and tombstone) is still what planSync decided on.
    async function unchanged(id: string): Promise<boolean> {
      if (id === deps.getPending()?.id) return false
      const [plan, tombs] = await Promise.all([getPlan(id), listTombstones()])
      const tomb = tombs.find((t) => t.id === id)
      return plan?.updatedAt === byId.get(id)?.updatedAt && tomb?.deletedAt === tombById.get(id)?.deletedAt
    }

    async function pull(id: string): Promise<void> {
      if (id === deps.getPending()?.id) return
      const plan = await getRemote(id)
      if (!plan || !(await unchanged(id))) return
      await savePlan(plan)
      upserted.push(plan)
    }

    // A rejected plan (e.g. 413) must not block the others: remember it and go on.
    let failed: SyncHttpError | null = null
    try {
      for (const action of planSync(local, tombstones, remote)) {
        try {
          switch (action.kind) {
            case 'push': {
              const plan = byId.get(action.id)
              if (plan && !(await putRemote(plan)).ok) await pull(action.id)
              break
            }
            case 'pull':
              await pull(action.id)
              break
            case 'deleteLocal':
              if (!(await unchanged(action.id))) break
              await deletePlan(action.id)
              deletedIds.push(action.id)
              break
            case 'pushDelete':
              await deleteRemote(action.id, action.at)
              await deleteTombstone(action.id)
              break
            case 'dropTombstone':
              await deleteTombstone(action.id)
              break
          }
        } catch (e) {
          if (!(e instanceof SyncHttpError)) throw e
          failed = e
        }
      }
      if (failed) throw failed
    } finally {
      if (upserted.length > 0 || deletedIds.length > 0) deps.onChange({ upserted, deletedIds, reset: false })
    }
  }

  async function runOnce(): Promise<void> {
    try {
      const user = me && state.status !== 'loggedOut' ? me : await ensureMe()
      setState({ status: 'syncing', userName: user.name, error: null })
      await fullSync()
      setSyncSub(user.sub)
      setState({ status: 'synced' })
    } catch (e) {
      fail(e)
    }
  }

  function startRun(): Promise<void> {
    running = runOnce().finally(() => {
      running = null
    })
    return running
  }

  function sync(): Promise<void> {
    if (!apiUrl()) return Promise.resolve()
    if (queued) return queued
    if (running) {
      queued = running.then(() => {
        queued = null
        return startRun()
      })
      return queued
    }
    return startRun()
  }

  async function start(): Promise<void> {
    if (!apiUrl()) {
      deps.onState(state)
      return
    }
    await sync()
  }

  // A successful single write clears an earlier error.
  function pushed(): void {
    if (state.status === 'error') setState({ status: 'synced', error: null })
  }

  async function pushLocalEdit(plan: Plan): Promise<void> {
    if (!apiUrl() || isStarterPlan(plan)) return
    // After a failed request nothing else may retry (no online/visibility event): a save does, with everything.
    if (state.status === 'offline' || state.status === 'error') return sync()
    if (!loggedIn()) return
    try {
      const result = await putRemote(plan)
      if (result.ok) return pushed()
      // The server already has exactly this version (echo of our own earlier write).
      if (!result.current.deleted && Date.parse(result.current.updatedAt) === Date.parse(plan.updatedAt)) return pushed()
      // A newer save during the round-trip has its own pushLocalEdit call.
      if ((await getPlan(plan.id))?.updatedAt !== plan.updatedAt) return
      const remoteTime = Date.parse(result.current.updatedAt)
      const time = Number.isFinite(remoteTime) ? Math.max(Date.now(), remoteTime + 1) : Date.now()
      const restamped = { ...plan, updatedAt: new Date(time).toISOString() }
      await savePlan(restamped)
      deps.onChange({ upserted: [restamped], deletedIds: [], reset: false })
      if ((await putRemote(restamped)).ok) pushed()
    } catch (e) {
      fail(e)
    }
  }

  async function recordDelete(id: string): Promise<void> {
    if (!apiUrl()) return
    const tombstone = { id, deletedAt: new Date().toISOString() }
    try {
      await saveTombstone(tombstone)
    } catch (e) {
      fail(e)
      return
    }
    if (!loggedIn()) return
    try {
      await deleteRemote(id, tombstone.deletedAt)
      await deleteTombstone(id)
      pushed()
    } catch (e) {
      fail(e)
    }
  }

  async function logout(): Promise<void> {
    if (!apiUrl()) return
    await sync().catch(() => {})
    await postLogout().catch(() => {})
    me = null
    setState({ status: 'loggedOut', userName: null, error: null })
  }

  return { start, sync, pushLocalEdit, recordDelete, logout }
}
