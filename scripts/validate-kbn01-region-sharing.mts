/** Development checks only; deferred transport is not real-data acceptance. */
import assert from 'node:assert/strict'
import { createPinia, setActivePinia } from 'pinia'
import { watch } from 'vue'
import { reuseEqualData } from '../src/utils/reuseEqualData.ts'
import { httpClient } from '../src/utils/request.ts'
import { getAuthCacheNamespace } from '../src/security/authCacheSession.ts'
import { useSmtProductionStore } from '../src/store/smtProduction.ts'
import { createSmtQueryKey, normalizeSmtProductionQuery, withKbn01EsdStatus } from '../src/api/smtProduction.ts'
import { createSmtContextKey } from '../src/config/smtProduction.ts'
import type { SmtProductionIncrementEvent } from '../src/types/smtProduction.ts'
const query = normalizeSmtProductionQuery({ customer: '示例客户', processSection: 'SMT', line: '24S03', date: '2026-10-19', routeId: 'development-smt~SMT2~24S03~SMT', showDeploymentPoint: false, showEsd: true, showEnvironment: true })
let passed = 0
async function test(name: string, run: () => void | Promise<void>) { await run(); passed++; console.log('PASS '+name) }
function owner(value: string) { localStorage.setItem('mioc-auth-snapshot', JSON.stringify({ token: value, cacheSessionId: value })); getAuthCacheNamespace() }
const snapshot = (version: number, secondOutput = 4) => ({
  snapshotVersion: String(version), generatedAt: '2026-10-29T00:00:30Z',
  components: {
    workOrderSnapshot: { bizDate: '2026-10-29', correctedDayOutputQty: 0, moDetails: [] },
    processMetrics: { rows: [] },
    hourlyTrend: { rows: [3, secondOutput].map((output, index) => ({ bizDate: '2026-10-29', hourSlot: `0${index + 8}:00`, timeBeginHhmmss: (index + 8)*10000, inputQty: 5, correctedOutputQty: output, displayInputQty: 5, displayOutputQty: output, hourTarget: 10 })) },
    defectRanking: { rows: [] }, esdStatus: { available: false },
  },
})
const original = httpClient.defaults.adapter
let payload: unknown = snapshot(1)
let responseStatus = 200
httpClient.defaults.adapter = async config => {
  assert.ok(config.url?.startsWith('/v1/kbn01/snapshots/'), config.url)
  return { config, data: payload, status: responseStatus, statusText: String(responseStatus), headers: { etag: '"development"' } }
}
owner('development-sharing-A'); setActivePinia(createPinia())
const store = useSmtProductionStore()
const key = createSmtQueryKey(query)
try {
  await test('equal JSON shares identity without changing frozen inputs', () => {
    const previous = Object.freeze({ rows: Object.freeze([Object.freeze({ value: 0 }), null]), absent: undefined })
    const next = { rows: [{ value: 0 }, null], absent: undefined }
    assert.equal(reuseEqualData(previous, next), previous)
    const changed = reuseEqualData(previous, { rows: [{ value: 1 }, null], absent: undefined })
    assert.notEqual(changed, previous)
    assert.equal(changed.rows[0]!.value, 1)
    assert.equal(previous.rows[0]!.value, 0)
  })
  await test('null/zero, field deletion, array ordering and non-JSON objects stay distinct', () => {
    const missing = { value: null as number | null }
    const zero = reuseEqualData(missing, { value: 0 })
    assert.notEqual(zero, missing); assert.equal(zero.value, 0); assert.equal(missing.value, null)
    const old = { one: 1, two: undefined }
    const removed = reuseEqualData(old, { one: 1 })
    assert.notEqual(removed, old); assert.equal(Object.hasOwn(removed, 'two'), false)
    const rows = [{ value: 1 }, { value: 2 }]
    assert.notEqual(reuseEqualData(rows, [...rows].reverse()), rows)
    const a = new Date(1), b = new Date(1)
    assert.equal(reuseEqualData(a, b), b)
    const hole = new Array(1); const explicit = [undefined]
    assert.equal(reuseEqualData(hole, explicit), explicit)
    assert.equal(Object.hasOwn(reuseEqualData(hole, explicit), '0'), true)
  })
  await test('unchanged new snapshot preserves regions while committing new metadata', async () => {
    await store.load(query)
    const previous = store.getSnapshot(query)!
    let redraws = 0
    const stop = watch(() => store.getSnapshot(query)?.regions.a7, () => { redraws++ }, { flush: 'sync' })
    payload = snapshot(2); await store.load(query)
    const next = store.getSnapshot(query)!
    assert.equal(next.snapshotVersion, '2')
    assert.equal(next.regions, previous.regions)
    assert.equal(next.regions.a7.points, previous.regions.a7.points)
    assert.equal(redraws, 0)
    stop()
  })
  await test('changed hourly point preserves its unchanged peer and other regions', async () => {
    const previous = store.getSnapshot(query)!
    payload = snapshot(3, 8); await store.load(query)
    const next = store.getSnapshot(query)!
    assert.notEqual(next.regions.a7, previous.regions.a7)
    assert.equal(next.regions.a7.points[0], previous.regions.a7.points[0])
    assert.notEqual(next.regions.a7.points[1], previous.regions.a7.points[1])
    for (const region of ['a2', 'a3', 'a4', 'a5', 'a6', 'a8', 'a9', 'a10'] as const) assert.equal(next.regions[region], previous.regions[region], region)
    assert.equal(previous.regions.a7.points[1]!.output, 4)
  })
  await test('captured business time still updates time-dependent targets while equal charts are reused', async () => {
    const previous = store.getSnapshot(query)!
    payload = { ...snapshot(4, 8), generatedAt: '2026-10-29T00:00:40Z' }
    await store.load(query)
    const next = store.getSnapshot(query)!
    assert.notEqual(next.regions.a1.planHourCount, previous.regions.a1.planHourCount)
    assert.notEqual(next.regions.a1, previous.regions.a1)
    assert.equal(next.regions.a7, previous.regions.a7)
  })
  await test('304 and equal increment do not invalidate any unchanged region', async () => {
    const previous = store.getSnapshot(query)!
    responseStatus = 304; payload = null
    await store.load(query)
    assert.equal(store.getSnapshot(query)!.regions, previous.regions)
    assert.equal(store.getSnapshot(query)!.notModified, true)
    const current = store.getSnapshot(query)!
    const increment: SmtProductionIncrementEvent = { type: 'smt-production.increment', contextKey: createSmtContextKey(query.customer, query.processSection, query.line), queryKey: key, snapshotVersion: 5, eventSequence: 1, serverTime: '2026-10-29T00:00:41Z', regions: { a7: JSON.parse(JSON.stringify(current.regions.a7)) } }
    assert.equal(store.applyIncrement(increment), true)
    assert.equal(store.getSnapshot(query)!.regions, previous.regions)
    assert.equal(store.getSnapshot(query)!.snapshotVersion, 5)
    assert.equal(store.applyIncrement(increment), false)
  })
  await test('unchanged independent ESD leaves the main response and regions intact', () => {
    const previous = store.getSnapshot(query)!
    const result = withKbn01EsdStatus(previous, { available: false, machinePoints: [], channelAlarms: [] })
    assert.equal(result, previous)
    assert.equal(result.regions.a7, previous.regions.a7)
  })
  await test('changed ESD updates only A10 and equal subsequent ESD preserves its reference', () => {
    const previous = store.getSnapshot(query)!
    const status = { available: true, machinePoints: [{ machineId: '1', pointName: 'P1', pointStatus: '0' }], channelAlarms: [] }
    const next = withKbn01EsdStatus(previous, status)
    assert.notEqual(next.regions.a10, previous.regions.a10)
    assert.equal(next.regions.a7, previous.regions.a7)
    assert.equal(withKbn01EsdStatus(next, JSON.parse(JSON.stringify(status))), next)
    const alarm = withKbn01EsdStatus(next, { ...status, machinePoints: [{ ...status.machinePoints[0]!, pointStatus: '7' }] })
    assert.notEqual(alarm.regions.a10, next.regions.a10)
    assert.equal(alarm.regions.a7, next.regions.a7)
  })
  await test('session boundary clears sharing rather than retaining the previous session objects', async () => {
    const previous = store.getSnapshot(query)!
    owner('development-sharing-B')
    assert.equal(store.getSnapshot(query), null)
    responseStatus = 200; payload = snapshot(5, 8)
    await store.load(query)
    assert.notEqual(store.getSnapshot(query)!.regions, previous.regions)
  })
} finally { store.$dispose(); httpClient.defaults.adapter = original }
console.log(`${passed} region-sharing development checks passed; real data and chart paint are separate.`)
