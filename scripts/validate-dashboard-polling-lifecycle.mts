import assert from 'node:assert/strict'
import { AxiosError, type InternalAxiosRequestConfig } from 'axios'
import { createRenderer, defineComponent, h, KeepAlive, nextTick, ref } from 'vue'
import { createPinia, setActivePinia } from 'pinia'
import { useDashboardSnapshot } from '../src/hooks/useDashboardSnapshot.ts'
import { useDashboardSnapshotDisplay } from '../src/composables/useDashboardSnapshotDisplay.ts'
import { useSmtProductionDashboard } from '../src/hooks/useSmtProductionDashboard.ts'
import { normalizeDashboardSnapshotQuery } from '../src/api/dashboardSnapshotScope.ts'
import type { DashboardSnapshotResult } from '../src/api/dashboardSnapshots.ts'
import { httpClient } from '../src/utils/request.ts'
import { useAuthStore } from '../src/store/auth.ts'

// Mount real Vue lifecycle hooks with a lightweight renderer and a virtual clock.
// All HTTP responses below are synthetic; no backend or database is contacted.
const previous = {
  now: Date.now, random: Math.random, document: Object.getOwnPropertyDescriptor(globalThis, 'document'),
  setTimeout, clearTimeout, setInterval, clearInterval, adapter: httpClient.defaults.adapter,
}
const doc = Object.assign(new EventTarget(), { hidden: false, visibilityState: 'visible' })
Object.defineProperty(globalThis, 'document', { value: doc, configurable: true })
let now = 100_000
let sequence = 0
const timers = new Map<number, { due: number; callback: () => void; interval?: number }>()
Date.now = () => now
Math.random = () => 0.5
const fakeTimeout = (callback: () => void, delay = 0) => {
  const id = ++sequence
  timers.set(id, { due: now + delay, callback })
  return id
}
globalThis.setTimeout = fakeTimeout as unknown as typeof setTimeout
globalThis.clearTimeout = ((id: number) => { timers.delete(id) }) as unknown as typeof clearTimeout
globalThis.setInterval = ((callback: () => void, delay: number) => {
  const id = fakeTimeout(callback, delay)
  timers.get(id)!.interval = delay
  return id
}) as unknown as typeof setInterval
globalThis.clearInterval = globalThis.clearTimeout
const flush = async () => { for (let i = 0; i < 100; i++) await Promise.resolve(); await nextTick() }
async function advance(ms: number) {
  const end = now + ms
  while (true) {
    const entry = [...timers].filter(([, timer]) => timer.due <= end).sort((a, b) => a[1].due - b[1].due)[0]
    if (!entry) break
    const [id, timer] = entry
    now = timer.due
    if (timer.interval) timer.due += timer.interval
    else timers.delete(id)
    timer.callback()
    await flush()
  }
  now = end
  await flush()
}
function visibility(hidden: boolean) {
  doc.hidden = hidden
  doc.visibilityState = hidden ? 'hidden' : 'visible'
  doc.dispatchEvent(new Event('visibilitychange'))
}
type Node = { parent: Node | null; children: Node[] }
const node = (): Node => ({ parent: null, children: [] })
const renderer = createRenderer<Node, Node>({
  patchProp() {}, createElement: node, createText: node, createComment: node,
  setText() {}, setElementText() {}, parentNode: n => n.parent, nextSibling: () => null,
  insert(n, parent, anchor) {
    if (n.parent) n.parent.children.splice(n.parent.children.indexOf(n), 1)
    n.parent = parent
    const index = anchor ? parent.children.indexOf(anchor) : -1
    if (index < 0) parent.children.push(n)
    else parent.children.splice(index, 0, n)
  },
  remove(n) {
    if (n.parent) n.parent.children.splice(n.parent.children.indexOf(n), 1)
    n.parent = null
  },
})
const disposers: Array<() => void> = []
let passed = 0
function mount<T>(setup: () => T, keepAlive = false) {
  let api!: T
  const active = ref(true)
  const component = defineComponent({ setup() { api = setup(); return () => h('div') } })
  const app = renderer.createApp(keepAlive
    ? defineComponent({ setup: () => () => h(KeepAlive, null, { default: () => active.value ? h(component) : null }) })
    : component)
  app.mount(node())
  const dispose = () => app.unmount()
  disposers.push(dispose)
  return { api, active, dispose }
}
async function test(name: string, run: () => Promise<void>) {
  try { await run(); passed += 1; process.stdout.write(`PASS ${name}\n`) }
  finally {
    for (const dispose of disposers.splice(0)) dispose()
    await flush()
    visibility(false)
    assert.equal(timers.size, 0, 'unmount must release every timer')
  }
}
type Row = { id: string }
const success = (): DashboardSnapshotResult<Row> => ({ status: 200, data: { id: 'cached' }, error: null })
const warming = (): DashboardSnapshotResult<Row> => ({
  status: 503, data: null, error: { code: 'DATA_WARMING_UP', message: 'warming', status: 503, retryAfterMs: 2000 },
})
const failure = (status: number, retryAfterMs?: number): DashboardSnapshotResult<Row> => ({
  status, data: null, error: { code: 'REQUEST_FAILED', message: 'failed', status, retryAfterMs },
})
const smtQuery = { customer: 'OV', processSection: '包装', line: '33PL5', mode: '正常', date: '2026-10-16',
  routeId: 'polling-lifecycle', lineBoardVariant: 'GENERAL', showDeploymentPoint: false }
