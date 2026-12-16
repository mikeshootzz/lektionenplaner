import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPlan, type Plan } from '../model/plan'
import {
  clearPlans,
  clearTombstones,
  deletePlan,
  getPlan,
  getSyncSub,
  listPlans,
  listTombstones,
  savePlan,
  saveTombstone,
  setSyncSub,
} from '../storage/planStore'
import * as store from '../storage/planStore'
import * as api from './api'
import { LoggedOutError, OfflineError, SyncHttpError } from './api'
import { createSyncEngine, type SyncEngineDeps, type SyncState } from './engine'

vi.mock('./api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./api')>()
  return {
    ...actual,
    getMe: vi.fn(),
    listRemote: vi.fn(),
    getRemote: vi.fn(),
    putRemote: vi.fn(),
    deleteRemote: vi.fn(),
    postLogout: vi.fn(),
  }
})

vi.mock('../storage/planStore', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../storage/planStore')>()
  return { ...actual, saveTombstone: vi.fn(actual.saveTombstone) }
})

const m = vi.mocked(api)

function plan(id: string, updatedAt: string, thema = id): Plan {
  return { ...createPlan(), id, updatedAt, thema }
}

function meta(p: Plan, deleted = false) {
  return { id: p.id, updatedAt: p.updatedAt, deleted }
}

function makeDeps(over: Partial<SyncEngineDeps> = {}) {
  const states: SyncState[] = []
  const deps = {
    getPending: vi.fn<() => Plan | null>(() => null),
    onChange: vi.fn(),
    onState: vi.fn((s: SyncState) => states.push(s)),
    confirmAccountSwitch: vi.fn(() => true),
    ...over,
  }
  return { deps, states, last: () => states[states.length - 1] }
}

const T1 = '2026-01-01T00:00:00.000Z'
const T2 = '2026-02-01T00:00:00.000Z'

beforeEach(async () => {
  vi.stubEnv('VITE_API_URL', 'https://api.test')
  vi.resetAllMocks()
  m.getMe.mockResolvedValue({ sub: 'a', name: 'Anna' })
  m.listRemote.mockResolvedValue([])
  m.getRemote.mockResolvedValue(null)
  m.putRemote.mockResolvedValue({ ok: true })
  m.deleteRemote.mockResolvedValue({ ok: true })
  m.postLogout.mockResolvedValue(undefined)
  await clearPlans()
  await clearTombstones()
  localStorage.clear()
})

afterEach(() => {
  vi.unstubAllEnvs()
})

