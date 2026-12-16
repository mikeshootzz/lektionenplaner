import { isStarterPlan, type Plan } from '../model/plan'
import type { Tombstone } from '../storage/planStore'

export interface RemoteMeta {
  id: string
  updatedAt: string
  deleted: boolean
}

export type SyncAction =
  | { kind: 'push'; id: string }
  | { kind: 'pull'; id: string }
  | { kind: 'deleteLocal'; id: string }
  | { kind: 'pushDelete'; id: string; at: string }
  | { kind: 'dropTombstone'; id: string }

// Newest updatedAt wins per id; deletions are tombstones. Times compared as instants.
export function planSync(local: Plan[], tombstones: Tombstone[], remote: RemoteMeta[]): SyncAction[] {
  const plans = new Map(local.map((p) => [p.id, p]))
  const tombs = new Map(tombstones.map((t) => [t.id, t]))
  const remotes = new Map(remote.map((r) => [r.id, r]))
  const ids = new Set([...plans.keys(), ...tombs.keys(), ...remotes.keys()])
  const actions: SyncAction[] = []

  for (const id of ids) {
    const p = plans.get(id)
    const t = tombs.get(id)
    const r = remotes.get(id)
    const rLive = r && !r.deleted ? r : undefined

    if (p) {
      if (!r) {
        if (!isStarterPlan(p)) actions.push({ kind: 'push', id })
      } else if (r.deleted) {
        const lt = Date.parse(p.updatedAt)
        const rt = Date.parse(r.updatedAt)
        if (rt >= lt) actions.push({ kind: 'deleteLocal', id })
        else if (lt > rt && !isStarterPlan(p)) actions.push({ kind: 'push', id })
      } else if (isStarterPlan(p)) {
        actions.push({ kind: 'pull', id })
      } else {
        const diff = Date.parse(p.updatedAt) - Date.parse(r.updatedAt)
        if (diff > 0) actions.push({ kind: 'push', id })
        else if (diff < 0) actions.push({ kind: 'pull', id })
      }
    } else if (t) {
      if (!r) actions.push({ kind: 'pushDelete', id, at: t.deletedAt })
      else if (r.deleted) actions.push({ kind: 'dropTombstone', id })
      else if (Date.parse(t.deletedAt) > Date.parse(r.updatedAt)) actions.push({ kind: 'pushDelete', id, at: t.deletedAt })
      else actions.push({ kind: 'pull', id }, { kind: 'dropTombstone', id })
    } else if (rLive) {
      actions.push({ kind: 'pull', id })
    }
  }
  return actions
}
