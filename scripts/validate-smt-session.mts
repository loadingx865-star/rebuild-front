import assert from 'node:assert/strict'
import { createPinia, setActivePinia } from 'pinia'
import { effectScope } from 'vue'
import { AxiosError, type AxiosResponse, type InternalAxiosRequestConfig } from 'axios'
import { useAuthStore } from '../src/store/auth.ts'
import { useSmtProductionStore } from '../src/store/smtProduction.ts'
import { useSmtProductionDashboard } from '../src/hooks/useSmtProductionDashboard.ts'
import { getAuthCacheNamespace } from '../src/security/authCacheSession.ts'
import { fetchKbn01Routes, fetchKbn01Snapshot } from '../src/api/kbn01.ts'
import { fetchDashboardSnapshot } from '../src/api/dashboardSnapshots.ts'
import { httpClient } from '../src/utils/request.ts'
import { createSmtQueryKey, normalizeSmtProductionQuery } from '../src/api/smtProduction.ts'

const pending: Array<{ config: InternalAxiosRequestConfig; resolve: (value: AxiosResponse) => void; reject: (reason: unknown) => void }> = []
httpClient.defaults.adapter = (config) => new Promise((resolve, reject) => pending.push({ config, resolve, reject }))
const flush = async () => { for (let n = 0; n < 30; n++) await Promise.resolve() }
const answer = (index: number, data: unknown, status = 200) => {
  const item = pending[index]!
  item.resolve({ config: item.config, status, statusText: String(status), data, headers: { etag: 'development-etag' } })
}
const snapshot = (version: string) => ({ generatedAt: '2026-09-09T08:00:00+08:00', snapshotVersion: version, components: { workOrderSnapshot: {}, processMetrics: { rows: [] }, hourlyTrend: { rows: [] }, defectRanking: { rows: [] }, esdStatus: { available: false } } })
const query = normalizeSmtProductionQuery({ customer: 'OV', processSection: '包装', line: '33PL5', mode: '正常', date: '2026-09-09', routeId: 'development-route', showDeploymentPoint: false })
const key = createSmtQueryKey(query)
setActivePinia(createPinia())
const auth = useAuthStore()
const store = useSmtProductionStore()
auth.setToken('development-session-A')
const aNamespace = getAuthCacheNamespace()
const first = store.load(query)
await flush()
answer(0, snapshot('1'))
assert.ok(await first, JSON.stringify(store.errorsByKey[key]))
assert.ok(store.snapshots[key])
auth.clearAuth()
assert.equal(store.getSnapshot(query), null, 'logout clears visible snapshots synchronously')
auth.setToken('development-session-B')
assert.notEqual(getAuthCacheNamespace(), aNamespace)

const consumerA = Symbol('A')
const consumerB = Symbol('B')
const slow = store.load(query, { consumerId: consumerA })
const joined = store.load(query, { force: true, consumerId: consumerB })
await flush()
assert.equal(pending.length, 2, 'force joins same-scope in-flight load')
store.cancelLoad(query, consumerA)
assert.equal(pending[1]!.config.signal?.aborted, false, 'one consumer cannot abort another')
answer(1, snapshot('2'))
assert.ok(await slow)
assert.ok(await joined)

const cancelled = store.load(query, { consumerId: consumerA })
await flush()
store.cancelLoad(query, consumerA)
assert.equal(pending[2]!.config.signal?.aborted, true)
const retry = store.load(query, { consumerId: consumerB })
await flush()
answer(2, snapshot('3'))
await cancelled
assert.equal(store.loadingByKey[key], true, 'cancelled request cannot clean up its successor')
answer(3, snapshot('4'))
assert.ok(await retry)

const obsolete = store.load(query, { consumerId: consumerA })
await flush()
auth.clearAuth()
auth.setToken('development-session-C')
const current = store.load(query, { consumerId: consumerB })
await flush()
assert.equal(pending[4]!.config.signal?.aborted, true)
answer(4, snapshot('5'))
await obsolete
assert.equal(store.getSnapshot(query), null)
assert.equal(store.loadingByKey[key], true)
answer(5, snapshot('6'))
assert.ok(await current)

