import assert from 'node:assert/strict'
import { readPersistedKbn01Routes, writePersistedKbn01Routes, clearPersistedKbn01Routes } from '../src/api/kbn01RoutesPersistence.ts'

// An in-memory IndexedDB adapter exercises production record ownership and delayed open guards.
const records = new Map<string, unknown>()
const pendingOpens: Array<() => void> = []
let holdOpen = false
const database = {
  close() {},
  transaction() {
    const transaction: { oncomplete?: () => void; objectStore?: () => unknown } = {}
    const run = (operation: () => unknown) => {
      const request: { result?: unknown; onsuccess?: () => void } = {}
      queueMicrotask(() => {
        request.result = operation()
        request.onsuccess?.()
        queueMicrotask(() => transaction.oncomplete?.())
      })
      return request
    }
    transaction.objectStore = () => ({
      get: (key: string) => run(() => records.get(key)),
      getAllKeys: () => run(() => [...records.keys()]),
      put: (value: unknown, key: string) => run(() => records.set(key, value)),
      delete: (key: string) => run(() => records.delete(key)),
    })
    return transaction
  },
}
Object.defineProperty(globalThis, 'indexedDB', { value: {
  open() {
    const request: { result: typeof database; onsuccess?: () => void } = { result: database }
    const complete = () => request.onsuccess?.()
    if (holdOpen) pendingOpens.push(complete); else queueMicrotask(complete)
    return request
  },
} })
await writePersistedKbn01Routes([], 100, 'session-A')
assert.equal((await readPersistedKbn01Routes('session-A'))?.namespace, 'session-A')
assert.equal(await readPersistedKbn01Routes('session-B'), null)
records.set('authorized-routes:session-old', {
  namespace: 'session-old', schemaVersion: 2, routes: [], fetchedAt: Date.now(),
})
assert.equal(await readPersistedKbn01Routes('session-old'), null, 'pre-PROCESSSECTION route catalogs must be re-fetched even within TTL')
assert.equal(records.has('authorized-routes:session-old'), true, 'schema rejection must not clear other stored catalogs')
records.set('authorized-routes', { schemaVersion: 1, routes: [], fetchedAt: 100 })
assert.equal(await readPersistedKbn01Routes('session-B'), null)
let current = true
holdOpen = true
const lateWrite = writePersistedKbn01Routes([], 200, 'session-A', () => current)
current = false
pendingOpens.shift()!()
await lateWrite
holdOpen = false
assert.equal((await readPersistedKbn01Routes('session-A'))?.fetchedAt, 100, 'stale delayed write must not reach IndexedDB')
await clearPersistedKbn01Routes('session-A')
assert.equal(await readPersistedKbn01Routes('session-A'), null)
assert.equal(records.has('authorized-routes'), false)

// v4: full / slice / projected identities are stored and read independently.
records.clear()
const fullRoutes = [{ routeId: 'full-route' }]
const sliceRoutes = [{ routeId: 'slice-route' }]
await writePersistedKbn01Routes(fullRoutes, 300, 'session-C')
await writePersistedKbn01Routes(sliceRoutes, 300, 'session-C', () => true, { bigsscode: 'dep5' })
await writePersistedKbn01Routes(fullRoutes, 300, 'session-C', () => true, { fields: ['sscode', 'routeId'] })
assert.equal((await readPersistedKbn01Routes('session-C'))?.routes[0]?.routeId, 'full-route')
assert.equal((await readPersistedKbn01Routes('session-C', { bigsscode: ' dep5 ' }))?.routes[0]?.routeId, 'slice-route')
assert.equal(
  (await readPersistedKbn01Routes('session-C', { fields: ['routeId', 'sscode'] }))?.fieldsKey,
  'routeId,sscode',
)
assert.equal(
  await readPersistedKbn01Routes('session-C', { bigsscode: 'dep3' }),
  null,
  'missing slice must not fall back to the full record',
)
assert.deepEqual([...records.keys()].sort(), [
  'authorized-routes:v4:session-C:*:*',
  'authorized-routes:v4:session-C:*:routeId,sscode',
  'authorized-routes:v4:session-C:dep5:*',
])

// v3 legacy records migrate only into the full/default identity and are deleted.
const legacyRoutes = [{ routeId: 'legacy-route' }]
records.set('authorized-routes:session-D', {
  namespace: 'session-D', schemaVersion: 3, fetchedAt: 400, routes: legacyRoutes,
})
const migrated = await readPersistedKbn01Routes('session-D')
assert.equal(migrated?.fetchedAt, 400)
assert.equal(migrated?.scope, '*')
assert.equal(migrated?.fieldsKey, '*')
assert.equal(records.has('authorized-routes:session-D'), false, 'legacy namespaced key should be deleted after migration')
assert.equal(records.has('authorized-routes:v4:session-D:*:*'), true)
assert.equal(await readPersistedKbn01Routes('session-D', { bigsscode: 'dep5' }), null)

// Namespace-less global legacy key also migrates into the current namespace.
records.set('authorized-routes', { schemaVersion: 3, fetchedAt: 500, routes: legacyRoutes })
const migratedGlobal = await readPersistedKbn01Routes('session-E')
assert.equal(migratedGlobal?.fetchedAt, 500)
assert.equal(records.has('authorized-routes'), false, 'global legacy key should be deleted after migration')

// Session cleanup removes every slice of that namespace, not other namespaces.
await clearPersistedKbn01Routes('session-C')
assert.equal(
  [...records.keys()].some((key) => key.startsWith('authorized-routes:v4:session-C:')),
  false,
)
assert.equal(records.has('authorized-routes:v4:session-E:*:*'), true, 'other namespaces stay intact')
process.stdout.write('IndexedDB namespace/legacy/delayed-write/slice regressions passed\n')
