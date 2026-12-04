import assert from 'node:assert/strict'
import { AxiosError, type AxiosResponse, type InternalAxiosRequestConfig } from 'axios'
import { httpClient } from '../src/api/http.ts'
import { fetchDashboardDirectory, clearDashboardDirectoryCache } from '../src/api/dashboardDirectory.ts'
import { requestFilterOptionList } from '../src/api/filterOptionRequest.ts'
import { getAuthCacheNamespace } from '../src/security/authCacheSession.ts'
import {
  clearFilterSyncStatus,
  dashboardCodeForFilterUrl,
  getFilterSyncStatus,
  isFilterSyncing,
  normalizeFilterStatusUrl,
  readFilterSyncStatus,
  shouldCacheFilterResult,
} from '../src/api/filterSyncStatus.ts'

type Pending = { config: InternalAxiosRequestConfig; resolve: (r: AxiosResponse) => void; reject: (e: unknown) => void }
const pending: Pending[] = []
httpClient.defaults.adapter = (config) => new Promise((resolve, reject) => pending.push({ config, resolve, reject }))
let checks = 0
function check(name: string): void { checks += 1; console.log(`PASS ${name}`) }
async function tick(): Promise<void> { await new Promise((resolve) => setTimeout(resolve, 0)) }
async function take(count = 1): Promise<Pending[]> {
  for (let i = 0; i < 50 && pending.length < count; i++) await tick()
  assert.equal(pending.length, count, 'unexpected request fanout')
  return pending.splice(0)
}
function respond(p: Pending, data: unknown, status = 200, headers: Record<string, string> = {}): void {
  p.resolve({ data, status, statusText: String(status), config: p.config, headers })
}
function owner(id: string): void {
  localStorage.setItem('mioc-auth-snapshot', JSON.stringify({ token: id, cacheSessionId: id }))
  getAuthCacheNamespace()
}