// The cancelled hook freezes only its own display while a second consumer can finish.
const scope = effectScope()
const hook = scope.run(() => useSmtProductionDashboard(query))!
const other = store.load(query, { consumerId: consumerB })
await flush()
const beforeCancel = hook.snapshotResponse.value?.snapshotVersion
hook.cancelLoading()
assert.equal(hook.loading.value, false)
assert.equal(pending[6]!.config.signal?.aborted, false)
answer(6, snapshot('7'))
await other
await flush()
assert.equal(hook.snapshotResponse.value?.snapshotVersion, beforeCancel)
auth.clearAuth()
assert.equal(hook.snapshotResponse.value, null, 'cancelled display cannot survive logout')
hook.snapshotDisplay.cancelLoading()
scope.stop()

// Late routes response cannot populate another session's cache or clear its in-flight entry.
auth.setToken('development-routes-A')
const routesA = fetchKbn01Routes({ force: true })
await flush()
auth.clearAuth()
auth.setToken('development-routes-B')
const routesB = fetchKbn01Routes({ force: true })
await flush()
answer(7, [])
assert.equal((await routesA).data, null)
const sameB = fetchKbn01Routes({ force: true })
await flush()
assert.equal(pending.length, 9)
answer(8, [])
assert.deepEqual((await routesB).data, [])
assert.deepEqual((await sameB).data, [])

// ETag cache remains functional in one session, then must be absent in the next.
const cached1 = fetchKbn01Snapshot('development-cache')
await flush(); answer(9, snapshot('8')); await cached1
const cached2 = fetchKbn01Snapshot('development-cache')
await flush()
assert.equal(pending[10]!.config.headers.get('If-None-Match'), 'development-etag')
answer(10, null, 304)
assert.ok((await cached2).data)
auth.clearAuth(); auth.setToken('development-cache-next')
const cached3 = fetchKbn01Snapshot('development-cache')
await flush()
assert.equal(pending[11]!.config.headers.get('If-None-Match'), undefined)
answer(11, snapshot('9')); await cached3

const oldGeneric = fetchDashboardSnapshot('TEST', 'same-route')
await flush(); auth.clearAuth(); auth.setToken('development-generic-next')
answer(12, { value: 'obsolete' })
assert.equal((await oldGeneric).data, null)
let warmups = 0
const warmingLoad = store.load(query, { consumerId: consumerA, onWarmupAttempt: () => warmups++ })
await flush()
const warmingRequest = pending[13]!
warmingRequest.reject(new AxiosError('development warming', 'ERR_BAD_RESPONSE', warmingRequest.config, undefined, {
  config: warmingRequest.config, status: 503, statusText: '503', headers: {}, data: { code: 'DATA_WARMING_UP', retryAfterMs: 100 },
}))
await flush()
assert.equal(warmups, 1)
store.cancelLoad(query, consumerA)
assert.equal(await warmingLoad, null)
await new Promise((resolve) => setTimeout(resolve, 120))
assert.equal(pending.length, 14, 'cancelled warming must not retry')
const explicitRetry = store.load(query, { consumerId: consumerA })
await flush(); answer(14, snapshot('10')); assert.ok(await explicitRetry)
auth.clearAuth(); auth.setToken('development-forbidden')
const forbidden = store.load(query, { consumerId: consumerB })
await flush()
const denied = pending[15]!
denied.reject(new AxiosError('development forbidden', 'ERR_BAD_REQUEST', denied.config, undefined, {
  config: denied.config, status: 403, statusText: '403', headers: {}, data: { code: 'FORBIDDEN' },
}))
assert.equal(await forbidden, null)
assert.equal(store.getSnapshot(query), null, '403 in the new session must not retain previous account data')
store.$dispose()
process.stdout.write('SMT session/cancellation/routes/ETag development regressions passed\n')
