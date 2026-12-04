import assert from 'node:assert/strict'
import { createRenderer, defineComponent, h, nextTick } from 'vue'
import { createPinia, setActivePinia } from 'pinia'
import { httpClient } from '../src/utils/request.ts'
import { useAuthStore } from '../src/store/auth.ts'
import {
  clearDashboardSnapshotCache,
  fetchDashboardSnapshot,
} from '../src/api/dashboardSnapshots.ts'
import { useDashboardSnapshot } from '../src/hooks/useDashboardSnapshot.ts'
import {
  classifyRequestPriority,
  createRequestScheduler,
} from '../src/utils/requestScheduler.ts'
import {
  idlePollDelayMs,
  jitterDelayMs,
  resolvePollDelayMs,
  transientFailureDelayMs,
} from '../src/utils/dashboardPollingPolicy.ts'
import {
  getRequestMetricsSnapshot,
  resetRequestMetrics,
} from '../src/utils/requestDiagnostics.ts'

// Synthetic HTTP/time only: no browser, backend, database or Redis is contacted.
const original = {
  now: Date.now,
  random: Math.random,
  document: Object.getOwnPropertyDescriptor(globalThis, 'document'),
  addEventListener: Object.getOwnPropertyDescriptor(globalThis, 'addEventListener'),
  removeEventListener: Object.getOwnPropertyDescriptor(globalThis, 'removeEventListener'),
  setTimeout: globalThis.setTimeout,
  clearTimeout: globalThis.clearTimeout,
  setInterval: globalThis.setInterval,
  clearInterval: globalThis.clearInterval,
  adapter: httpClient.defaults.adapter,
}

let checks = 0
function check(name: string): void {
  checks += 1
  process.stdout.write(`PASS ${name}\n`)
}
function equal<T>(actual: T, expected: T, message?: string): void {
  assert.deepEqual(actual, expected, message)
}

// --- Pure polling policy -------------------------------------------------
equal(jitterDelayMs(10_000, () => 0), 9_000, 'jitter lower bound is -10%')
equal(jitterDelayMs(10_000, () => 0.5), 10_000, 'jitter midpoint is the base interval')
equal(jitterDelayMs(10_000, () => 1), 11_000, 'jitter upper bound is +10%')
equal(jitterDelayMs(10_000, () => 0, 0.5), 5_000, 'jitter ratio is configurable and clamped')
check('poll jitter is symmetric, bounded and configurable')

equal(idlePollDelayMs(0), 0)
equal(idlePollDelayMs(9 * 60_000), 0)
equal(idlePollDelayMs(10 * 60_000), 30_000)
equal(idlePollDelayMs(30 * 60_000), 60_000)
check('idle degradation steps are 0 / 30s / 60s at 10 / 30 minutes')

const unchangedDecision = resolvePollDelayMs({
  baseMs: 10_000,
  unchangedDelayMs: 30_000,
  idleDelayMs: 60_000,
  random: () => 0.5,
})
equal(unchangedDecision.delayMs, 60_000)
equal(unchangedDecision.reason, 'idle')
const retryAfterDecision = resolvePollDelayMs({
  baseMs: 10_000,
  minimumMs: 90_000,
  random: () => 1,
})
equal(retryAfterDecision.delayMs, 90_000, 'server Retry-After is a lower bound, never shortened by jitter')
equal(retryAfterDecision.reason, 'retry-after')
const hiddenDecision = resolvePollDelayMs({ baseMs: 10_000, hidden: true })
equal(hiddenDecision.paused, true)
equal(hiddenDecision.delayMs, 0)
check('poll delay takes the max cadence, honors Retry-After and pauses hidden pages')

equal(transientFailureDelayMs(1, 10_000, 60_000, undefined, () => 0.5), 10_000)
equal(transientFailureDelayMs(2, 10_000, 60_000, undefined, () => 0.5), 20_000)
equal(transientFailureDelayMs(10, 10_000, 60_000, undefined, () => 0.5), 60_000)
equal(transientFailureDelayMs(1, 10_000, 60_000, 90_000, () => 0.5), 90_000)
check('transient errors use capped exponential backoff plus server minimum')

// --- Request scheduler ---------------------------------------------------
equal(classifyRequestPriority('/v1/dashboards/KBN/routes/R1/snapshot'), 'critical')
equal(classifyRequestPriority('/v1/kbn01/snapshots/R1'), 'critical')
equal(classifyRequestPriority('/v1/dashboards/KBN/routes'), 'normal')
equal(classifyRequestPriority('/v1/dashboards/KBN/routes/R1/details?page=1'), 'normal')
equal(classifyRequestPriority('/v1/dashboards/KBN/factories/HZ/workshops'), 'low')
equal(classifyRequestPriority('/v1/auth/token'), null)
equal(classifyRequestPriority('/v1/admin/dashboards'), null)
check('request priority classifies snapshots/routes/filters and bypasses auth/admin')