try {
  owner('filter-sync-owner')

  // 1. Header parsing is case-insensitive and tolerant of AxiosHeaders#get.
  assert.deepEqual(readFilterSyncStatus({ 'X-Kanban-Filter-State': 'syncing', 'X-Kanban-Filter-Synced-At': '2026-10-22T07:00:00Z' }, 1_000), {
    state: 'SYNCING', syncedAt: '2026-10-22T07:00:00Z', updatedAt: 1_000,
  })
  assert.deepEqual(readFilterSyncStatus({
    get(name: string) { return name.toLowerCase() === 'x-kanban-filter-state' ? 'FRESH' : null },
  }, 1_000), { state: 'FRESH', syncedAt: null, updatedAt: 1_000 })
  assert.equal(readFilterSyncStatus({ 'x-kanban-filter-state': 'UNKNOWN' }), null)
  check('filter-state headers parse FRESH/STALE/SYNCING case-insensitively')

  // 2. Dashboard code extraction (dashboard routes and KBN-01).
  assert.equal(dashboardCodeForFilterUrl('/v1/dashboards/BOARD_TEST_STATUS_MONITOR/factories/X/big-lines'), 'BOARD_TEST_STATUS_MONITOR')
  assert.equal(dashboardCodeForFilterUrl('/api/v1/kbn01/factories/X/big-lines'), 'LINE_DASHBOARD_GENERAL')
  check('filter-state URL maps to its dashboard code')

  // 3. Empty SYNCING directory is returned but never cached, so the demand sync can fill it.
  clearDashboardDirectoryCache()
  clearFilterSyncStatus()
  const syncingUrl = '/v1/dashboards/BOARD_TEST_STATUS_MONITOR/factories/LCT_MESSMT/big-lines'
  const syncing = fetchDashboardDirectory(syncingUrl)
  respond((await take())[0]!, [], 200, { 'x-kanban-filter-state': 'SYNCING' })
  assert.deepEqual(await syncing, [])
  assert.equal(isFilterSyncing(syncingUrl), true)
  const retried = fetchDashboardDirectory(syncingUrl)
  respond((await take())[0]!, [{ paramCode: 'BL1', paramAlias: '制造一部' }], 200, {
    'x-kanban-filter-state': 'FRESH',
    'x-kanban-filter-synced-at': '2026-10-22T07:30:00Z',
  })
  assert.deepEqual(await retried, [{ paramCode: 'BL1', paramAlias: '制造一部' }])
  check('SYNCING empty directory is not cached and the next request sees FRESH data')

  // 3b. Two parameter groups of the same path keep independent states.
  clearFilterSyncStatus()
  const groupA = '/v1/dashboards/BOARD_TEST_STATUS_MONITOR/factories/X/big-lines?paramGroupCode=A&factory=F'
  const groupB = '/v1/dashboards/BOARD_TEST_STATUS_MONITOR/factories/X/big-lines?factory=F&paramGroupCode=B'
  const groupARequest = fetchDashboardDirectory(groupA)
  respond((await take())[0]!, [], 200, { 'x-kanban-filter-state': 'SYNCING' })
  await groupARequest
  const groupBRequest = fetchDashboardDirectory(groupB)
  respond((await take())[0]!, [{ paramCode: 'BL-1', paramAlias: '制造一部' }], 200, {
    'x-kanban-filter-state': 'FRESH',
  })
  await groupBRequest
  assert.equal(isFilterSyncing(groupA), true)
  assert.equal(isFilterSyncing(groupB), false)
  assert.equal(
    normalizeFilterStatusUrl('/v1/x?a=1&b=2'),
    normalizeFilterStatusUrl('/v1/x?b=2&a=1'),
  )
  assert.notEqual(
    normalizeFilterStatusUrl('/v1/x?a=1'),
    normalizeFilterStatusUrl('/v1/x?a=2'),
  )
  check('filter state is scoped by canonical query and parameter order is normalized')

  // 4. FRESH empty is a stable result and stays cached.
  const freshEmptyUrl = '/v1/dashboards/BOARD_TEST_STATUS_MONITOR/factories/LCT_MESNC/big-lines'
  const freshEmpty = fetchDashboardDirectory(freshEmptyUrl)
  respond((await take())[0]!, [], 200, { 'x-kanban-filter-state': 'FRESH' })
  assert.deepEqual(await freshEmpty, [])
  await fetchDashboardDirectory(freshEmptyUrl)
  assert.equal(pending.length, 0)
  check('FRESH empty directory remains a cached stable result')

  // 5. requestFilterOptionList records the state while returning a valid empty list.
  clearFilterSyncStatus()
  const statusUrl = '/v1/dashboards/EQUIPMENT_MAINTENANCE/departments/HZ/3/workshops'
  const statusList = requestFilterOptionList<{ workshop?: string }>({ url: statusUrl, method: 'GET' }, 'failed')
  respond((await take())[0]!, [], 200, { 'x-kanban-filter-state': 'SYNCING' })
  assert.deepEqual(await statusList, [])
  assert.equal(getFilterSyncStatus(statusUrl)?.state, 'SYNCING')
  check('requestFilterOptionList accepts SYNCING empty lists and records the state')

  // 6. Direct httpClient reads (KBN-02 segments, discovery) record the header too.
  clearFilterSyncStatus()
  const directUrl = '/v1/dashboards/HMI_WORK_ORDER_WIP/routes/KBN13_TEST/discovery'
  const direct = httpClient.get(directUrl)
  respond((await take())[0]!, [], 200, { 'x-kanban-filter-state': 'STALE', 'x-kanban-filter-synced-at': '2026-10-22T06:00:00Z' })
  await direct
  assert.equal(getFilterSyncStatus(directUrl)?.state, 'STALE')
  assert.equal(getFilterSyncStatus(directUrl)?.syncedAt, '2026-10-22T06:00:00Z')
  check('direct httpClient calls record filter state from response headers')

  // 7. Failed responses still record the state without changing the rejection.
  clearFilterSyncStatus()
  const deniedUrl = '/v1/dashboards/EQUIPMENT_MAINTENANCE/departments/HZ/5/workshops'
  const denied = fetchDashboardDirectory(deniedUrl)
  const deniedRequest = (await take())[0]!
  deniedRequest.reject(new AxiosError('denied', 'ERR_BAD_REQUEST', deniedRequest.config, undefined, {
    data: { code: 'ACCESS_DENIED', message: 'denied' },
    status: 403,
    statusText: '403',
    headers: { 'x-kanban-filter-state': 'STALE' },
    config: deniedRequest.config,
  }))
  await assert.rejects(denied)
  assert.equal(getFilterSyncStatus(deniedUrl)?.state, 'STALE')
  check('error responses record filter state and preserve the failure')

  // 7b. A response that arrives after the auth session changed belongs to the old session.
  clearFilterSyncStatus()
  owner('filter-sync-session-a')
  const lateUrl = '/v1/dashboards/EQUIPMENT_MAINTENANCE/departments/HZ/6/workshops'
  const late = httpClient.get(lateUrl)
  const lateRequest = (await take())[0]!
  owner('filter-sync-session-b')
  respond(lateRequest, [], 200, { 'x-kanban-filter-state': 'SYNCING' })
  await late
  assert.equal(getFilterSyncStatus(lateUrl), null)

  const lateErrorUrl = '/v1/dashboards/EQUIPMENT_MAINTENANCE/departments/HZ/7/workshops'
  const lateError = httpClient.get(lateErrorUrl).catch(() => null)
  const lateErrorRequest = (await take())[0]!
  owner('filter-sync-session-c')
  lateErrorRequest.reject(new AxiosError('denied', 'ERR_BAD_REQUEST', lateErrorRequest.config, undefined, {
    data: { code: 'ACCESS_DENIED', message: 'denied' },
    status: 403,
    statusText: '403',
    headers: { 'x-kanban-filter-state': 'STALE' },
    config: lateErrorRequest.config,
  }))
  await lateError
  assert.equal(getFilterSyncStatus(lateErrorUrl), null)
  check('late success/error responses from the previous auth session are not recorded')

  // 8. Cache decision helper covers the empty/FRESH and non-empty cases.
  clearFilterSyncStatus()
  clearDashboardDirectoryCache()
  assert.equal(shouldCacheFilterResult(syncingUrl, 1), true)
  const cacheProbe = fetchDashboardDirectory(syncingUrl)
  respond((await take())[0]!, [], 200, { 'x-kanban-filter-state': 'SYNCING' })
  await cacheProbe
  assert.equal(shouldCacheFilterResult(syncingUrl, 0), false)
  assert.equal(shouldCacheFilterResult('/v1/dashboards/UNKNOWN/x', 0), true)
  check('shouldCacheFilterResult only skips empty SYNCING scopes')

  console.log(`ALL ${checks} FILTER-SYNC CHECKS PASSED`)
} finally {
  clearDashboardDirectoryCache()
  clearFilterSyncStatus()
}
