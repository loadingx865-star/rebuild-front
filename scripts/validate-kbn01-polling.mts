import assert from 'node:assert/strict'
import { createPinia, setActivePinia } from 'pinia'
import { effectScope } from 'vue'
import type { AxiosResponse, InternalAxiosRequestConfig } from 'axios'
import { httpClient } from '../src/utils/request.ts'
import { useAuthStore } from '../src/store/auth.ts'
import { useSmtProductionDashboard } from '../src/hooks/useSmtProductionDashboard.ts'
import { SMT_PRODUCTION_REFRESH_INTERVAL } from '../src/config/smtProduction.ts'
import { KBN01_INSPECTION_WAIT_BUDGET_MS } from '../src/api/kbn01Inspection.ts'

// Source-free data-module checks. No browser, DOM, source database or real-time wait.
type Timer = { due: number; callback: () => void; interval?: number }
const timers = new Map<number, Timer>()
let sequence = 0
let now = Date.parse('2026-10-15T10:00:00+08:00')
const original = {
  now: Date.now,
  random: Math.random,
  setTimeout: globalThis.setTimeout,
  clearTimeout: globalThis.clearTimeout,
  setInterval: globalThis.setInterval,
  clearInterval: globalThis.clearInterval,
  adapter: httpClient.defaults.adapter,
}
Date.now = () => now
// Freeze poll jitter at its midpoint so the exact 10s cadence assertions stay deterministic.
Math.random = () => 0.5
globalThis.setTimeout = ((callback: () => void, delay = 0) => {
  const id = ++sequence
  timers.set(id, { due: now + delay, callback })
  return id
}) as unknown as typeof setTimeout
globalThis.clearTimeout = ((id: number) => { timers.delete(id) }) as unknown as typeof clearTimeout
globalThis.setInterval = ((callback: () => void, delay: number) => {
  const id = ++sequence
  timers.set(id, { due: now + delay, callback, interval: delay })
  return id
}) as unknown as typeof setInterval
globalThis.clearInterval = globalThis.clearTimeout
const pending: Array<{ config: InternalAxiosRequestConfig; resolve: (response: AxiosResponse) => void }> = []
httpClient.defaults.adapter = (config) => new Promise((resolve) => pending.push({ config, resolve }))
const flush = async () => { for (let i = 0; i < 100; i++) await Promise.resolve() }
async function advance(elapsed: number): Promise<void> {
  const until = now + elapsed
  while (true) {
    const next = [...timers].filter(([, timer]) => timer.due <= until)
      .sort((a, b) => a[1].due - b[1].due)[0]
    if (!next) break
    const [id, timer] = next
    now = timer.due
    if (timer.interval) timer.due += timer.interval
    else timers.delete(id)
    timer.callback()
    await flush()
  }
  now = until
  await flush()
}
async function advanceToNextRequest(expectedCount: number): Promise<void> {
  // Unchanged snapshots back off to 30/60 seconds; age checks may also force a refresh.
  // Assert sustained bounded polling without assuming that every response resets it to 10s.
  for (let elapsed = 0; pending.length < expectedCount && elapsed < 60_000; elapsed += 1_000) {
    await advance(1_000)
  }
  assert.equal(pending.length, expectedCount, 'polling must continue within the 60-second backoff bound')
}
function answer(index: number, version: string, status = 200): void {
  const request = pending[index]!
  assert.equal(request.config.headers.get('Cache-Control'), 'no-cache', 'polls must revalidate the HTTP cache')
  request.resolve({ config: request.config, status, statusText: String(status), headers: { etag: `"${version}"` },
    data: status === 304 ? '' : {
      generatedAt: new Date(now).toISOString(), snapshotVersion: version,
      components: { workOrderSnapshot: { generalTodayTarget: 1234 }, processMetrics: { rows: [] },
        hourlyTrend: { rows: [] }, defectRanking: { rows: [] }, esdStatus: { available: false } },
    } })
}

