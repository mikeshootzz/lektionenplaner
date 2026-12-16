import type { Plan } from '../model/plan'
import { PlanFileError, parsePlanFile, serializePlan } from '../model/planFile'
import type { RemoteMeta } from './merge'

export function apiUrl(): string {
  return (import.meta.env.VITE_API_URL ?? '').replace(/\/+$/, '')
}

// Network error or 5xx.
export class OfflineError extends Error {
  constructor() {
    super('Server nicht erreichbar.')
    this.name = 'OfflineError'
  }
}

// 401.
export class LoggedOutError extends Error {
  constructor() {
    super('Nicht angemeldet.')
    this.name = 'LoggedOutError'
  }
}

// Any other unexpected non-2xx.
export class SyncHttpError extends Error {
  status: number
  constructor(status: number) {
    super(`Unerwartete Serverantwort: ${status}`)
    this.name = 'SyncHttpError'
    this.status = status
  }
}

export type WriteResult = { ok: true } | { ok: false; current: RemoteMeta }

async function request(path: string, init: RequestInit = {}): Promise<Response> {
  let res: Response
  try {
    res = await fetch(`${apiUrl()}${path}`, { ...init, credentials: 'include' })
  } catch {
    throw new OfflineError()
  }
  if (res.status >= 500) throw new OfflineError()
  if (res.status === 401) throw new LoggedOutError()
  return res
}

// Unreadable body (e.g. captive portal HTML with 200) counts as offline.
async function readJson(res: Response): Promise<unknown> {
  try {
    return await res.json()
  } catch {
    throw new OfflineError()
  }
}

function ensureOk(res: Response): void {
  if (!res.ok) throw new SyncHttpError(res.status)
}

async function writeResult(res: Response): Promise<WriteResult> {
  if (res.status === 409) return { ok: false, current: (await readJson(res)) as RemoteMeta }
  ensureOk(res)
  return { ok: true }
}

export async function getMe(): Promise<{ sub: string; name: string }> {
  const res = await request('/api/me')
  ensureOk(res)
  return (await readJson(res)) as { sub: string; name: string }
}

export async function listRemote(): Promise<RemoteMeta[]> {
  const res = await request('/api/plans')
  ensureOk(res)
  const body = await readJson(res)
  if (!Array.isArray(body)) throw new OfflineError()
  return body as RemoteMeta[]
}

export async function getRemote(id: string): Promise<Plan | null> {
  const res = await request(`/api/plans/${encodeURIComponent(id)}`)
  if (res.status === 404) return null
  ensureOk(res)
  try {
    return parsePlanFile(await res.text(), { keepId: true })
  } catch (e) {
    if (e instanceof PlanFileError) {
      console.warn(`Remote plan ${id} is invalid, skipping`)
      return null
    }
    throw e
  }
}

export async function putRemote(plan: Plan): Promise<WriteResult> {
  const res = await request(`/api/plans/${encodeURIComponent(plan.id)}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: serializePlan(plan),
  })
  return writeResult(res)
}

export async function deleteRemote(id: string, at: string): Promise<WriteResult> {
  const res = await request(`/api/plans/${encodeURIComponent(id)}?at=${encodeURIComponent(at)}`, { method: 'DELETE' })
  return writeResult(res)
}

export async function postLogout(): Promise<void> {
  const res = await request('/auth/logout', { method: 'POST' })
  ensureOk(res)
}

export function loginUrl(returnTo: string): string {
  return `${apiUrl()}/auth/login?return=${encodeURIComponent(returnTo)}`
}

// Upload a PDF to the user's OPDS feed; replaces the entry with the same id.
export async function putBook(id: string, title: string, pdf: Uint8Array): Promise<void> {
  const res = await request(`/api/opds/${encodeURIComponent(id)}?title=${encodeURIComponent(title)}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/pdf' },
    body: pdf as BodyInit,
  })
  ensureOk(res)
}

// Feed URL for the e-reader; rotate replaces the token so the old URL stops working.
export async function getFeedUrl(rotate = false): Promise<string> {
  const res = await request('/api/opds/token', { method: rotate ? 'POST' : 'GET' })
  ensureOk(res)
  return ((await readJson(res)) as { feedUrl: string }).feedUrl
}
