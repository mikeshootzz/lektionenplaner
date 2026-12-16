import { describe, expect, test } from 'vitest'
import { createPlan, type Plan } from '../model/plan'
import type { Tombstone } from '../storage/planStore'
import { planSync, type RemoteMeta, type SyncAction } from './merge'

const T1 = '2026-01-01T10:00:00.000Z'
const T2 = '2026-02-01T10:00:00.000Z'

function plan(updatedAt: string, touched = true): Plan {
  const p = { ...createPlan(), id: 'a', updatedAt }
  return touched ? { ...p, thema: 'x' } : p
}
const tomb = (deletedAt: string): Tombstone => ({ id: 'a', deletedAt })
const remote = (updatedAt: string, deleted = false): RemoteMeta => ({ id: 'a', updatedAt, deleted })
const run = (l: Plan[], t: Tombstone[], r: RemoteMeta[]): SyncAction[] => planSync(l, t, r)

describe('planSync', () => {
  test('local only pushes', () => expect(run([plan(T2)], [], [])).toEqual([{ kind: 'push', id: 'a' }]))
  test('local newer pushes', () => expect(run([plan(T2)], [], [remote(T1)])).toEqual([{ kind: 'push', id: 'a' }]))
  test('remote newer pulls', () => expect(run([plan(T1)], [], [remote(T2)])).toEqual([{ kind: 'pull', id: 'a' }]))
  test('remote only pulls', () => expect(run([], [], [remote(T1)])).toEqual([{ kind: 'pull', id: 'a' }]))
  test('remote deleted newer deletes local', () =>
    expect(run([plan(T1)], [], [remote(T2, true)])).toEqual([{ kind: 'deleteLocal', id: 'a' }]))
  test('local newer than remote deletion pushes', () =>
    expect(run([plan(T2)], [], [remote(T1, true)])).toEqual([{ kind: 'push', id: 'a' }]))
  test('tombstone newer than remote plan pushDelete', () =>
    expect(run([], [tomb(T2)], [remote(T1)])).toEqual([{ kind: 'pushDelete', id: 'a', at: T2 }]))
  test('tombstone older than remote plan pulls and drops', () => {
    const a = run([], [tomb(T1)], [remote(T2)])
    expect(a).toHaveLength(2)
    expect(a).toContainEqual({ kind: 'pull', id: 'a' })
    expect(a).toContainEqual({ kind: 'dropTombstone', id: 'a' })
    expect(a.map((x) => x.kind)).toEqual(['pull', 'dropTombstone'])
  })
  test('tombstone without remote pushDelete', () =>
    expect(run([], [tomb(T2)], [])).toEqual([{ kind: 'pushDelete', id: 'a', at: T2 }]))
  test('tombstone, remote deleted same time drops', () =>
    expect(run([], [tomb(T1)], [remote(T1, true)])).toEqual([{ kind: 'dropTombstone', id: 'a' }]))
  test('tombstone, remote deleted later drops', () =>
    expect(run([], [tomb(T1)], [remote(T2, true)])).toEqual([{ kind: 'dropTombstone', id: 'a' }]))
  test('equal does nothing', () => expect(run([plan(T1)], [], [remote(T1)])).toEqual([]))
  test('untouched starter is not pushed', () => expect(run([plan(T2, false)], [], [])).toEqual([]))
  test('remote beats untouched starter', () =>
    expect(run([plan(T2, false)], [], [remote(T1)])).toEqual([{ kind: 'pull', id: 'a' }]))
  test('equal instants in different formats do nothing', () =>
    expect(run([plan('2026-01-01T10:00:00.000Z')], [], [remote('2026-01-01T12:00:00+02:00')])).toEqual([]))

  test('newer starter vs remote deletion does nothing', () =>
    expect(run([plan(T2, false)], [], [remote(T1, true)])).toEqual([]))
  test('older starter vs remote deletion deletes local', () =>
    expect(run([plan(T1, false)], [], [remote(T2, true)])).toEqual([{ kind: 'deleteLocal', id: 'a' }]))
  test('unparsable dates vs remote deletion do nothing', () => {
    expect(run([plan('garbage')], [], [remote(T1, true)])).toEqual([])
    expect(run([plan(T1)], [], [remote('garbage', true)])).toEqual([])
  })
  test('tie: local plan equals remote deletion deletes local', () =>
    expect(run([plan(T1)], [], [remote(T1, true)])).toEqual([{ kind: 'deleteLocal', id: 'a' }]))
  test('tie: tombstone equals remote plan pulls and drops', () =>
    expect(run([], [tomb(T1)], [remote(T1)]).map((x) => x.kind)).toEqual(['pull', 'dropTombstone']))
})
