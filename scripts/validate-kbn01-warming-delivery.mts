import assert from 'node:assert/strict'
import { getEventListeners } from 'node:events'
import { AxiosError, type AxiosResponse, type InternalAxiosRequestConfig } from 'axios'
import { httpClient } from '../src/utils/request.ts'
import { getAuthCacheNamespace } from '../src/security/authCacheSession.ts'
import {
  fetchKbn01Snapshot,
  invalidateKbn01RoutesCache,
  prefetchKbn01Snapshot,
  type FetchKbn01SnapshotOptions,
} from '../src/api/kbn01.ts'

// Deterministic data-module checks: fake time and transport, no browser or network.
type Pending = {
  config: InternalAxiosRequestConfig
  resolve: (response: AxiosResponse) => void
  reject: (error: unknown) => void
  answered: boolean
}
type Timer = { due: number; fire: () => void }
const timers = new Map<number, Timer>()
let timerSequence = 0
let now = Date.parse('2026-10-29T10:00:00+08:00')
let requests: Pending[] = []
let passed = 0
const original = {
  now: Date.now,
  setTimeout: globalThis.setTimeout,
  clearTimeout: globalThis.clearTimeout,
  adapter: httpClient.defaults.adapter,
}
Date.now = () => now
globalThis.setTimeout = ((fire: () => void, delay = 0) => {
  const id = ++timerSequence
  timers.set(id, { due: now + delay, fire })
  return id
}) as unknown as typeof setTimeout
globalThis.clearTimeout = ((id: number) => { timers.delete(id) }) as unknown as typeof clearTimeout
httpClient.defaults.adapter = (config) => new Promise((resolve, reject) => {
  requests.push({ config, resolve, reject, answered: false })
})
const noRetry = { maxWarmupAttempts: 0 }
const retry = { retryRandom: () => 0.5 }
const snapshot = { snapshotVersion: 'current', generatedAt: new Date(now).toISOString() }

async function flush(): Promise<void> {
  for (let i = 0; i < 100; i += 1) await Promise.resolve()
}

async function advance(ms: number): Promise<void> {
  const until = now + ms
  while (true) {
    const next = [...timers].filter(([, timer]) => timer.due <= until)
      .sort((a, b) => a[1].due - b[1].due)[0]
    if (!next) break
    const [id, timer] = next
    now = timer.due
    timers.delete(id)
    timer.fire()
    await flush()
  }
  now = until
  await flush()
}

function respond(index: number, data: unknown = snapshot, status = 200, headers: Record<string, string> = {}): void {
  const request = requests[index]!
  assert.ok(request, `missing request ${index}`)
  assert.equal(request.answered, false)
  assert.equal(request.config.headers.get('Cache-Control'), 'no-cache')
  request.answered = true
  request.resolve({ data, status, statusText: String(status), headers, config: request.config })
}

function fail(index: number, status = 202, retryAfterMs = 2_000, headers: Record<string, string> = {}): void {
  const request = requests[index]!
  assert.ok(request, `missing request ${index}`)
  assert.equal(request.answered, false)
  request.answered = true
  const response = {
    data: { code: status === 202 ? 'DATA_WARMING_UP' : 'DATA_TEMPORARILY_UNAVAILABLE', retryAfterMs },
    status, statusText: String(status), headers, config: request.config,
  }
  request.reject(new AxiosError('Development unavailable response', 'ERR_BAD_RESPONSE', request.config, undefined, response))
}

function read(routeId = 'route-A', options: FetchKbn01SnapshotOptions = retry) {
  let settled = false
  const promise = fetchKbn01Snapshot(routeId, options)
  void promise.then(() => { settled = true }, () => { settled = true })
  return { promise, get settled() { return settled } }
}

function owner(value: string): void {
  localStorage.setItem('mioc-auth-snapshot', JSON.stringify({ token: value, cacheSessionId: value }))
  getAuthCacheNamespace()
}

async function test(name: string, fn: () => Promise<void>): Promise<void> {
  invalidateKbn01RoutesCache()
  requests = []
  assert.equal(timers.size, 0)
  await fn()
  assert.equal(timers.size, 0, 'settled consumers must remove retry timers')
  assert.ok(requests.every((request) => request.answered), 'test must settle every transport read')
  passed += 1
  process.stdout.write(`PASS ${name}\n`)
}

