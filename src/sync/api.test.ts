import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPlan } from '../model/plan'
import { serializePlan } from '../model/planFile'
import {
  LoggedOutError,
  OfflineError,
  SyncHttpError,
  deleteRemote,
  getMe,
  getRemote,
  listRemote,
  loginUrl,
  postLogout,
  putRemote,
} from './api'

const fetchMock = vi.fn()

function res(status: number, body?: unknown): Response {
  return new Response(body === undefined ? null : typeof body === 'string' ? body : JSON.stringify(body), { status })
}

beforeEach(() => {
  vi.stubEnv('VITE_API_URL', 'https://api.test/')
  fetchMock.mockReset()
  vi.stubGlobal('fetch', fetchMock)
})

afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

describe('api', () => {
  it('builds loginUrl', () => {
    expect(loginUrl('https://app/x?a=1')).toBe('https://api.test/auth/login?return=https%3A%2F%2Fapp%2Fx%3Fa%3D1')
  })

  it('putRemote sends plan; 204 ok', async () => {
    const plan = createPlan()
    fetchMock.mockResolvedValue(res(204))
    expect(await putRemote(plan)).toEqual({ ok: true })
    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe(`https://api.test/api/plans/${plan.id}`)
    expect(init.method).toBe('PUT')
    expect(init.credentials).toBe('include')
    expect(init.headers).toEqual({ 'Content-Type': 'application/json' })
    expect(init.body).toBe(serializePlan(plan))
  })

  it('putRemote 409 returns current meta', async () => {
    const meta = { id: 'a', updatedAt: '2026-01-01T00:00:00Z', deleted: false }
    fetchMock.mockResolvedValue(res(409, meta))
    expect(await putRemote(createPlan())).toEqual({ ok: false, current: meta })
  })

  it('deleteRemote encodes at; 409 returns meta', async () => {
    fetchMock.mockResolvedValueOnce(res(204))
    expect(await deleteRemote('a b', '2026-01-01T00:00:00+01:00')).toEqual({ ok: true })
    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe('https://api.test/api/plans/a%20b?at=2026-01-01T00%3A00%3A00%2B01%3A00')
    expect(init.method).toBe('DELETE')
    expect(init.credentials).toBe('include')
    const meta = { id: 'a', updatedAt: 'x', deleted: true }
    fetchMock.mockResolvedValueOnce(res(409, meta))
    expect(await deleteRemote('a', 't')).toEqual({ ok: false, current: meta })
  })

  it('maps errors', async () => {
    fetchMock.mockRejectedValueOnce(new TypeError('net'))
    await expect(listRemote()).rejects.toBeInstanceOf(OfflineError)
    fetchMock.mockResolvedValueOnce(res(503))
    await expect(listRemote()).rejects.toBeInstanceOf(OfflineError)
    fetchMock.mockResolvedValueOnce(res(401))
    await expect(getMe()).rejects.toBeInstanceOf(LoggedOutError)
    fetchMock.mockResolvedValueOnce(res(413))
    await expect(putRemote(createPlan())).rejects.toMatchObject({ name: 'SyncHttpError', status: 413 })
    fetchMock.mockResolvedValueOnce(res(404))
    const e = await listRemote().catch((x) => x)
    expect(e).toBeInstanceOf(SyncHttpError)
    expect(e.status).toBe(404)
  })

  it('unreadable bodies count as offline', async () => {
    fetchMock.mockResolvedValueOnce(res(200, '<html>portal</html>'))
    await expect(listRemote()).rejects.toBeInstanceOf(OfflineError)
    fetchMock.mockResolvedValueOnce(res(200, { not: 'array' }))
    await expect(listRemote()).rejects.toBeInstanceOf(OfflineError)
    fetchMock.mockResolvedValueOnce(res(200, '<html>'))
    await expect(getMe()).rejects.toBeInstanceOf(OfflineError)
    fetchMock.mockResolvedValueOnce(res(409, 'nope'))
    await expect(putRemote(createPlan())).rejects.toBeInstanceOf(OfflineError)
    fetchMock.mockResolvedValueOnce(res(409, 'nope'))
    await expect(deleteRemote('a', 't')).rejects.toBeInstanceOf(OfflineError)
  })

  it('getMe and listRemote parse json', async () => {
    fetchMock.mockResolvedValueOnce(res(200, { sub: 's', name: 'n' }))
    expect(await getMe()).toEqual({ sub: 's', name: 'n' })
    fetchMock.mockResolvedValueOnce(res(200, [{ id: 'a', updatedAt: 'x', deleted: false }]))
    expect(await listRemote()).toHaveLength(1)
  })

  it('getRemote parses plan, null on 404 and invalid', async () => {
    const plan = createPlan()
    fetchMock.mockResolvedValueOnce(res(200, serializePlan(plan)))
    expect((await getRemote(plan.id))?.id).toBe(plan.id)
    fetchMock.mockResolvedValueOnce(res(404))
    expect(await getRemote('x')).toBeNull()
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    fetchMock.mockResolvedValueOnce(res(200, '{"schemaVersion":2}'))
    expect(await getRemote('x')).toBeNull()
    expect(warn).toHaveBeenCalled()
    warn.mockRestore()
  })

  it('postLogout posts', async () => {
    fetchMock.mockResolvedValue(res(204))
    await postLogout()
    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe('https://api.test/auth/logout')
    expect(init.method).toBe('POST')
    expect(init.credentials).toBe('include')
  })
})