function smtSuccess(config: InternalAxiosRequestConfig) {
  return { config, status: 200, statusText: '200', headers: {}, data: {
    generatedAt: new Date(now).toISOString(), snapshotVersion: 'test', components: {
      workOrderSnapshot: { generalTodayTarget: 1234 }, processMetrics: { rows: [] },
      hourlyTrend: { rows: [] }, defectRanking: { rows: [] }, esdStatus: { available: false },
    },
  } }
}
function rejectHttp(config: InternalAxiosRequestConfig, status: number, code = 'REQUEST_FAILED', retryAfterMs?: number): never {
  throw new AxiosError('synthetic failure', String(status), config, undefined, {
    config, status, statusText: String(status), headers: {}, data: { code, message: code, retryAfterMs },
  })
}
setActivePinia(createPinia())
const auth = useAuthStore()
auth.setToken('synthetic-polling-session')
try {
  for (const [name, staleSlaMs] of [['default', undefined], ['material deduction', 120_000]] as const) {
    await test(`${name} stale snapshot bypasses every 60 seconds and rearms after fresh data`, async () => {
      const requests: boolean[] = []
      let sourceUpdatedAt = now
      const { api } = mount(() => useDashboardSnapshot(async options => {
        requests.push(options?.bypassCache === true)
        return { status: 200, data: { sourceUpdatedAt: new Date(sourceUpdatedAt).toISOString() }, error: null }
      }, {
        enabled: true,
        refreshMs: 1_000_000,
        staleSlaMs,
        getSourceUpdatedAt: data => data.sourceUpdatedAt,
      }))
      const threshold = staleSlaMs ?? 240_000
      await flush()
      await advance(threshold)
      assert.equal(api.stale.value, false)
      assert.deepEqual(requests, [false], 'do not bypass before the age threshold')
      await advance(1000)
      assert.equal(api.stale.value, true)
      assert.deepEqual(requests, [false, true], 'crossing the threshold issues an unconditional request')
      await advance(10_000)
      assert.deepEqual(requests, [false, true], 'stale responses must not trigger an immediate refresh loop')
      await advance(49_000)
      assert.deepEqual(requests, [false, true], 'cooldown prevents early duplicate bypasses')
      await advance(1000)
      assert.deepEqual(requests, [false, true, true], 'persistent staleness triggers another bypass at 60 seconds')
      sourceUpdatedAt = now
      await api.refresh()
      await flush()
      assert.equal(api.stale.value, false)
      await advance(threshold + 1000)
      assert.deepEqual(requests, [false, true, true, false, true], 'fresh data rearms the next stale transition')
    })
  }
  await test('source header fallback controls staleness and hidden pages pause polling', async () => {
    const requests: boolean[] = []
    const sourceUpdatedAt = new Date(now).toISOString()
    const { api } = mount(() => useDashboardSnapshot(async options => {
      requests.push(options?.bypassCache === true)
      return { ...success(), sourceUpdatedAt }
    }, { enabled: true, staleSlaMs: 1000, refreshMs: 1_000_000 }))
    await flush()
    assert.equal(api.lastUpdatedAt.value, sourceUpdatedAt)
    visibility(true)
    await advance(121_000)
    assert.equal(api.stale.value, true)
    assert.deepEqual(requests, [false], 'hidden pages pause both normal polling and stale bypass')
    visibility(false)
    await flush()
    assert.deepEqual(requests, [false, true], 'foreground resume issues one immediate unconditional refresh')
    await advance(2000)
    assert.deepEqual(requests, [false, true, true], 'foreground stale clock resumes the bypass cycle')
    api.cancel()
    const afterCancel = requests.length
    await advance(61_000)
    assert.equal(requests.length, afterCancel, 'cancel stops the persistent stale bypass cycle')
  })
  await test('KBN-05 display inherits its 300-attempt transport budget through 90 seconds', async () => {
    let calls = 0
    const { api } = mount(() => {
      const snapshot = useDashboardSnapshot(async () => { calls++; return warming() }, {
        enabled: true, maxWarmingRetries: 300, maxRetryElapsedMs: 600_000,
      })
      return { snapshot, display: useDashboardSnapshotDisplay(snapshot, { enabled: true, hasRows: () => false }) }
    })
    await flush(); await advance(90_000)
    assert.equal(calls, 46)
    assert.equal(api.display.phase.value, 'warming')
    assert.equal(api.display.status.value.showRetry, true)
  })
  await test('warming stays silent after retry-budget exhaustion and retry resets it', async () => {
    const { api } = mount(() => {
      const snapshot = useDashboardSnapshot(async () => warming(), { enabled: true, maxRetryElapsedMs: 3000 })
      return { snapshot, display: useDashboardSnapshotDisplay(snapshot, { enabled: true, hasRows: () => false }) }
    })
    await flush(); await advance(3000)
    assert.equal(api.display.phase.value, 'warming')
    assert.equal(api.display.showBanner.value, false)
    api.display.retryLoading(); await flush()
    assert.equal(api.snapshot.warmingRetryCount.value, 1)
    assert.equal(api.display.phase.value, 'warming')
  })
  await test('failed refresh keeps the old payload visible with a failure banner', async () => {
    let calls = 0
    const { api } = mount(() => {
      const snapshot = useDashboardSnapshot(async () => ++calls === 2 ? failure(500) : success(), { enabled: true })
      return { snapshot, display: useDashboardSnapshotDisplay(snapshot, { enabled: true, hasRows: () => true }) }
    })
    await flush(); await advance(10_000)
    assert.equal(api.display.phase.value, 'error')
    assert.equal(api.display.showMainContent.value, true)
    assert.equal(api.display.showBanner.value, true)
    assert.equal(api.display.status.value.title, '刷新失败')
    assert.equal(api.snapshot.data.value?.id, 'cached')
    await advance(9_999)
    assert.equal(calls, 2)
    await advance(1)
    assert.equal(calls, 3)
    assert.equal(api.display.phase.value, 'ready')
    assert.equal(api.display.showBanner.value, false)
  })
  await test('terminal HTTP failures stop automatic polls, including foreground resume', async () => {
    for (const status of [400, 401, 403, 405]) {
      let calls = 0
      const hook = mount(() => useDashboardSnapshot(async () => { calls++; return failure(status) }, { enabled: true }))
      await flush(); await advance(30_000)
      visibility(true); visibility(false); await flush()
      assert.equal(calls, 1, `status ${status}`)
      await hook.api.retry(); assert.equal(calls, 2, 'explicit retry remains available')
      hook.dispose(); disposers.pop()
    }
  })
  await test('route publication errors resume after five minutes and preserve recovery', async () => {
    for (const status of [404, 422]) {
      let calls = 0
      const hook = mount(() => useDashboardSnapshot(async () => ++calls === 1 ? failure(status) : success(), { enabled: true }))
      await flush(); await advance(299_999)
      assert.equal(calls, 1, `status ${status}: cooldown must not poll early`)
      await advance(1)
      assert.equal(calls, 2)
      assert.equal(hook.api.data.value?.id, 'cached')
      assert.equal(hook.api.error.value, null)
      hook.dispose(); disposers.pop()
    }
  })
  await test('foreground resumes route publication errors and stop cancels their cooldown', async () => {
    for (const status of [404, 422]) {
      let calls = 0
      const hook = mount(() => useDashboardSnapshot(async () => { calls++; return failure(status) }, { enabled: true }))
      await flush(); await advance(30_000)
      assert.equal(calls, 1)
      visibility(true); visibility(false); await flush()
      assert.equal(calls, 2, 'foreground resumes a route publication failure immediately')
      hook.api.stop()
      await advance(300_000)
      assert.equal(calls, 2, 'stop must cancel both the normal timer and the route cooldown')
      hook.dispose(); disposers.pop()
    }
  })
  await test('all server errors retain the snapshot and use increasing retry delays', async () => {
    for (const status of [500, 501, 502, 503, 504, 599]) {
      let calls = 0
      const hook = mount(() => useDashboardSnapshot(async () => { calls++; return failure(status) }, { enabled: true }))
      await flush(); await advance(9_999); assert.equal(calls, 1, `status ${status}`)
      await advance(1); assert.equal(calls, 2)
      await advance(19_999); assert.equal(calls, 2)
      await advance(1); assert.equal(calls, 3)
      hook.dispose(); disposers.pop()
    }
  })
  await test('code-less 503 honors server delay and repeated transient failures back off', async () => {
    let calls = 0
    const hook = mount(() => useDashboardSnapshot(async () => { calls++; return failure(503, 60_000) }, { enabled: true }))
    await flush(); await advance(59_999); assert.equal(calls, 1)
    await advance(1); assert.equal(calls, 2)
    hook.dispose(); disposers.pop()
    calls = 0
    mount(() => useDashboardSnapshot(async () => { calls++; return failure(503) }, { enabled: true }))
    await flush(); await advance(10_000); assert.equal(calls, 2)
    await advance(19_999); assert.equal(calls, 2)
    await advance(1); assert.equal(calls, 3)
    await advance(29_999); assert.equal(calls, 3)
    await advance(1); assert.equal(calls, 4)
  })
  await test('hidden initial mount defers the first request until visible', async () => {
    visibility(true)
    let calls = 0
    mount(() => useDashboardSnapshot(async () => { calls++; return failure(503, 60_000) }, { enabled: true }))
    await flush(); assert.equal(calls, 0, 'hidden mount must not start polling')
    visibility(false); await flush(); assert.equal(calls, 1, 'foreground resume issues the first request')
    await advance(59_999); assert.equal(calls, 1)
    await advance(1); assert.equal(calls, 2)
  })
  await test('reordered query parameters preserve the same snapshot and request count', async () => {
    const query = ref<Record<string, string>>({ routeId: 'A', projectCode: 'P1' })
    let calls = 0
    const { api } = mount(() => useDashboardSnapshot(async () => { calls++; return success() }, {
      enabled: true, scopeKey: () => JSON.stringify(normalizeDashboardSnapshotQuery(query.value)),
    }))
    await flush()
    query.value = { projectCode: 'P1', routeId: 'A' }; await flush()
    assert.equal(api.data.value?.id, 'cached'); assert.equal(calls, 1)
    query.value = { projectCode: 'P2', routeId: 'A' }; await flush()
    assert.equal(calls, 2)
  })
  await test('KBN-01 pauses while hidden and resumes immediately on foreground', async () => {
    let calls = 0
    httpClient.defaults.adapter = async config => { calls++; return smtSuccess(config) }
    const hook = mount(() => useSmtProductionDashboard(smtQuery), true)
    await flush(); assert.equal(calls, 1)
    visibility(true); await advance(30_000); assert.equal(calls, 1, 'hidden SMT dashboard pauses polling')
    visibility(false); await flush(); assert.equal(calls, 2)
    await advance(10_000); assert.equal(calls, 3)
    hook.active.value = false; await flush()
    visibility(true); visibility(false); await advance(30_000); assert.equal(calls, 3)
    hook.active.value = true; await flush(); assert.equal(calls, 4)
  })
  await test('KBN-01 cold warmup pauses while hidden and completes after foreground resume', async () => {
    let calls = 0
    const started = now
    httpClient.defaults.adapter = async config => {
      calls++
      if (now - started < 90_000) rejectHttp(config, 503, 'DATA_WARMING_UP', 2000)
      return smtSuccess(config)
    }
    const hook = mount(() => useSmtProductionDashboard({ ...smtQuery, routeId: 'cold-route' }))
    await flush(); await advance(60_000)
    assert.equal(calls, 31)
    visibility(true); await advance(20_000)
    assert.equal(calls, 31, 'hidden pause aborts the in-flight warmup retry loop')
    visibility(false); await flush()
    const resumedAt = calls
    await advance(12_000)
    assert.ok(calls > resumedAt, 'foreground resume restarts warmup polling')
    assert.equal(hook.api.snapshotResponse.value?.snapshotVersion, 'test')
  })
  await test('KBN-01 retains terminal HTTP error metadata and stops polling', async () => {
    let calls = 0
    httpClient.defaults.adapter = async config => { calls++; rejectHttp(config, 403) }
    const { api } = mount(() => useSmtProductionDashboard({ ...smtQuery, routeId: 'forbidden-route' }))
    await flush(); await advance(60_000)
    visibility(true); visibility(false); await flush()
    assert.equal(calls, 1)
    assert.equal(api.error.value?.snapshotError?.status, 403)
  })
  process.stdout.write(`Polling lifecycle regression tests ${passed}/${passed} passed (synthetic HTTP only)\n`)
} finally {
  for (const dispose of disposers.splice(0)) dispose()
  auth.clearAuth()
  Date.now = previous.now; Math.random = previous.random
  globalThis.setTimeout = previous.setTimeout; globalThis.clearTimeout = previous.clearTimeout
  globalThis.setInterval = previous.setInterval; globalThis.clearInterval = previous.clearInterval
  httpClient.defaults.adapter = previous.adapter
  if (previous.document) Object.defineProperty(globalThis, 'document', previous.document)
  else Reflect.deleteProperty(globalThis, 'document')
}
