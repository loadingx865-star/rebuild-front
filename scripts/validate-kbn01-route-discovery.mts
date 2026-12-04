import assert from 'node:assert/strict'
import { AxiosError, type AxiosResponse, type InternalAxiosRequestConfig } from 'axios'
import { httpClient } from '../src/utils/request.ts'
import { getAuthCacheNamespace } from '../src/security/authCacheSession.ts'
import { fetchKbn01Routes, invalidateKbn01RoutesCache, prefetchKbn01Routes } from '../src/api/kbn01.ts'
import { fetchKbn01Bases, clearKbn01CascadeDiscoveryCache } from '../src/api/kbn01CascadeDiscovery.ts'
import { resolveKbn01Route } from '../src/api/kbn01RouteResolve.ts'
import { resolveKbn01SnapshotFromFilter } from '../src/api/kbn01SnapshotQuery.ts'
import { normalizeSmtProductionQuery } from '../src/api/smtProduction.ts'

// Synthetic HTTP only: exercise the production cache, resolver and cancellation paths.
type Pending = { config: InternalAxiosRequestConfig; resolve: (value: AxiosResponse) => void; reject: (error: unknown) => void }
const pending: Pending[] = []
const originalAdapter = httpClient.defaults.adapter
const originalNow = Date.now
let now = originalNow()
Date.now = () => now
httpClient.defaults.adapter = config => new Promise((resolve, reject) => pending.push({ config, resolve, reject }))
const flush = async () => { for (let i = 0; i < 100; i++) await Promise.resolve() }
const take = async () => {
  await flush()
  assert.equal(pending.length, 1, 'expected exactly one HTTP request')
  return pending.shift()!
}
function answer(item: Pending, data: unknown, status = 200, headers: Record<string, string> = {}) {
  const response = { config: item.config, data, status, statusText: String(status), headers }
  if (status >= 400) item.reject(new AxiosError('synthetic HTTP failure', 'ERR_BAD_RESPONSE', item.config, undefined, response))
  else item.resolve(response)
}
function owner(id: string) {
  localStorage.setItem('mioc-auth-snapshot', JSON.stringify({ token: id, cacheSessionId: id }))
  getAuthCacheNamespace()
}
const route = { routeId: 'discovered-route', factoryCode: 'HZ', bigsscode: 'LCT_MES3HZB', paramAlias: '33PL5', segcode: 'PK', sscode: '33PL5', kanbanType: 'BZ', esdApplicable: false }
const query = normalizeSmtProductionQuery({ customer: 'OV', processSection: '包装', line: '33PL5', mode: '正常', base: '惠州', department: 'LCT_MES3HZB', workshop: 'PK' })
let passed = 0
let failed = 0
async function test(name: string, run: () => Promise<void>) {
  try { await run(); passed++; console.log(`PASS ${name}`) }
  catch (error) { failed++; console.error(`FAIL ${name}:`, error instanceof Error ? error.message : error) }
  finally {
    for (const item of pending.splice(0)) answer(item, [], 200)
    invalidateKbn01RoutesCache(); clearKbn01CascadeDiscoveryCache(); await flush()
  }
}
try {
  owner('route-discovery-A')
  await test('ETag revalidation renews the cache and keeps the new validator', async () => {
    const first = fetchKbn01Routes({ force: true })
    const initial = await take()
    assert.equal(initial.config.headers.get('Cache-Control'), 'no-cache')
    answer(initial, [route], 200, { etag: 'v1' }); await first
    now += 86_400_001
    const revalidated = fetchKbn01Routes()
    const conditional = await take()
    assert.equal(conditional.config.headers.get('If-None-Match'), 'v1')
    answer(conditional, null, 304, { etag: 'v2' })
    const result = await revalidated
    assert.equal(result.data?.[0]?.routeId, route.routeId)
    assert.equal(result.etag, 'v2')
    await fetchKbn01Routes(); await flush()
    assert.equal(pending.length, 0, '304 renews freshness without another request')
  })
  await test('late 304 cannot return a newer session cache to the old caller', async () => {
    owner('old-route-owner')
    const first = fetchKbn01Routes({ force: true }); answer(await take(), [route], 200, { etag: 'old' }); await first
    const obsolete = fetchKbn01Routes({ force: true }); const oldRequest = await take()
    owner('new-route-owner')
    const current = fetchKbn01Routes({ force: true })
    answer(await take(), [{ ...route, routeId: 'private-new-route' }]); await current
    answer(oldRequest, null, 304)
    assert.equal((await obsolete).data, null)
  })
  await test('uncached 304 retries once without a validator', async () => {
    const result = fetchKbn01Routes({ force: true })
    answer(await take(), null, 304)
    const retry = await take(); assert.equal(retry.config.headers.get('If-None-Match'), undefined)
    answer(retry, [route]); assert.equal((await result).data?.length, 1)
  })
  await test('scoped slices keep their own URL, cache data and ETag', async () => {
    const full = fetchKbn01Routes({ force: true })
    const fullRequest = await take()
    assert.equal(fullRequest.config.url, '/v1/kbn01/routes', 'full catalog URL must stay unchanged')
    answer(fullRequest, [route], 200, { etag: 'full-1' })
    await full

    const slice = fetchKbn01Routes({ force: true, bigsscode: ' dep5 ', fields: ['sscode', 'routeId'] })
    const sliceRequest = await take()
    const sliceUrl = new URL(sliceRequest.config.url!, 'http://synthetic.test')
    assert.equal(sliceUrl.pathname, '/v1/kbn01/routes')
    assert.equal(sliceUrl.searchParams.get('bigsscode'), 'dep5')
    assert.equal(sliceUrl.searchParams.get('fields'), 'routeId,sscode')
    assert.equal(sliceRequest.config.headers.get('If-None-Match'), undefined)
    const dep5 = { ...route, routeId: 'dep5-route', bigsscode: 'dep5' }
    answer(sliceRequest, [dep5], 200, { etag: 'slice-1' })
    assert.equal((await slice).data?.[0]?.bigsscode, 'dep5')

    now += 86_400_001
    const revalidated = fetchKbn01Routes({ bigsscode: 'dep5', fields: ['routeId', 'sscode'] })
    const conditional = await take()
    assert.equal(conditional.config.headers.get('If-None-Match'), 'slice-1', 'slice ETag is not shared with the full catalog')
    answer(conditional, null, 304, { etag: 'slice-2' })
    const result = await revalidated
    assert.equal(result.data?.[0]?.routeId, 'dep5-route', '304 serves the slice copy, not the full catalog')
    assert.equal(result.etag, 'slice-2')
  })
  await test('login prefetch without a scope sends no full-catalog request', async () => {
    prefetchKbn01Routes()
    await flush()
    assert.equal(pending.length, 0, 'no-argument prefetch must be a no-op')
  })
  await test('prefetch with a scope only requests that slice', async () => {
    prefetchKbn01Routes('dep5')
    const request = await take()
    const url = new URL(request.config.url!, 'http://synthetic.test')
    assert.equal(url.pathname, '/v1/kbn01/routes')
    assert.equal(url.searchParams.get('bigsscode'), 'dep5')
    answer(request, [route])
    await flush()
  })
  await test('one routes consumer can cancel while another receives the shared result', async () => {
    const controller = new AbortController()
    const cancelled = fetchKbn01Routes({ force: true, signal: controller.signal })
    const request = await take(); const active = fetchKbn01Routes({ force: true })
    controller.abort(); assert.equal((await cancelled).error?.code, 'LOAD_CANCELLED')
    assert.equal(request.config.signal?.aborted, false)
    answer(request, [route]); assert.equal((await active).data?.length, 1)
  })
  await test('one cascade consumer cannot abort another consumer transport', async () => {
    const controller = new AbortController()
    const cancelled = fetchKbn01Bases({ signal: controller.signal })
    const request = await take(); const active = fetchKbn01Bases()
    controller.abort(); assert.equal((await cancelled).error?.code, 'LOAD_CANCELLED')
    const transportCancelled = request.config.signal?.aborted
    answer(request, [{ base: 'HZ', label: '惠州' }])
    const result = await active
    assert.equal(transportCancelled, false)
    assert.equal(result.data?.[0]?.base, 'HZ')
  })
  await test('session changes abort cascade requests and discard their results', async () => {
    const old = fetchKbn01Bases(); const request = await take()
    owner('cascade-session-next')
    assert.equal(request.config.signal?.aborted, true)
    answer(request, [{ base: 'obsolete', label: 'obsolete' }])
    assert.equal((await old).error?.code, 'LOAD_CANCELLED')
  })
  await test('pre-aborted cascade consumers never use cache or start HTTP requests', async () => {
    const controller = new AbortController(); controller.abort()
    const result = await fetchKbn01Bases({ signal: controller.signal }); await flush()
    const count = pending.length
    for (const item of pending.splice(0)) answer(item, [])
    assert.equal(result.error?.code, 'LOAD_CANCELLED'); assert.equal(count, 0)
  })
  await test('resolver preserves dimensions and server metadata without downloading routes', async () => {
    const result = resolveKbn01SnapshotFromFilter(query)
    const resolveRequest = await take()
    const url = new URL(resolveRequest.config.url!, 'http://synthetic.test')
    assert.equal(url.pathname, '/v1/kbn01/routes/resolve')
    assert.equal(url.searchParams.get('sscode'), '33PL5'); assert.equal(url.searchParams.get('segcode'), 'PK')
    assert.equal(url.searchParams.get('bigsscode'), 'LCT_MES3HZB'); assert.equal(url.searchParams.get('kanbanType'), 'BZ')
    answer(resolveRequest, { route: { ...route, segDesc: '目标车间' } })
    const snapshot = await take(); assert.match(snapshot.config.url!, /\/snapshots\/discovered-route$/)
    answer(snapshot, { generatedAt: new Date().toISOString(), components: {} })
    assert.equal((await result).route.segDesc, '目标车间')
  })
  await test('structured no-route, ambiguity, authorization and warming responses never fall back', async () => {
    for (const [code, status] of [['NO_ROUTE', 404], ['AMBIGUOUS_ROUTE', 409], ['NOT_AUTHORIZED', 403], ['SCOPE_NOT_READY', 503]] as const) {
      const result = resolveKbn01SnapshotFromFilter(query)
      const rejected = assert.rejects(result, (error: any) => error.routeResolveCode === code)
      answer(await take(), { code, message: `${code} matchCount=2` }, status)
      await rejected; await flush(); assert.equal(pending.length, 0)
    }
    const result = resolveKbn01Route(query)
    answer(await take(), { code: 'OTHER_STRUCTURED_FAILURE' }, 404)
    assert.notEqual((await result).notDeployed, true, 'only an unstructured 404 indicates a missing endpoint')
  })
  await test('a missing resolver falls back to legacy list matching and snapshot fetch', async () => {
    const result = resolveKbn01SnapshotFromFilter(query)
    answer(await take(), {}, 404)
    const routes = await take(); assert.equal(routes.config.url, '/v1/kbn01/routes')
    answer(routes, [route])
    answer(await take(), { generatedAt: new Date().toISOString(), components: {} })
    assert.equal((await result).route.routeId, route.routeId)
  })
  await test('explicit route IDs bypass both discovery requests', async () => {
    const result = resolveKbn01SnapshotFromFilter({ ...query, routeId: 'explicit-route' })
    const snapshot = await take(); assert.match(snapshot.config.url!, /\/snapshots\/explicit-route$/)
    answer(snapshot, { components: {} }); assert.equal((await result).route.routeId, 'explicit-route')
  })
} finally {
  httpClient.defaults.adapter = originalAdapter; Date.now = originalNow
}
console.log(`KBN01 route discovery regression ${passed}/${passed + failed} passed (synthetic HTTP only)`)
if (failed) process.exitCode = 1