describe('sync engine', () => {
  it('does nothing without VITE_API_URL', async () => {
    vi.stubEnv('VITE_API_URL', '')
    const { deps, states } = makeDeps()
    const engine = createSyncEngine(deps)
    await engine.start()
    await engine.sync()
    await engine.pushLocalEdit(plan('p1', T1))
    await engine.recordDelete('p1')
    await engine.logout()
    expect(m.getMe).not.toHaveBeenCalled()
    expect(m.listRemote).not.toHaveBeenCalled()
    expect(m.putRemote).not.toHaveBeenCalled()
    expect(m.deleteRemote).not.toHaveBeenCalled()
    expect(m.postLogout).not.toHaveBeenCalled()
    expect(await listTombstones()).toEqual([])
    expect(states.every((s) => s.status === 'off')).toBe(true)
  })

  it('network failure at start gives offline status', async () => {
    m.getMe.mockRejectedValue(new OfflineError())
    const { deps, last } = makeDeps()
    await createSyncEngine(deps).start()
    expect(last().status).toBe('offline')
    expect(m.listRemote).not.toHaveBeenCalled()
  })

  it('sync after offline start retries getMe and syncs', async () => {
    m.getMe.mockRejectedValueOnce(new OfflineError())
    const { deps, last } = makeDeps()
    const engine = createSyncEngine(deps)
    await engine.start()
    await engine.sync()
    expect(m.getMe).toHaveBeenCalledTimes(2)
    expect(last()).toEqual({ status: 'synced', userName: 'Anna', error: null })
    expect(getSyncSub()).toBe('a')
  })

  it('401 at start gives loggedOut', async () => {
    m.getMe.mockRejectedValue(new LoggedOutError())
    const { deps, last } = makeDeps()
    await createSyncEngine(deps).start()
    expect(last().status).toBe('loggedOut')
  })

  it('401 during push gives loggedOut and keeps plan local', async () => {
    const p = plan('p1', T1)
    await savePlan(p)
    m.putRemote.mockRejectedValue(new LoggedOutError())
    const { deps, last } = makeDeps()
    await createSyncEngine(deps).start()
    expect(last().status).toBe('loggedOut')
    expect(await getPlan('p1')).toEqual(p)
  })

  it('pulls newer remote plans and reports them', async () => {
    await savePlan(plan('p1', T1, 'alt'))
    const remote = plan('p1', T2, 'neu')
    m.listRemote.mockResolvedValue([meta(remote)])
    m.getRemote.mockResolvedValue(remote)
    const { deps, states } = makeDeps()
    await createSyncEngine(deps).start()
    expect(await getPlan('p1')).toEqual(remote)
    expect(deps.onChange).toHaveBeenCalledTimes(1)
    expect(deps.onChange).toHaveBeenCalledWith({ upserted: [remote], deletedIds: [], reset: false })
    expect(states.map((s) => s.status)).toEqual(['syncing', 'synced'])
    expect(states[1]).toEqual({ status: 'synced', userName: 'Anna', error: null })
  })

  it('does not pull over a pending edit', async () => {
    const local = plan('p1', T1, 'alt')
    await savePlan(local)
    m.listRemote.mockResolvedValue([meta(plan('p1', T2))])
    const { deps } = makeDeps({ getPending: () => local })
    await createSyncEngine(deps).start()
    expect(m.getRemote).not.toHaveBeenCalled()
    expect(await getPlan('p1')).toEqual(local)
  })

  it('local edit wins on 409', async () => {
    const T_future = new Date(Date.now() + 3_600_000).toISOString()
    const { deps } = makeDeps()
    const engine = createSyncEngine(deps)
    await engine.start()
    const p = plan('p1', T1)
    await savePlan(p)
    m.putRemote
      .mockResolvedValueOnce({ ok: false, current: { id: 'p1', updatedAt: T_future, deleted: false } })
      .mockResolvedValueOnce({ ok: true })
    await engine.pushLocalEdit(p)
    expect(m.putRemote).toHaveBeenCalledTimes(2)
    const second = m.putRemote.mock.calls[1][0]
    expect(Date.parse(second.updatedAt)).toBeGreaterThan(Date.parse(T_future))
    expect(await getPlan('p1')).toEqual(second)
    expect(deps.onChange).toHaveBeenCalledWith({ upserted: [second], deletedIds: [], reset: false })
  })

  it('pushLocalEdit does nothing when logged out', async () => {
    m.getMe.mockRejectedValue(new LoggedOutError())
    const { deps } = makeDeps()
    const engine = createSyncEngine(deps)
    await engine.start()
    await engine.pushLocalEdit(plan('p1', T1))
    expect(m.putRemote).not.toHaveBeenCalled()
  })

  it('full-sync push answered 409 pulls instead', async () => {
    await savePlan(plan('p1', T2, 'lokal'))
    const remote = plan('p1', T1, 'remote')
    m.listRemote.mockResolvedValue([meta(remote)])
    m.putRemote.mockResolvedValue({ ok: false, current: meta(remote) })
    m.getRemote.mockResolvedValue(remote)
    const { deps } = makeDeps()
    await createSyncEngine(deps).start()
    expect(m.getRemote).toHaveBeenCalledWith('p1')
    expect(await getPlan('p1')).toEqual(remote)
  })

  it('remote deletion removes local plan', async () => {
    await savePlan(plan('p1', T1))
    m.listRemote.mockResolvedValue([{ id: 'p1', updatedAt: T2, deleted: true }])
    const { deps } = makeDeps()
    await createSyncEngine(deps).start()
    expect(await getPlan('p1')).toBeUndefined()
    expect(deps.onChange).toHaveBeenCalledWith({ upserted: [], deletedIds: ['p1'], reset: false })
  })

  it('offline delete is pushed later', async () => {
    const { deps, last } = makeDeps()
    const engine = createSyncEngine(deps)
    await engine.start()
    m.deleteRemote.mockRejectedValueOnce(new OfflineError())
    await engine.recordDelete('p1')
    expect(last().status).toBe('offline')
    const [t] = await listTombstones()
    expect(t.id).toBe('p1')
    m.deleteRemote.mockClear()
    await engine.sync()
    expect(m.deleteRemote).toHaveBeenCalledWith('p1', t.deletedAt)
    expect(await listTombstones()).toEqual([])
    expect(last().status).toBe('synced')
  })

  it('recordDelete while logged out keeps the tombstone without pushing', async () => {
    m.getMe.mockRejectedValue(new LoggedOutError())
    const { deps } = makeDeps()
    const engine = createSyncEngine(deps)
    await engine.start()
    await engine.recordDelete('p1')
    expect(m.deleteRemote).not.toHaveBeenCalled()
    expect((await listTombstones()).map((t) => t.id)).toEqual(['p1'])
  })

  it('recordDelete drops the tombstone on 409', async () => {
    const { deps } = makeDeps()
    const engine = createSyncEngine(deps)
    await engine.start()
    m.deleteRemote.mockResolvedValue({ ok: false, current: { id: 'p1', updatedAt: T2, deleted: false } })
    await engine.recordDelete('p1')
    expect(await listTombstones()).toEqual([])
  })

  it('account switch declined clears local data', async () => {
    setSyncSub('a')
    await savePlan(plan('p1', T1))
    m.getMe.mockResolvedValue({ sub: 'b', name: 'Bea' })
    let plansAtListRemote: Plan[] | null = null
    m.listRemote.mockImplementation(async () => {
      plansAtListRemote = await listPlans()
      return []
    })
    const { deps } = makeDeps({ confirmAccountSwitch: vi.fn(() => false) })
    await createSyncEngine(deps).start()
    expect(deps.confirmAccountSwitch).toHaveBeenCalledTimes(1)
    expect(plansAtListRemote).toEqual([])
    expect(deps.onChange).toHaveBeenCalledWith({ upserted: [], deletedIds: [], reset: true })
    expect(m.putRemote).not.toHaveBeenCalled()
    expect(getSyncSub()).toBe('b')
  })

  it('account switch accepted merges', async () => {
    setSyncSub('a')
    const p = plan('p1', T1)
    await savePlan(p)
    m.getMe.mockResolvedValue({ sub: 'b', name: 'Bea' })
    const { deps } = makeDeps({ confirmAccountSwitch: vi.fn(() => true) })
    await createSyncEngine(deps).start()
    expect(deps.confirmAccountSwitch).toHaveBeenCalledTimes(1)
    expect(m.putRemote).toHaveBeenCalledWith(p)
    expect(getSyncSub()).toBe('b')
  })

  it('first login does not ask', async () => {
    const { deps } = makeDeps()
    await createSyncEngine(deps).start()
    expect(deps.confirmAccountSwitch).not.toHaveBeenCalled()
    expect(getSyncSub()).toBe('a')
  })

  it('sync requested while running queues exactly one more run', async () => {
    let release: (v: []) => void = () => {}
    m.listRemote.mockImplementationOnce(() => new Promise((r) => (release = r)))
    const { deps } = makeDeps()
    const engine = createSyncEngine(deps)
    const first = engine.start()
    await vi.waitFor(() => expect(m.listRemote).toHaveBeenCalledTimes(1))
    const others = [engine.sync(), engine.sync(), engine.sync()]
    release([])
    await Promise.all([first, ...others])
    expect(m.listRemote).toHaveBeenCalledTimes(2)
  })

  it('invalid remote plan is skipped', async () => {
    const p3 = plan('p3', T1)
    m.listRemote.mockResolvedValue([meta(plan('p2', T1)), meta(p3)])
    m.getRemote.mockImplementation(async (id) => (id === 'p3' ? p3 : null))
    const { deps, last } = makeDeps()
    await createSyncEngine(deps).start()
    expect(await getPlan('p2')).toBeUndefined()
    expect(await getPlan('p3')).toEqual(p3)
    expect(deps.onChange).toHaveBeenCalledWith({ upserted: [p3], deletedIds: [], reset: false })
    expect(last().status).toBe('synced')
  })

  it('413 on push sets error and does not retry', async () => {
    await savePlan(plan('p1', T1))
    m.putRemote.mockRejectedValue(new SyncHttpError(413))
    const { deps, last } = makeDeps()
    await createSyncEngine(deps).start()
    expect(last()).toEqual({ status: 'error', userName: 'Anna', error: 'HTTP 413' })
    expect(m.putRemote).toHaveBeenCalledTimes(1)
  })

  it('one rejected plan does not stop the others in a full sync', async () => {
    const p1 = plan('p1', T1)
    const p2 = plan('p2', T1)
    await savePlan(p1)
    await savePlan(p2)
    const remote = plan('p3', T1)
    m.listRemote.mockResolvedValue([meta(remote)])
    m.getRemote.mockResolvedValue(remote)
    m.putRemote.mockRejectedValueOnce(new SyncHttpError(413))
    const { deps, last } = makeDeps()
    await createSyncEngine(deps).start()
    expect(m.putRemote.mock.calls.map(([p]) => p.id).sort()).toEqual(['p1', 'p2'])
    expect(deps.onChange).toHaveBeenCalledWith({ upserted: [remote], deletedIds: [], reset: false })
    expect(last()).toEqual({ status: 'error', userName: 'Anna', error: 'HTTP 413' })
  })

  it('a local edit after an offline start syncs everything once the server is back', async () => {
    m.getMe.mockRejectedValueOnce(new OfflineError())
    const { deps, last } = makeDeps()
    const engine = createSyncEngine(deps)
    await engine.start()
    expect(last().status).toBe('offline')
    const p = plan('p1', T1)
    await savePlan(p)
    await engine.pushLocalEdit(p)
    expect(m.getMe).toHaveBeenCalledTimes(2)
    expect(m.listRemote).toHaveBeenCalledTimes(1)
    expect(m.putRemote).toHaveBeenCalledWith(p)
    expect(last()).toEqual({ status: 'synced', userName: 'Anna', error: null })
  })

  it('409 echoing our own write counts as success', async () => {
    const { deps, last } = makeDeps()
    const engine = createSyncEngine(deps)
    await engine.start()
    const p = plan('p1', T1)
    await savePlan(p)
    m.putRemote.mockResolvedValueOnce({ ok: false, current: { id: 'p1', updatedAt: '2026-01-01T00:00:00Z', deleted: false } })
    await engine.pushLocalEdit(p)
    expect(m.putRemote).toHaveBeenCalledTimes(1)
    expect(await getPlan('p1')).toEqual(p)
    expect(deps.onChange).not.toHaveBeenCalled()
    expect(last().status).toBe('synced')
  })

  it('starter plan is never pushed', async () => {
    const starter = createPlan()
    await savePlan(starter)
    const { deps } = makeDeps()
    const engine = createSyncEngine(deps)
    await engine.start()
    await engine.pushLocalEdit(starter)
    expect(m.putRemote).not.toHaveBeenCalled()
  })

  it('pull does not overwrite a plan saved during the sync', async () => {
    await savePlan(plan('p1', T1, 'alt'))
    const edited = plan('p1', '2026-03-01T00:00:00.000Z', 'lokal neu')
    m.listRemote.mockResolvedValue([meta(plan('p1', T2))])
    m.getRemote.mockImplementation(async () => {
      await savePlan(edited)
      return plan('p1', T2, 'remote')
    })
    const { deps } = makeDeps()
    await createSyncEngine(deps).start()
    expect(await getPlan('p1')).toEqual(edited)
    expect(deps.onChange).not.toHaveBeenCalled()
  })

  it('pull skips a plan opened with a pending edit during the sync', async () => {
    const local = plan('p1', T1, 'alt')
    await savePlan(local)
    let pending: Plan | null = null
    m.listRemote.mockResolvedValue([meta(plan('p1', T2))])
    m.getRemote.mockImplementation(async () => {
      pending = local
      return plan('p1', T2, 'remote')
    })
    const { deps } = makeDeps({ getPending: () => pending })
    await createSyncEngine(deps).start()
    expect(await getPlan('p1')).toEqual(local)
  })

  it('pull does not resurrect a plan deleted during the sync', async () => {
    await savePlan(plan('p1', T1))
    m.listRemote.mockResolvedValue([meta(plan('p1', T2))])
    m.getRemote.mockImplementation(async () => {
      await deletePlan('p1')
      await saveTombstone({ id: 'p1', deletedAt: new Date().toISOString() })
      return plan('p1', T2)
    })
    const { deps } = makeDeps()
    await createSyncEngine(deps).start()
    expect(await getPlan('p1')).toBeUndefined()
    expect((await listTombstones()).map((t) => t.id)).toEqual(['p1'])
  })

  it('pull still restores a plan whose tombstone is older than the remote edit', async () => {
    await saveTombstone({ id: 'p1', deletedAt: T1 })
    const remote = plan('p1', T2)
    m.listRemote.mockResolvedValue([meta(remote)])
    m.getRemote.mockResolvedValue(remote)
    const { deps } = makeDeps()
    await createSyncEngine(deps).start()
    expect(await getPlan('p1')).toEqual(remote)
    expect(await listTombstones()).toEqual([])
  })

  it('remote deletion does not remove the open plan with a pending edit', async () => {
    const local = plan('p1', T1)
    await savePlan(local)
    m.listRemote.mockResolvedValue([{ id: 'p1', updatedAt: T2, deleted: true }])
    const { deps } = makeDeps({ getPending: () => local })
    await createSyncEngine(deps).start()
    expect(await getPlan('p1')).toEqual(local)
    expect(deps.onChange).not.toHaveBeenCalled()
  })

  it('remote deletion does not remove a plan edited during the sync', async () => {
    await savePlan(plan('p0', T1))
    await savePlan(plan('p1', T1))
    const edited = plan('p1', '2026-03-01T00:00:00.000Z', 'neu')
    const remoteP0 = plan('p0', T2)
    m.listRemote.mockResolvedValue([meta(remoteP0), { id: 'p1', updatedAt: T2, deleted: true }])
    m.getRemote.mockImplementation(async () => {
      await savePlan(edited)
      return remoteP0
    })
    const { deps } = makeDeps()
    await createSyncEngine(deps).start()
    expect(await getPlan('p1')).toEqual(edited)
    expect(deps.onChange).toHaveBeenCalledWith({ upserted: [remoteP0], deletedIds: [], reset: false })
  })

  it('409 restamp does not clobber a newer local save', async () => {
    const { deps } = makeDeps()
    const engine = createSyncEngine(deps)
    await engine.start()
    const p = plan('p1', T1)
    const newer = plan('p1', T2, 'neuer')
    await savePlan(p)
    m.putRemote.mockImplementationOnce(async () => {
      await savePlan(newer)
      return { ok: false, current: { id: 'p1', updatedAt: T2, deleted: false } }
    })
    await engine.pushLocalEdit(p)
    expect(m.putRemote).toHaveBeenCalledTimes(1)
    expect(await getPlan('p1')).toEqual(newer)
    expect(deps.onChange).not.toHaveBeenCalled()
  })

  it('recordDelete reports an IndexedDB failure as error', async () => {
    const { deps, last } = makeDeps()
    const engine = createSyncEngine(deps)
    await engine.start()
    vi.mocked(store.saveTombstone).mockRejectedValueOnce(new Error('quota'))
    await expect(engine.recordDelete('p1')).resolves.toBeUndefined()
    expect(last()).toEqual({ status: 'error', userName: 'Anna', error: 'quota' })
    expect(m.deleteRemote).not.toHaveBeenCalled()
  })

  it('a successful push clears an error status', async () => {
    await savePlan(plan('p1', T1))
    m.putRemote.mockRejectedValueOnce(new SyncHttpError(413))
    const { deps, last } = makeDeps()
    const engine = createSyncEngine(deps)
    await engine.start()
    expect(last().status).toBe('error')
    await engine.pushLocalEdit(plan('p2', T2))
    expect(last()).toEqual({ status: 'synced', userName: 'Anna', error: null })
    m.putRemote.mockRejectedValueOnce(new SyncHttpError(413))
    await engine.pushLocalEdit(plan('p2', T2))
    expect(last().status).toBe('error')
    await engine.recordDelete('p3')
    expect(last().status).toBe('synced')
  })

  it('logout syncs, posts logout and reports loggedOut', async () => {
    const { deps, last } = makeDeps()
    const engine = createSyncEngine(deps)
    await engine.start()
    m.postLogout.mockRejectedValue(new OfflineError())
    await engine.logout()
    expect(m.listRemote).toHaveBeenCalledTimes(2)
    expect(m.postLogout).toHaveBeenCalledTimes(1)
    expect(last()).toEqual({ status: 'loggedOut', userName: null, error: null })
    expect(getSyncSub()).toBe('a')
  })
})