async function flush(): Promise<void> {
  for (let index = 0; index < 20; index += 1) await Promise.resolve()
}

const scheduler = createRequestScheduler({ maxConcurrent: 2, maxLowConcurrent: 1 })
const slots: Array<{ name: string; release: () => void }> = []
const acquire = async (name: string, url: string): Promise<void> => {
  const slot = await scheduler.acquire(url)
  slots.push({ name, release: slot.release })
}
const pendingAcquire = (name: string, url: string): Promise<void> => acquire(name, url)
const slotNames = () => slots.map((slot) => slot.name)
const p1 = pendingAcquire('critical-1', '/v1/dashboards/KBN/routes/R1/snapshot')
const p2 = pendingAcquire('low-1', '/v1/dashboards/KBN/factories/HZ/workshops')
const p3 = pendingAcquire('low-2', '/v1/dashboards/KBN/factories/HZ/lines')
await flush()
equal(slotNames(), ['critical-1', 'low-1'], 'low-priority concurrency is capped')
equal(scheduler.stats().queued, 1)
slots.find((slot) => slot.name === 'low-1')!.release()
await p1; await p2; await p3
await flush()
equal(slotNames(), ['critical-1', 'low-1', 'low-2'], 'released slot admits the queued low request')
slots.find((slot) => slot.name === 'critical-1')!.release()
slots.find((slot) => slot.name === 'low-2')!.release()
await flush()
equal(scheduler.stats().active, 0)
check('scheduler caps total/low concurrency and drains FIFO')

const priorityScheduler = createRequestScheduler({ maxConcurrent: 1, maxLowConcurrent: 1 })
const order: string[] = []
const first = priorityScheduler.acquire('/v1/dashboards/KBN/routes').then((slot) => {
  order.push('normal')
  return slot
})
const low = priorityScheduler.acquire('/v1/dashboards/KBN/factories').then((slot) => {
  order.push('low')
  return slot
})
const critical = priorityScheduler.acquire('/v1/dashboards/KBN/routes/R1/snapshot').then((slot) => {
  order.push('critical')
  return slot
})
await flush()
equal(order, ['normal'])
;(await first).release()
await flush()
equal(order, ['normal', 'critical'], 'critical snapshot jumps ahead of queued low filters')
;(await critical).release()
await flush()
equal(order, ['normal', 'critical', 'low'])
;(await low).release()
check('scheduler prioritizes critical snapshots over filter directories')

const abortScheduler = createRequestScheduler({ maxConcurrent: 1, maxLowConcurrent: 1 })
const held = await abortScheduler.acquire('/v1/dashboards/KBN/routes/R1/snapshot')
const controller = new AbortController()
const aborted = abortScheduler.acquire('/v1/dashboards/KBN/routes', controller.signal)
controller.abort()
await assert.rejects(aborted, (error: { code?: string }) => error.code === 'ERR_CANCELED')
equal(abortScheduler.stats().queued, 0)
held.release()
check('aborting a queued request leaves the queue and never takes a slot')

// --- Shared snapshot request / ETag / metrics ---------------------------
setActivePinia(createPinia())
const auth = useAuthStore()
auth.setToken('adaptive-polling-session')
clearDashboardSnapshotCache()
resetRequestMetrics()

type PendingRequest = {
  config: { headers?: { get?: (name: string) => unknown }; signal?: AbortSignal }
  resolve: (value: unknown) => void
  reject: (reason: unknown) => void
}
const pending: PendingRequest[] = []
httpClient.defaults.adapter = (config) => new Promise((resolve, reject) => {
  pending.push({ config, resolve, reject })
})
function resolveNext(data: unknown, status = 200, headers: Record<string, string> = {}): void {
  const request = pending.shift()
  assert.ok(request, 'expected a pending request')
  request.resolve({ data, status, statusText: String(status), headers, config: request.config })
}
const headerValue = (request: PendingRequest, name: string): unknown => {
  const headers = request.config.headers
  const getter = headers?.get
  return typeof getter === 'function' ? getter.call(headers, name) : undefined
}

const signalA = new AbortController()
const signalB = new AbortController()
const sharedA = fetchDashboardSnapshot('ADAPTIVE_TEST', 'shared', { signal: signalA.signal })
const sharedB = fetchDashboardSnapshot('ADAPTIVE_TEST', 'shared', { signal: signalB.signal })
await flush()
equal(pending.length, 1, 'two signal-bearing consumers share one transport request')
signalA.abort()
await flush()
equal((await sharedA).error?.code, 'LOAD_CANCELLED')
equal(pending[0]?.config.signal?.aborted, false, 'one consumer abort leaves the shared transport alive')
resolveNext({ value: 1 }, 200, { etag: '"shared-v1"' })
equal((await sharedB).data?.value, 1)
check('snapshot in-flight dedup is shared across signal-bearing consumers')

