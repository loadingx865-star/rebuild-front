import assert from 'node:assert/strict'
import { AxiosError, CanceledError, type AxiosResponse, type InternalAxiosRequestConfig } from 'axios'
import { httpClient } from '../src/api/http.ts'
import { getAuthCacheNamespace } from '../src/security/authCacheSession.ts'
import { fetchWorkOrderWipSegmentsWithRetry, workOrderSegmentErrorHint } from '../src/api/kbn02WorkOrderSegments.ts'
import { resolveWorkOrderRouteId } from '../src/api/kbn02WorkOrderPortalFilters.ts'

type Pending = { config: InternalAxiosRequestConfig; respond: (data: unknown, status?: number, headers?: Record<string, string>) => void; fail: (status: number, data: unknown) => void }
const pending: Pending[] = []
const originalAdapter = httpClient.defaults.adapter
const originalNow = Date.now
const originalSetTimeout = globalThis.setTimeout
const originalClearTimeout = globalThis.clearTimeout
let now = 0
let sequence = 0
const timers = new Map<number, { due: number; callback: () => void }>()
Date.now = () => now
globalThis.setTimeout = ((callback: () => void, delay = 0) => {
  const id = ++sequence
  timers.set(id, { due: now + delay, callback })
  return id
}) as unknown as typeof setTimeout
globalThis.clearTimeout = ((id: number) => timers.delete(Number(id))) as unknown as typeof clearTimeout
httpClient.defaults.adapter = (config) => new Promise((resolve, reject) => {
  const abort = () => reject(new CanceledError('cancelled', config))
  config.signal?.addEventListener?.('abort', abort)
  pending.push({
    config,
    respond(data, status = 200, headers = {}) {
      config.signal?.removeEventListener?.('abort', abort)
      resolve({ data, status, statusText: String(status), headers, config })
    },
    fail(status, data) {
      config.signal?.removeEventListener?.('abort', abort)
      const response: AxiosResponse = { data, status, statusText: String(status), headers: {}, config }
      reject(new AxiosError('request failed', 'ERR_BAD_RESPONSE', config, undefined, response))
    },
  })
})
async function flush(): Promise<void> { for (let i = 0; i < 30; i++) await Promise.resolve() }
async function take(): Promise<Pending> {
  await flush()
  assert.equal(pending.length, 1, 'exactly one selected-directory request')
  return pending.shift()!
}
async function advance(ms: number): Promise<void> {
  const target = now + ms
  while (true) {
    const next = [...timers.entries()].filter(([, timer]) => timer.due <= target).sort((a, b) => a[1].due - b[1].due)[0]
    if (!next) break
    now = next[1].due
    timers.delete(next[0])
    next[1].callback()
    await flush()
  }
  now = target
  await flush()
}
function owner(id: string): void {
  localStorage.setItem('mioc-auth-snapshot', JSON.stringify({ cacheSessionId: id }))
  getAuthCacheNamespace()
}
try {
  const reportedRoutes = [
    { routeId: 'KBN02_oracle-nc-xm-mesncmistb', factoryCode: 'oracle-nc-xm-mesncmistb', sourceSystemCode: 'MES_ORACLE_NC_XM' },
    { routeId: 'KBN02_LCT_MES3HZB', factoryCode: 'LCT_MES3HZB', sourceSystemCode: 'MES_ORACLE_HZ_PU3L_MESZB' },
  ]
  assert.equal(resolveWorkOrderRouteId(reportedRoutes, { base: '南昌', department: '南昌-制造-制造三部' }), reportedRoutes[0]!.routeId)
  assert.equal(resolveWorkOrderRouteId(reportedRoutes, { base: '惠州', department: '惠州-制造-制造一部【三期】' }), reportedRoutes[1]!.routeId)
  owner('segment-scope-A')
  const warming = fetchWorkOrderWipSegmentsWithRetry('selected-route', { maxElapsedMs: 10_000 })
  ;(await take()).respond({ code: 'DATA_WARMING_UP', retryAfterMillis: 2000 }, 202, { 'retry-after': '3' })
  await flush()
  await advance(2999)
  assert.equal(pending.length, 0, 'must respect the larger Retry-After header')
  await advance(1)
  ;(await take()).respond([])
  assert.deepEqual(await warming, [], 'complete empty directory is a successful result')
  assert.equal(timers.size, 0)

  const unavailable = fetchWorkOrderWipSegmentsWithRetry('selected-route')
  const unavailableCheck = assert.rejects(unavailable, (error: { status?: number }) => error.status === 503 && workOrderSegmentErrorHint(error) === '服务暂不可用，请重试')
  ;(await take()).fail(503, { code: 'DATA_TEMPORARILY_UNAVAILABLE', message: 'service unavailable' })
  await unavailableCheck
  assert.equal(pending.length, 0, 'actual service failure does not become a warmup polling loop')

  const budget = fetchWorkOrderWipSegmentsWithRetry('selected-route', { maxElapsedMs: 1000 })
  const budgetCheck = assert.rejects(budget, (error: { code?: string }) => error.code === 'DATA_WARMING_UP' && workOrderSegmentErrorHint(error) === '数据准备中，请稍后重试')
  ;(await take()).respond({ code: 'DATA_WARMING_UP', retryAfterMillis: 5000 }, 202)
  await flush()
  await advance(1000)
  await budgetCheck
  assert.equal(pending.length, 0, 'budget expiry must not retry before the server permits it')
  assert.equal(timers.size, 0)

  const controller = new AbortController()
  const cancelled = fetchWorkOrderWipSegmentsWithRetry('selected-route', { signal: controller.signal })
  const cancelledCheck = assert.rejects(cancelled, (error: { code?: string }) => error.code === 'LOAD_CANCELLED')
  ;(await take()).respond({ code: 'DATA_WARMING_UP' }, 202)
  await flush()
  controller.abort()
  await cancelledCheck
  assert.equal(timers.size, 0, 'cancelling warmup removes both retry and budget timers')
  assert.equal(pending.length, 0)

  const oldScope = fetchWorkOrderWipSegmentsWithRetry('selected-route')
  const scopeCheck = assert.rejects(oldScope, (error: { code?: string }) => error.code === 'LOAD_CANCELLED')
  const oldRequest = await take()
  owner('segment-scope-B')
  await scopeCheck
  assert.equal(oldRequest.config.signal?.aborted, true, 'session change aborts the underlying transport')
  const newScope = fetchWorkOrderWipSegmentsWithRetry('selected-route')
  ;(await take()).respond([{ segCode: 'CHECK', segName: 'check' }])
  assert.equal((await newScope).length, 1, 'cancelled/failed responses must not satisfy the next request')
  assert.equal(timers.size, 0)
  assert.deepEqual(await fetchWorkOrderWipSegmentsWithRetry('  '), [])
  assert.equal(pending.length, 0)
  console.log('KBN-02 directory retry: Retry-After, bounded warmup, empty success, service failure and session/transport cancellation passed')
} finally {
  httpClient.defaults.adapter = originalAdapter
  Date.now = originalNow
  globalThis.setTimeout = originalSetTimeout
  globalThis.clearTimeout = originalClearTimeout
}
