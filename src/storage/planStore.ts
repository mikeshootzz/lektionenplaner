import { clear, createStore, del, get, set, values } from 'idb-keyval'
import type { Plan } from '../model/plan'

const store = createStore('lektionenplaner', 'plans')
const LAST_OPEN_KEY = 'lektionenplaner.lastOpen'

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