const etagFirst = fetchDashboardSnapshot('ADAPTIVE_TEST', 'etag')
await flush()
resolveNext({ value: 2 }, 200, { etag: '"etag-v1"' })
const firstResult = await etagFirst
equal(firstResult.etag, '"etag-v1"')
const etagSecond = fetchDashboardSnapshot('ADAPTIVE_TEST', 'etag')
await flush()
equal(headerValue(pending[0]!, 'If-None-Match'), '"etag-v1"')
resolveNext(null, 304)
const secondResult = await etagSecond
equal(secondResult.notModified, true)
equal(secondResult.data, firstResult.data, '304 reuses the cached object without a new payload')
check('snapshot ETag sends If-None-Match and reuses the cached payload on 304')

const metrics = getRequestMetricsSnapshot()
assert.ok(
  metrics.some((metric) => metric.key === '/v1/dashboards/:dashboard/routes/:route/snapshot'
    && metric.count >= 2 && metric.notModified >= 1),
  `expected normalized snapshot metrics, got ${JSON.stringify(metrics)}`,
)
check('request diagnostics expose normalized count/304 metrics without payloads')

// --- Hook: hidden pause / resume and jitter interval --------------------
const fakeTimers = new Map<number, { due: number; callback: () => void; interval?: number }>()
let sequence = 0
let now = 100_000
let calls = 0
const doc = Object.assign(new EventTarget(), { hidden: false, visibilityState: 'visible' })
Object.defineProperty(globalThis, 'document', { value: doc, configurable: true })
const windowEvents = new EventTarget()
Object.defineProperty(globalThis, 'addEventListener', { value: windowEvents.addEventListener.bind(windowEvents), configurable: true })
Object.defineProperty(globalThis, 'removeEventListener', { value: windowEvents.removeEventListener.bind(windowEvents), configurable: true })
Date.now = () => now
Math.random = () => 0.5
globalThis.setTimeout = ((callback: () => void, delay = 0) => {
  const id = ++sequence
  fakeTimers.set(id, { due: now + delay, callback })
  return id
}) as unknown as typeof setTimeout
globalThis.clearTimeout = ((id: number) => { fakeTimers.delete(id) }) as unknown as typeof clearTimeout
globalThis.setInterval = ((callback: () => void, delay: number) => {
  const id = ++sequence
  fakeTimers.set(id, { due: now + delay, callback, interval: delay })
  return id
}) as unknown as typeof setInterval
globalThis.clearInterval = globalThis.clearTimeout

async function advance(ms: number): Promise<void> {
  const until = now + ms
  while (true) {
    const next = [...fakeTimers.entries()]
      .filter(([, timer]) => timer.due <= until)
      .sort((left, right) => left[1].due - right[1].due)[0]
    if (!next) break
    const [id, timer] = next
    now = timer.due
    if (timer.interval) timer.due += timer.interval
    else fakeTimers.delete(id)
    timer.callback()
    await flush()
    await nextTick()
  }
  now = until
  await flush()
}
function setHidden(hidden: boolean): void {
  doc.hidden = hidden
  doc.visibilityState = hidden ? 'hidden' : 'visible'
  doc.dispatchEvent(new Event('visibilitychange'))
}

type Node = { parent: Node | null; children: Node[] }
const emptyNode = (): Node => ({ parent: null, children: [] })
const renderer = createRenderer<Node, Node>({
  patchProp() {}, createElement: emptyNode, createText: emptyNode, createComment: emptyNode,
  setText() {}, setElementText() {}, parentNode: (node) => node.parent, nextSibling: () => null,
  insert(node, parent, anchor) {
    if (node.parent) node.parent.children.splice(node.parent.children.indexOf(node), 1)
    node.parent = parent
    const index = anchor ? parent.children.indexOf(anchor) : -1
    if (index < 0) parent.children.push(node)
    else parent.children.splice(index, 0, node)
  },
  remove(node) {
    if (node.parent) node.parent.children.splice(node.parent.children.indexOf(node), 1)
    node.parent = null
  },
})

let hookApi!: ReturnType<typeof useDashboardSnapshot<{ value: number }>>
const component = defineComponent({
  setup() {
    hookApi = useDashboardSnapshot(
      async () => {
        calls += 1
        return { status: 200, data: { value: calls }, error: null }
      },
      { enabled: true, pollRandom: () => 0 },
    )
    return () => h('div')
  },
})
const app = renderer.createApp(component)
app.mount(emptyNode())
await flush()
equal(calls, 1)
equal(hookApi.pollIntervalMs.value, 9_000, 'poll jitter lowers the 10s cadence to 9s for random=0')
setHidden(true)
await flush()
equal(hookApi.pollReason.value, 'paused')
await advance(60_000)
equal(calls, 1, 'hidden pages do not poll')
setHidden(false)
await flush()
equal(calls, 2, 'becoming visible issues one immediate refresh')
equal(hookApi.pollIntervalMs.value, 9_000)
await advance(9_000)
equal(calls, 3, 'visible cadence resumes after the immediate refresh')
app.unmount()
equal(fakeTimers.size, 0, 'unmount releases poll and clock timers')
check('snapshot hook pauses while hidden, resumes immediately and keeps jittered cadence')