try {
  owner('development-warming-A')
  await test('one concurrent 200 wakes all three warming consumers without another GET', async () => {
    const mainController = new AbortController()
    const projectController = new AbortController()
    const cancelPrefetch = prefetchKbn01Snapshot('route-A')
    const main = read('route-A', { ...retry, signal: mainController.signal })
    const project = read('route-A', { ...retry, maxRetryElapsedMs: 8_000, signal: projectController.signal })
    await flush()
    assert.equal(requests.length, 1, 'prefetch, project and main share their initial request')
    fail(0)
    await flush()
    assert.equal(timers.size, 3)
    await advance(500)
    const concurrent = read('route-A', noRetry)
    await flush()
    assert.equal(requests.length, 2)
    respond(1, snapshot, 200, { etag: '"current"' })
    await flush()
    assert.equal(main.settled, true, 'a concurrent valid response must wake main before its next retry')
    assert.equal(project.settled, true, 'a concurrent valid response must wake project before its next retry')
    const [delivered, projected, validated] = await Promise.all([main.promise, project.promise, concurrent.promise])
    assert.equal(delivered, validated, 'main consumes the exact validated response')
    assert.equal(projected, validated, 'project consumes the exact validated response')
    assert.equal(now, Date.parse('2026-10-29T10:00:00+08:00') + 500, 'delivery does not wait for the retry clock')
    assert.equal(timers.size, 0)
    assert.equal(getEventListeners(mainController.signal, 'abort').length, 0)
    assert.equal(getEventListeners(projectController.signal, 'abort').length, 0)
    cancelPrefetch()
    await advance(10_000)
    assert.equal(requests.length, 2, 'cancelled retry timers cannot issue extra 304 reads')
  })
  await test('a response completed before a new call never bypasses HTTP or its warming result', async () => {
    const earlier = read('route-A', noRetry)
    await flush()
    respond(0, snapshot, 200, { etag: '"earlier"' })
    await earlier.promise
    const later = read()
    await flush()
    assert.equal(requests.length, 2)
    assert.equal(requests[1]!.config.headers.get('If-None-Match'), '"earlier"')
    fail(1)
    await flush()
    assert.equal(later.settled, false, 'earlier payload cannot satisfy a later warming call')
    await advance(2_000)
    assert.equal(requests.length, 3)
    assert.equal(requests[2]!.config.headers.get('If-None-Match'), '"earlier"')
    respond(2, '', 304)
    const result = await later.promise
    assert.equal(result.status, 304)
    assert.deepEqual(result.data, snapshot)
  })
  await test('cancelling one warming caller removes only its timer and listener', async () => {
    const mainController = new AbortController()
    const projectController = new AbortController()
    const main = read('route-A', { ...retry, signal: mainController.signal })
    const project = read('route-A', { ...retry, signal: projectController.signal })
    await flush()
    fail(0)
    await flush()
    assert.equal(timers.size, 2)
    const reason = new Error('development project cancelled')
    const rejected = assert.rejects(project.promise, (error) => error === reason)
    projectController.abort(reason)
    await rejected
    assert.equal(timers.size, 1)
    assert.equal(getEventListeners(projectController.signal, 'abort').length, 0)
    assert.equal(mainController.signal.aborted, false)
    const concurrent = read('route-A', noRetry)
    await flush()
    assert.equal(requests[1]!.config.signal?.aborted, false)
    respond(1)
    assert.equal(await main.promise, await concurrent.promise)
    assert.equal(getEventListeners(mainController.signal, 'abort').length, 0)
    await advance(10_000)
    assert.equal(requests.length, 2)
  })
  await test('the 8s project budget expires without cancelling main or another authorized read', async () => {
    const mainController = new AbortController()
    const projectController = new AbortController()
    const main = read('route-A', { ...retry, signal: mainController.signal })
    const project = read('route-A', { ...retry, maxRetryElapsedMs: 8_000, signal: projectController.signal })
    await flush()
    fail(0, 202, 10_000)
    await flush()
    await advance(7_999)
    assert.equal(project.settled, false)
    const concurrent = read('route-A', noRetry)
    await flush()
    assert.equal(requests.length, 2)
    await advance(1)
    assert.equal((await project.promise).status, 202)
    assert.equal(getEventListeners(projectController.signal, 'abort').length, 0)
    assert.equal(main.settled, false)
    assert.equal(timers.size, 1)
    assert.equal(mainController.signal.aborted, false)
    projectController.abort()
    assert.equal(requests[1]!.config.signal?.aborted, false)
    respond(1)
    assert.equal(await main.promise, await concurrent.promise)
    await advance(10_000)
    assert.equal(requests.length, 2)
  })
  await test('without a success notification Retry-After still controls polling', async () => {
    const waiting = read()
    await flush()
    fail(0, 202, 3_000, { 'Retry-After': '4' })
    await flush()
    await advance(3_999)
    assert.equal(requests.length, 1)
    assert.equal(waiting.settled, false)
    await advance(1)
    assert.equal(requests.length, 2)
    respond(1)
    assert.deepEqual((await waiting.promise).data, snapshot)
  })
  await test('per-consumer attempt limits stop polling and clean expired listeners', async () => {
    const controller = new AbortController()
    const limited = read('route-A', { ...retry, maxWarmupAttempts: 1, signal: controller.signal })
    await flush()
    fail(0)
    await flush()
    await advance(2_000)
    assert.equal(requests.length, 2)
    fail(1)
    assert.equal((await limited.promise).status, 202)
    assert.equal(getEventListeners(controller.signal, 'abort').length, 0)
    const later = read('route-A', noRetry)
    await flush()
    respond(2)
    await later.promise
    await advance(10_000)
    assert.equal(requests.length, 3)
  })
  await test('a different route cannot deliver to a warming caller', async () => {
    const waiting = read()
    await flush()
    fail(0)
    await flush()
    const other = read('route-B', noRetry)
    await flush()
    respond(1, { snapshotVersion: 'B' })
    await other.promise
    assert.equal(waiting.settled, false)
    assert.equal(timers.size, 1)
    const same = read('route-A', noRetry)
    await flush()
    respond(2)
    assert.equal(await waiting.promise, await same.promise)
  })
  await test('force and conditional reads keep separate waiters and transport keys', async () => {
    const normal = read()
    const forced = read('route-A', { ...retry, force: true })
    const suffix = read('route-A:force', noRetry)
    await flush()
    assert.equal(requests.length, 3, 'route suffixes cannot collide with the force flag')
    fail(0)
    fail(1)
    respond(2, { snapshotVersion: 'suffix' })
    await suffix.promise
    await flush()
    assert.equal(timers.size, 2)
    const conditional = read('route-A', noRetry)
    await flush()
    respond(3, snapshot, 200, { etag: '"conditional"' })
    assert.equal(await normal.promise, await conditional.promise)
    assert.equal(forced.settled, false)
    assert.equal(timers.size, 1)
    const unconditional = read('route-A', { ...noRetry, force: true })
    await flush()
    assert.equal(requests[4]!.config.headers.get('If-None-Match'), undefined)
    respond(4, { snapshotVersion: 'forced' })
    assert.equal(await forced.promise, await unconditional.promise)
    assert.equal(requests.length, 5)
  })
  await test('session changes wake and remove old waiters; late old reads cannot notify the new session', async () => {
    const controller = new AbortController()
    const old = read('route-A', { ...retry, signal: controller.signal })
    await flush()
    fail(0)
    await flush()
    const oldRead = read('route-A', noRetry)
    await flush()
    owner('development-warming-B')
    assert.equal((await old.promise).error?.code, 'LOAD_CANCELLED')
    assert.equal(timers.size, 0)
    assert.equal(getEventListeners(controller.signal, 'abort').length, 0)
    assert.equal(requests[1]!.config.signal?.aborted, true)
    const current = read()
    await flush()
    assert.equal(requests[2]!.config.headers.get('If-None-Match'), undefined)
    fail(2)
    await flush()
    respond(1, { snapshotVersion: 'old' }, 200, { etag: '"old"' })
    assert.equal((await oldRead.promise).data, null)
    assert.equal(current.settled, false)
    assert.equal(timers.size, 1)
    const validated = read('route-A', noRetry)
    await flush()
    assert.equal(requests[3]!.config.headers.get('If-None-Match'), undefined)
    respond(3)
    assert.equal(await current.promise, await validated.promise)
  })
  await test('explicit epoch invalidation also removes active retry waits', async () => {
    const old = read()
    await flush()
    fail(0)
    await flush()
    invalidateKbn01RoutesCache()
    assert.equal((await old.promise).error?.code, 'LOAD_CANCELLED')
    assert.equal(timers.size, 0)
    const current = read('route-A', noRetry)
    await flush()
    respond(1)
    await current.promise
  })
  await test('errors, cache-miss 304 and null payloads do not wake a warming caller', async () => {
    const waiting = read()
    await flush()
    fail(0)
    await flush()
    const cacheMiss = read('route-A', noRetry)
    await flush()
    respond(1, '', 304)
    assert.equal((await cacheMiss.promise).error?.code, 'CACHE_MISS')
    const unavailable = read('route-A', noRetry)
    await flush()
    fail(2, 503)
    assert.equal((await unavailable.promise).status, 503)
    const empty = read('route-A', noRetry)
    await flush()
    respond(3, null)
    assert.equal((await empty.promise).data, null)
    assert.equal(waiting.settled, false)
    assert.equal(timers.size, 1)
    const valid = read('route-A', noRetry)
    await flush()
    respond(4)
    assert.equal(await waiting.promise, await valid.promise)
    assert.equal(requests.length, 5)
  })
  await test('cancelling the last warming caller removes its timer before a later independent read', async () => {
    const controller = new AbortController()
    const old = read('route-A', { ...retry, signal: controller.signal })
    await flush()
    fail(0)
    await flush()
    const rejected = assert.rejects(old.promise, /cancelled/)
    controller.abort(new Error('development cancelled'))
    await rejected
    assert.equal(timers.size, 0)
    assert.equal(getEventListeners(controller.signal, 'abort').length, 0)
    const later = read('route-A', noRetry)
    await flush()
    respond(1)
    await later.promise
    await advance(10_000)
    assert.equal(requests.length, 2)
  })
  process.stdout.write(`${passed} KBN01 warming-delivery development checks passed; cold real-data latency is separate\n`)
} finally {
  invalidateKbn01RoutesCache()
  timers.clear()
  Date.now = original.now
  globalThis.setTimeout = original.setTimeout
  globalThis.clearTimeout = original.clearTimeout
  httpClient.defaults.adapter = original.adapter
}
