import { clear, createStore, del, get, set, values } from 'idb-keyval'
import type { Plan } from '../model/plan'

const store = createStore('lektionenplaner', 'plans')
const deletedStore = createStore('lektionenplaner-deleted', 'deleted')
const LAST_OPEN_KEY = 'lektionenplaner.lastOpen'
const SYNC_SUB_KEY = 'lektionenplaner.syncSub'

export interface Tombstone {
  id: string
  deletedAt: string
}

export async function listPlans(): Promise<Plan[]> {
  const plans = await values<Plan>(store)
  return plans.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
}

export function getPlan(id: string): Promise<Plan | undefined> {
  return get<Plan>(id, store)
}

export function savePlan(plan: Plan): Promise<void> {
  return set(plan.id, plan, store)
}

export function deletePlan(id: string): Promise<void> {
  return del(id, store)
}

export function clearPlans(): Promise<void> {
  return clear(store)
}

export function getLastOpenId(): string | null {
  return localStorage.getItem(LAST_OPEN_KEY)
}

export function setLastOpenId(id: string): void {
  localStorage.setItem(LAST_OPEN_KEY, id)
}

export function listTombstones(): Promise<Tombstone[]> {
  return values<Tombstone>(deletedStore)
}

export function saveTombstone(t: Tombstone): Promise<void> {
  return set(t.id, t, deletedStore)
}

export function deleteTombstone(id: string): Promise<void> {
  return del(id, deletedStore)
}

export function clearTombstones(): Promise<void> {
  return clear(deletedStore)
}

export function getSyncSub(): string | null {
  return localStorage.getItem(SYNC_SUB_KEY)
}

export function setSyncSub(sub: string): void {
  localStorage.setItem(SYNC_SUB_KEY, sub)
}