// A 304 may advance the source-time header without changing the cached body or ETag.
clearDashboardSnapshotCache()
type SourceTimedSnapshot = {
  sourceUpdatedAt: string
  items: unknown[]
  warningMessages: string[]
}
let sourceTimeApi!: ReturnType<typeof useDashboardSnapshot<SourceTimedSnapshot>>
let sourceTimeCalls = 0
const sourceTimeApp = renderer.createApp(defineComponent({
  setup() {
    sourceTimeApi = useDashboardSnapshot(
      (options) => {
        sourceTimeCalls += 1
        return fetchDashboardSnapshot<SourceTimedSnapshot>('ADAPTIVE_TEST', 'source-time', options)
      },
      {
        enabled: true,
        getSourceUpdatedAt: (data) => data.sourceUpdatedAt,
        staleSlaMs: 120_000,
        pollRandom: () => 0.5,
      },
    )
    return () => h('div')
  },
}))
sourceTimeApp.mount(emptyNode())
await flush()
const bodySourceTime = new Date(now).toISOString()
const sourceTimePayload: SourceTimedSnapshot = {
  sourceUpdatedAt: bodySourceTime,
  items: [],
  warningMessages: ['缺少标工'],
}
resolveNext(sourceTimePayload, 200, {
  etag: '"source-time-v1"',
  'X-Kanban-Source-Updated-At': new Date(now + 5_000).toISOString(),
})
await flush()
equal(sourceTimeApi.lastUpdatedAt.value, bodySourceTime, '200 keeps the mapped body time ahead of the header')
const cachedSourceTimeData = sourceTimeApi.data.value
check('snapshot hook preserves body source-time priority for 200')

await advance(10_000)
equal(sourceTimeCalls, 2)
equal(headerValue(pending[0]!, 'If-None-Match'), '"source-time-v1"')
const refreshedSourceTime = new Date(now).toISOString()
resolveNext(null, 304, {
  etag: '"source-time-v1"',
  'X-Kanban-Source-Updated-At': refreshedSourceTime,
})
await flush()
assert.equal(sourceTimeApi.data.value, cachedSourceTimeData, '304 retains the cached empty details and warning')
equal(sourceTimePayload.sourceUpdatedAt, bodySourceTime, 'header revalidation does not mutate the cached payload')
equal(sourceTimeApi.lastUpdatedAt.value, refreshedSourceTime, '304 advances source time from its header despite the old body time')
equal(sourceTimeApi.pollIntervalMs.value, 10_000)
check('304 advances hook source time while reusing the same content and ETag')

await advance(10_000)
equal(sourceTimeCalls, 3, 'polling continues after a 304 source-time update')
resolveNext(null, 304)
await flush()
equal(sourceTimeApi.lastUpdatedAt.value, bodySourceTime, '304 without a source-time header falls back to the body accessor')
await advance(10_000)
equal(sourceTimeCalls, 4, 'polling also continues when 304 omits the source-time header')
resolveNext(null, 304, { 'X-Kanban-Source-Updated-At': new Date(now).toISOString() })
await flush()
sourceTimeApp.unmount()
equal(pending.length, 0)
equal(fakeTimers.size, 0)
check('304 without a source-time header falls back and leaves polling active')

// reset diagnostics and restore globals
resetRequestMetrics()
auth.clearAuth()
Date.now = original.now
Math.random = original.random
globalThis.setTimeout = original.setTimeout
globalThis.clearTimeout = original.clearTimeout
globalThis.setInterval = original.setInterval
globalThis.clearInterval = original.clearInterval
httpClient.defaults.adapter = original.adapter
if (original.document) Object.defineProperty(globalThis, 'document', original.document)
else Reflect.deleteProperty(globalThis, 'document')
if (original.addEventListener) Object.defineProperty(globalThis, 'addEventListener', original.addEventListener)
else Reflect.deleteProperty(globalThis, 'addEventListener')
if (original.removeEventListener) Object.defineProperty(globalThis, 'removeEventListener', original.removeEventListener)
else Reflect.deleteProperty(globalThis, 'removeEventListener')

process.stdout.write(`Adaptive polling/concurrency/dedup checks ${checks}/${checks} passed (synthetic HTTP only)\n`)
