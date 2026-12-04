import assert from 'node:assert/strict'
import { AxiosError, type AxiosResponse, type InternalAxiosRequestConfig } from 'axios'
import { httpClient } from '../src/utils/request.ts'
import { getAuthCacheNamespace } from '../src/security/authCacheSession.ts'
import { clearKbn01PortalCatalog, loadKbn01PortalCascadeOptions, loadRestoredKbn01PortalCascadeOptions } from '../src/api/kbn01PortalFilters.ts'
import { fetchKbn01Snapshot, invalidateKbn01RoutesCache, prefetchKbn01Snapshot } from '../src/api/kbn01.ts'

type Pending = {
  config: InternalAxiosRequestConfig
  resolve: (response: AxiosResponse) => void
  reject: (error: unknown) => void
}
let requests: Pending[] = []
const originalAdapter = httpClient.defaults.adapter
const originalNow = Date.now
let now = originalNow()
Date.now = () => now
httpClient.defaults.adapter = (config) => new Promise((resolve, reject) => requests.push({ config, resolve, reject }))
const query = { department: 'account-A', majorLine: 'big-line-A', workshop: 'Workshop A' }
const bigLines = [{ paramCode: 'A', paramAlias: 'big-line-A' }]
const workshops = [{ segcode: 'SEG-A', segdesc: 'Workshop A' }]
const lines = [{ sscode: 'LINE-A' }]
const completeCatalog = {
  bigLines,
  workshopsByAlias: [{ paramAlias: 'big-line-A', options: workshops }],
  linesBySegcode: [{ paramAlias: 'big-line-A', segcode: 'SEG-A', options: lines }],
}
const emptyCatalog = { bigLines: [], workshopsByAlias: [], linesBySegcode: [] }
const noRetry = { maxWarmupAttempts: 0 }
let passed = 0

async function until(predicate: () => boolean): Promise<void> {
  for (let i = 0; i < 100; i += 1) {
    if (predicate()) return
    await new Promise((resolve) => setTimeout(resolve, 0))
  }
  assert.fail('request did not reach the transport')
}

function respond(request: Pending, data: unknown, status = 200, headers: Record<string, string> = {}): void {
  request.resolve({ data, status, statusText: String(status), headers, config: request.config })
}

function fail(request: Pending, status = 503): void {
  const response = { data: { code: 'DATA_TEMPORARILY_UNAVAILABLE' }, status, statusText: 'Unavailable', headers: {}, config: request.config }
  request.reject(new AxiosError('Unavailable', 'ERR_BAD_RESPONSE', request.config, undefined, response))
}

function owner(value: string): void {
  localStorage.setItem('mioc-auth-snapshot', JSON.stringify({ token: value, cacheSessionId: value }))
  getAuthCacheNamespace()
}

function reset(): void {
  clearKbn01PortalCatalog()
  invalidateKbn01RoutesCache()
  requests = []
}

async function test(name: string, fn: () => Promise<void>): Promise<void> {
  reset()
  await fn()
  passed += 1
  console.log(`PASS ${name}`)
}