setActivePinia(createPinia())
const auth = useAuthStore()
auth.setToken('development-polling-session')
const scope = effectScope()
const hook = scope.run(() => useSmtProductionDashboard({
  customer: 'OV', processSection: '包装', line: '33PL5', mode: '正常', date: '2026-10-15',
  routeId: 'development-polling-route', lineBoardVariant: 'GENERAL', showDeploymentPoint: false,
}))!
let inspectionScope: ReturnType<typeof effectScope> | undefined
try {
  assert.equal(SMT_PRODUCTION_REFRESH_INTERVAL, 10_000)
  await flush()
  assert.equal(pending.length, 1)
  await advance(30_000)
  assert.equal(pending.length, 1, 'a slow request must not overlap with another poll')
  answer(0, 'version-A')
  await flush()
  assert.equal(hook.snapshotResponse.value?.snapshotVersion, 'version-A')
  assert.equal(hook.regions.value?.a1.dailyTarget, 1234)
  await advance(9_999)
  assert.equal(pending.length, 1)
  await advance(1)
  assert.equal(pending.length, 2, 'next poll starts ten seconds after completion')
  assert.equal(pending[1]!.config.headers.get('If-None-Match'), '"version-A"')
  answer(1, 'version-A', 304)
  await flush()
  assert.equal(hook.snapshotResponse.value?.snapshotVersion, 'version-A')
  const pollingStartedAt = now
  for (let poll = 2; poll < 34; poll++) {
    await advanceToNextRequest(poll + 1)
    assert.equal(pending.length, poll + 1, 'polling must continue beyond five minutes')
    const version = poll >= 24 ? 'version-B' : 'version-A'
    const unchanged = pending[poll]!.config.headers.get('If-None-Match') === `"${version}"`
    answer(poll, version, unchanged ? 304 : 200)
    await flush()
  }
  assert.ok(now - pollingStartedAt >= 5 * 60_000, 'the polling scenario must cover at least five minutes')
  assert.equal(hook.snapshotResponse.value?.snapshotVersion, 'version-B', 'new published snapshots replace old 304 data')
  await advanceToNextRequest(35)
  assert.equal(pending[34]!.config.headers.get('If-None-Match'), '"version-B"',
    'a normal poll after an age-driven refresh resumes conditional revalidation')
  hook.cancelLoading()
  assert.equal(pending[34]!.config.signal?.aborted, true)
  const cancelledVersion = hook.snapshotResponse.value?.snapshotVersion
  answer(34, 'obsolete-version')
  await advance(60_000)
  assert.equal(pending.length, 35, 'cancel stops future polling')
  assert.equal(hook.snapshotResponse.value?.snapshotVersion, cancelledVersion, 'late cancelled responses cannot replace the display')
  const retry = hook.retry()
  await flush()
  answer(35, 'version-C')
  await retry
  assert.equal(hook.snapshotResponse.value?.snapshotVersion, 'version-C')
  scope.stop()
  await advance(60_000)
  assert.equal(pending.length, 36, 'scope disposal stops future polling')

  // Default-on inspection with a never-returning shared K09 directory must not freeze K01.
  auth.setToken('development-inspection-polling-session')
  let productionReads = 0
  let releaseInspectionRoutes!: (response: AxiosResponse) => void
  let inspectionRoutesConfig!: InternalAxiosRequestConfig
  const route = { routeId: 'development-inspection-route', factoryCode: 'HZ', sourceSystemCode: 'MES_ORACLE_HZ_MD3',
    bigsscode: 'LCT_MES3HZB', paramAlias: '33PL5', segcode: 'PK', sscode: '33PL5', kanbanType: 'BZ',
    esdApplicable: false, processSectionCode: '6' }
  const dayRoute = { routeId: 'development-inspection-day', factoryCode: 'HZ', sourceSystemCode: route.sourceSystemCode,
    bigsscode: '3', kanbanType: 'DayTV' }
  const ok = (config: InternalAxiosRequestConfig, data: unknown): AxiosResponse =>
    ({ config, data, status: 200, statusText: '200', headers: {} })
  httpClient.defaults.adapter = async (config) => {
    const url = config.url ?? ''
    if (url.includes('/v1/kbn01/snapshots/')) {
      productionReads++
      assert.equal(config.headers.get('Cache-Control'), 'no-cache')
      return ok(config, { generatedAt: new Date(now).toISOString(), snapshotVersion: `production-${productionReads}`,
        components: { workOrderSnapshot: { generalTodayTarget: 1234 }, processMetrics: { rows: [] },
          hourlyTrend: { rows: [] }, defectRanking: { rows: [] }, esdStatus: { available: false } } })
    }
    if (url === '/v1/kbn01/routes') return ok(config, [route])
    if (url.endsWith('/routes')) {
      inspectionRoutesConfig = config
      return new Promise((resolve) => { releaseInspectionRoutes = resolve })
    }
    assert.ok(url.endsWith('/snapshot'))
    return ok(config, { components: { dayWeekStatus: { lines: [
      { sscode: route.sscode, processes: [{ processIndex: 0, processName: 'development', status: '审核OK' }] },
    ] } } })
  }
  inspectionScope = effectScope()
  const inspected = inspectionScope.run(() => useSmtProductionDashboard({
    customer: 'OV', processSection: '包装', line: '33PL5', mode: '正常', date: '2026-10-15',
    routeId: route.routeId, lineBoardVariant: 'GENERAL',
  }))!
  const inspectionStartedAt = now
  await flush()
  assert.equal(productionReads, 1)
  await advance(KBN01_INSPECTION_WAIT_BUDGET_MS)
  assert.equal(inspected.snapshotResponse.value?.snapshotVersion, 'production-1',
    'default-on stalled inspection must release the completed production snapshot in five seconds')
  assert.equal(inspected.snapshotResponse.value?.inspection?.state, 'unavailable')
  for (let poll = 2; poll <= 32; poll++) {
    await advance(SMT_PRODUCTION_REFRESH_INTERVAL)
    assert.equal(productionReads, poll)
    assert.equal(inspected.snapshotResponse.value?.snapshotVersion, `production-${poll}`,
      'completed K01 snapshots continue to publish beyond five minutes with stalled default-on inspection')
  }
  assert.ok(now - inspectionStartedAt >= 5 * 60_000, 'stalled inspection must not stop polling after five minutes')
  releaseInspectionRoutes(ok(inspectionRoutesConfig, [dayRoute]))
  await flush()
  assert.equal(inspected.snapshotResponse.value?.inspection?.state, 'unavailable', 'late inspection cannot rewrite an expired card')
  await advance(SMT_PRODUCTION_REFRESH_INTERVAL)
  assert.equal(inspected.snapshotResponse.value?.snapshotVersion, 'production-33')
  assert.equal(inspected.snapshotResponse.value?.inspection?.state, 'ready', 'a later poll recovers inspection normally')
  inspectionScope.stop()
  await advance(60_000)
  assert.equal(productionReads, 33)
  process.stdout.write('KBN01 sustained polling/ETag/cancellation and default-on stalled-inspection checks passed (development evidence only)\n')
} finally {
  scope.stop()
  inspectionScope?.stop()
  auth.clearAuth()
  Date.now = original.now
  Math.random = original.random
  globalThis.setTimeout = original.setTimeout
  globalThis.clearTimeout = original.clearTimeout
  globalThis.setInterval = original.setInterval
  globalThis.clearInterval = original.clearInterval
  httpClient.defaults.adapter = original.adapter
}