try {
  owner('development-session-A')
  await test('concurrent selector reads share one request, including empty lists', async () => {
    const a = loadKbn01PortalCascadeOptions('department', query, [])
    const b = loadKbn01PortalCascadeOptions('department', query, [])
    await until(() => requests.length === 1)
    respond(requests[0]!, emptyCatalog)
    assert.deepEqual(await a, await b)
    await loadKbn01PortalCascadeOptions('department', query, [])
    assert.equal(requests.length, 1)
  })
  await test('all restored cascade levels share one complete directory request', async () => {
    const restored = loadRestoredKbn01PortalCascadeOptions(query, [])
    await until(() => requests.length === 1)
    assert.ok(requests[0]!.config.url?.endsWith('/filter-catalog'))
    respond(requests[0]!, completeCatalog)
    const result = await restored
    assert.deepEqual(result.options, { majorLines: ['big-line-A'], workshops: ['Workshop A'], lines: ['LINE-A'] })
    assert.deepEqual(result.failures, [])
    await loadRestoredKbn01PortalCascadeOptions(query, [])
    assert.equal(requests.length, 1)
  })
  await test('older backends fall back only on catalog 404 and still share legacy workshop reads', async () => {
    const restored = loadRestoredKbn01PortalCascadeOptions(query, [])
    await until(() => requests.length === 1)
    fail(requests[0]!, 404)
    await until(() => requests.length === 3)
    assert.equal(requests.filter((r) => r.config.url?.endsWith('/workshops')).length, 1)
    respond(requests.find((r) => r.config.url?.endsWith('/workshops'))!, workshops)
    await until(() => requests.length === 4)
    respond(requests.find((r) => r.config.url?.endsWith('/lines'))!, lines)
    respond(requests.find((r) => r.config.url?.endsWith('/big-lines'))!, bigLines)
    const result = await restored
    assert.deepEqual(result.options, { majorLines: ['big-line-A'], workshops: ['Workshop A'], lines: ['LINE-A'] })
    assert.deepEqual(result.failures, [])
  })
  await test('missing restoration parents do not issue descendant requests', async () => {
    const restored = loadRestoredKbn01PortalCascadeOptions({ department: 'account-A', workshop: 'Workshop A' }, [])
    await until(() => requests.length === 1)
    respond(requests[0]!, completeCatalog)
    await restored
    assert.equal(requests.length, 1)
  })
  await test('failed selectors remain retryable', async () => {
    const a = loadKbn01PortalCascadeOptions('department', query, [])
    await until(() => requests.length === 1)
    fail(requests[0]!)
    await assert.rejects(a)
    const b = loadKbn01PortalCascadeOptions('department', query, [])
    await until(() => requests.length === 2)
    respond(requests[1]!, completeCatalog)
    assert.deepEqual((await b).majorLines, ['big-line-A'])
  })
  await test('cache reads do not extend the original selector expiry', async () => {
    const a = loadKbn01PortalCascadeOptions('department', query, [])
    await until(() => requests.length === 1)
    respond(requests[0]!, completeCatalog)
    await a
    now += 119_000
    await loadKbn01PortalCascadeOptions('department', query, [])
    assert.equal(requests.length, 1)
    now += 1_000
    const b = loadKbn01PortalCascadeOptions('department', query, [])
    await until(() => requests.length === 2)
    respond(requests[1]!, emptyCatalog)
    assert.deepEqual((await b).majorLines, [])
  })
  await test('late selector responses cannot populate the next session', async () => {
    const a = loadKbn01PortalCascadeOptions('department', query, [])
    const rejected = assert.rejects(a)
    await until(() => requests.length === 1)
    owner('development-session-B')
    const b = loadKbn01PortalCascadeOptions('department', query, [])
    await until(() => requests.length === 2)
    respond(requests[0]!, completeCatalog)
    await rejected
    respond(requests[1]!, emptyCatalog)
    assert.deepEqual((await b).majorLines, [])
  })
  await test('incomplete catalog is rejected and remains retryable without hiding the error', async () => {
    const a = loadKbn01PortalCascadeOptions('department', query, [])
    await until(() => requests.length === 1)
    respond(requests[0]!, { ...completeCatalog, linesBySegcode: [] })
    await assert.rejects(a)
    assert.equal(requests.length, 1)
    const b = loadKbn01PortalCascadeOptions('department', query, [])
    await until(() => requests.length === 2)
    respond(requests[1]!, completeCatalog)
    assert.deepEqual((await b).majorLines, ['big-line-A'])
  })
  await test('valid null database fields and empty groups retain the complete directory shape', async () => {
    const a = loadKbn01PortalCascadeOptions('department', query, [])
    await until(() => requests.length === 1)
    respond(requests[0]!, {
      bigLines: [{ paramCode: null, paramAlias: null }, { paramCode: '', paramAlias: '' }],
      workshopsByAlias: [{ paramAlias: '', options: [{ segcode: null, segdesc: null }] }],
      linesBySegcode: [],
    })
    assert.deepEqual((await a).majorLines, [])
    assert.equal(requests.length, 1)
  })
  await test('prefetch and formal snapshot loading share one request; cancelling prefetch preserves the reader', async () => {
    const cancel = prefetchKbn01Snapshot('route-A')
    await until(() => requests.length === 1)
    const actual = fetchKbn01Snapshot('route-A', noRetry)
    await new Promise((resolve) => setTimeout(resolve, 0))
    cancel()
    assert.equal(requests[0]!.config.signal?.aborted, false)
    assert.equal(requests.length, 1)
    respond(requests[0]!, { marker: 'current' }, 200, { etag: '"version-A"' })
    assert.deepEqual((await actual).data, { marker: 'current' })
  })
  await test('completed snapshot reads still check the server ETag', async () => {
    const a = fetchKbn01Snapshot('route-A', noRetry)
    const b = fetchKbn01Snapshot('route-A', noRetry)
    await until(() => requests.length === 1)
    assert.equal(requests[0]!.config.headers.get('Cache-Control'), 'no-cache')
    respond(requests[0]!, { marker: 'current' }, 200, { etag: '"version-A"' })
    await Promise.all([a, b])
    const c = fetchKbn01Snapshot('route-A', noRetry)
    await until(() => requests.length === 2)
    assert.equal(requests[1]!.config.headers.get('Cache-Control'), 'no-cache')
    assert.equal(requests[1]!.config.headers.get('If-None-Match'), '"version-A"')
    respond(requests[1]!, '', 304)
    const result = await c
    assert.equal(result.status, 304)
    assert.deepEqual(result.data, { marker: 'current' })
  })
  await test('last-reader cancellation releases the request without deleting a newer read', async () => {
    const controller = new AbortController()
    const a = fetchKbn01Snapshot('route-A', { ...noRetry, signal: controller.signal })
    await until(() => requests.length === 1)
    controller.abort()
    assert.equal((await a).error?.code, 'LOAD_CANCELLED')
    assert.equal(requests[0]!.config.signal?.aborted, true)
    const b = fetchKbn01Snapshot('route-A', noRetry)
    await until(() => requests.length === 2)
    respond(requests[0]!, { marker: 'cancelled' })
    respond(requests[1]!, { marker: 'new' })
    assert.deepEqual((await b).data, { marker: 'new' })
  })
  await test('different snapshot routes remain independent', async () => {
    const a = fetchKbn01Snapshot('route-A', noRetry)
    const b = fetchKbn01Snapshot('route-B', noRetry)
    await until(() => requests.length === 2)
    respond(requests[0]!, { marker: 'A' })
    respond(requests[1]!, { marker: 'B' })
    assert.notDeepEqual((await a).data, (await b).data)
  })
  await test('session changes cancel old snapshots and discard their ETags', async () => {
    const a = fetchKbn01Snapshot('route-A', noRetry)
    await until(() => requests.length === 1)
    owner('development-session-C')
    const b = fetchKbn01Snapshot('route-A', noRetry)
    await until(() => requests.length === 2)
    respond(requests[0]!, { marker: 'old' }, 200, { etag: '"old"' })
    assert.equal((await a).data, null)
    assert.equal(requests[1]!.config.headers.get('If-None-Match'), undefined)
    respond(requests[1]!, { marker: 'new' })
    assert.deepEqual((await b).data, { marker: 'new' })
  })
  await test('failed snapshot sharing is cleared for the next read', async () => {
    const a = fetchKbn01Snapshot('route-A', noRetry)
    const b = fetchKbn01Snapshot('route-A', noRetry)
    await until(() => requests.length === 1)
    fail(requests[0]!)
    assert.equal((await a).status, 503)
    assert.equal((await b).status, 503)
    const c = fetchKbn01Snapshot('route-A', noRetry)
    await until(() => requests.length === 2)
    respond(requests[1]!, { marker: 'recovered' })
    assert.deepEqual((await c).data, { marker: 'recovered' })
  })
  console.log(`${passed} KBN01 request-sharing development checks passed`)
} finally {
  reset()
  httpClient.defaults.adapter = originalAdapter
  Date.now = originalNow
}
