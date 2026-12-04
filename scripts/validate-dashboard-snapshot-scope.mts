import assert from 'node:assert/strict'
import { AxiosError, type AxiosRequestConfig, type InternalAxiosRequestConfig } from 'axios'
import { effectScope, ref } from 'vue'
import {
  clearDashboardRouteCache,
  fetchDashboardRoutes,
  type DashboardSnapshotResult,
} from '../src/api/dashboardSnapshots.ts'
import {
  buildDashboardSnapshotScopeKey,
  dashboardSnapshotAuthScopeFrom,
  normalizeRouteDepartmentSet,
  SNAPSHOT_SCOPE_DASHBOARD_CODES,
} from '../src/api/dashboardSnapshotScope.ts'
import { getPasteHeadBackendCode, getPasteHeadDashboardTypeConfig } from '../src/api/pasteHeadUsage.ts'
import { useDashboardSnapshot } from '../src/hooks/useDashboardSnapshot.ts'
import { httpClient } from '../src/utils/request.ts'

type SnapshotRow = { id: string }

const results: Array<{ name: string; ok: boolean; message?: string }> = []
const tests: Array<{ name: string; fn: () => void | Promise<void> }> = []

function test(name: string, fn: () => void | Promise<void>): void {
  tests.push({ name, fn })
}

function productionFn<T extends (...args: never[]) => unknown>(mod: object, name: string): T {
  const value = (mod as Record<string, unknown>)[name]
  assert.equal(typeof value, 'function', `${name} must be a callable production export`)
  return value as T
}

async function flush(): Promise<void> {
  await Promise.resolve()
  await Promise.resolve()
  await Promise.resolve()
}

async function waitFor(predicate: () => boolean, label: string, timeoutMs = 400): Promise<void> {
  const started = Date.now()
  while (!predicate()) {
    if (Date.now() - started > timeoutMs) {
      throw new Error(`timed out waiting for ${label}`)
    }
    await flush()
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
}

function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void } {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((next) => {
    resolve = next
  })
  return { promise, resolve }
}

function snapshotResult(id: string): DashboardSnapshotResult<SnapshotRow> {
  return { status: 200, data: { id }, error: null }
}

function failedResult(message: string): DashboardSnapshotResult<SnapshotRow> {
  return {
    status: 500,
    data: null,
    error: { code: 'REQUEST_FAILED', message, status: 500 },
  }
}

function warmingResult(retryAfterMs = 40): DashboardSnapshotResult<SnapshotRow> {
  return {
    status: 503,
    data: null,
    error: { code: 'DATA_WARMING_UP', message: 'warming', status: 503, retryAfterMs },
  }
}

function withHook<T>(setup: () => T): { api: T; dispose: () => void } {
  const scope = effectScope(true)
  const api = scope.run(setup)
  assert.ok(api, 'effectScope must return the production hook')
  return {
    api,
    dispose: () => {
      const runtime = api as {
        stop?: () => void
        deactivate?: () => void
      }
      runtime.deactivate?.()
      runtime.stop?.()
      scope.stop()
    },
  }
}

test('scopeKey A to B invalidates A, cancels warming, clears A, and requests B immediately', async () => {
  const scopeKey = ref('A')
  const requests: string[] = []
  const hook = withHook(() => useDashboardSnapshot<SnapshotRow>(
    () => {
      const key = scopeKey.value
      requests.push(key)
      if (key === 'A') return Promise.resolve(warmingResult())
      return Promise.resolve(snapshotResult('B'))
    },
    { enabled: true, scopeKey, refreshMs: 10_000 },
  ))

  hook.api.start()
  await waitFor(() => hook.api.refreshCount.value === 1, 'first A request')
  await waitFor(() => hook.api.warmingRetryCount.value === 1, 'A warming scheduled')

  scopeKey.value = 'B'
  assert.equal(hook.api.data.value, null)
  assert.equal(hook.api.error.value, null)
  assert.equal(hook.api.lastUpdatedAt.value, null)
  await waitFor(() => requests.includes('B') && hook.api.data.value?.id === 'B', 'immediate B request')
  await new Promise((resolve) => setTimeout(resolve, 70))
  assert.deepEqual(requests, ['A', 'B'])
  hook.dispose()
})

test('scope switch gives B a fresh retry budget and cancels the pending A retry', async () => {
  const scopeKey = ref('A')
  const requests: string[] = []
  let bCalls = 0
  const hook = withHook(() => useDashboardSnapshot<SnapshotRow>(
    () => {
      const key = scopeKey.value
      requests.push(key)
      if (key === 'A') return Promise.resolve(warmingResult(20))
      bCalls += 1
      return Promise.resolve(bCalls === 1 ? warmingResult(20) : snapshotResult('B'))
    },
    {
      enabled: true,
      scopeKey,
      refreshMs: 10_000,
      warmingRetryMs: 20,
      retryRandom: () => 0.5,
      maxRetryElapsedMs: 35,
    },
  ))

  hook.api.start()
  await waitFor(() => hook.api.warmingRetryCount.value === 1, 'A retry budget start')
  await new Promise((resolve) => setTimeout(resolve, 10))
  scopeKey.value = 'B'
  await waitFor(() => hook.api.data.value?.id === 'B', 'B retry within fresh budget')
  assert.deepEqual(requests, ['A', 'B', 'B'])
  await new Promise((resolve) => setTimeout(resolve, 30))
  assert.deepEqual(requests, ['A', 'B', 'B'], 'cancelled A retry must not run')
  assert.equal(hook.api.warmingRetryCount.value, 0)
  hook.dispose()
})

test('old A completion cannot clear B loading or cancel controls', async () => {
  const scopeKey = ref('A')
  const a = deferred<DashboardSnapshotResult<SnapshotRow>>()
  const b = deferred<DashboardSnapshotResult<SnapshotRow>>()
  const hook = withHook(() => useDashboardSnapshot<SnapshotRow>(
    () => scopeKey.value === 'A' ? a.promise : b.promise,
    { enabled: true, scopeKey },
  ))
  hook.api.start()
  scopeKey.value = 'B'
  assert.equal(hook.api.loading.value, true)
  a.resolve(snapshotResult('A'))
  await flush()
  assert.equal(hook.api.loading.value, true)
  assert.equal(hook.api.data.value, null)
  b.resolve(snapshotResult('B'))
  await flush()
  assert.equal(hook.api.loading.value, false)
  assert.equal(hook.api.data.value?.id, 'B')
  hook.dispose()
})

test('slow A must not overwrite completed B after scope switch', async () => {
  const scopeKey = ref('A')
  const delayedA = deferred<DashboardSnapshotResult<SnapshotRow>>()
  const hook = withHook(() => useDashboardSnapshot<SnapshotRow>(
    () => (scopeKey.value === 'A' ? delayedA.promise : Promise.resolve(snapshotResult('B'))),
    { enabled: true, scopeKey },
  ))

  hook.api.start()
  await waitFor(() => hook.api.refreshCount.value === 1, 'A in-flight')
  scopeKey.value = 'B'
  await waitFor(() => hook.api.data.value?.id === 'B', 'B completed')
  delayedA.resolve(snapshotResult('A'))
  await flush()
  assert.equal(hook.api.data.value?.id, 'B')
  hook.dispose()
})

test('same-scope refresh failure keeps last success; cross-scope failure must not', async () => {
  const scopeKey = ref('A')
  let aMode: 'ok' | 'fail' = 'ok'
  const bMode: 'ok' | 'fail' = 'fail'
  const hook = withHook(() => useDashboardSnapshot<SnapshotRow>(
    () => {
      if (scopeKey.value === 'A') {
        return Promise.resolve(aMode === 'ok' ? snapshotResult('A') : failedResult('A failed'))
      }
      return Promise.resolve(bMode === 'ok' ? snapshotResult('B') : failedResult('B failed'))
    },
    { enabled: true, scopeKey },
  ))

  hook.api.start()
  await waitFor(() => hook.api.data.value?.id === 'A', 'A last-success')
  aMode = 'fail'
  await hook.api.refresh()
  assert.equal(hook.api.data.value?.id, 'A')

  scopeKey.value = 'B'
  await waitFor(() => hook.api.error.value !== null, 'B failed')
  assert.equal(hook.api.data.value, null)
  hook.dispose()
})

test('KeepAlive deactivate stops polling; activate requests the current scope immediately', async () => {
  const scopeKey = ref('A')
  const requests: string[] = []
  const hook = withHook(() => useDashboardSnapshot<SnapshotRow>(
    () => {
      requests.push(scopeKey.value)
      return Promise.resolve(snapshotResult(scopeKey.value))
    },
    { enabled: true, scopeKey, refreshMs: 25 },
  ))

  hook.api.start()
  await waitFor(() => requests.length === 1, 'initial request')
  hook.api.activate()
  await flush()
  assert.equal(requests.length, 1, 'first activate must not double-fetch')

  hook.api.deactivate()
  await new Promise((resolve) => setTimeout(resolve, 80))
  assert.equal(requests.length, 1, 'deactivated hook must not keep polling')

  scopeKey.value = 'B'
  assert.equal(hook.api.data.value, null)
  await new Promise((resolve) => setTimeout(resolve, 40))
  assert.equal(requests.includes('B'), false, 'deactivated scope change must not request')

  hook.api.activate()
  await waitFor(() => requests.includes('B'), 'activate current scope')
  assert.equal(hook.api.data.value?.id, 'B')
  hook.dispose()
})

test('buildDashboardSnapshotScopeKey is stable, uses opaque routeId, and excludes token', () => {
  const buildKey = productionFn<typeof buildDashboardSnapshotScopeKey>(
    { buildDashboardSnapshotScopeKey },
    'buildDashboardSnapshotScopeKey',
  )
  const authScope = dashboardSnapshotAuthScopeFrom(
    { factoryId: 'factory-1', workshopId: 'ws-1', lineId: 'line-1', shiftId: 'shift-1' },
    { factoryId: 'preview-factory' },
  )
  const opaqueRouteId = 'KBN12_LCT_MESSMT~23S16'
  const key = buildKey({
    dashboardCode: SNAPSHOT_SCOPE_DASHBOARD_CODES.stencilStatus,
    routeId: opaqueRouteId,
    query: {
      token: 'SECRET-TOKEN-VALUE',
      accessToken: 'SECRET-ACCESS',
      authorization: 'Bearer SECRET-TOKEN-VALUE',
      routeId: opaqueRouteId,
      factoryCode: 'LCT_MESSMT',
      line: '23S16',
    },
    authScope,
  })
  const keyReordered = buildKey({
    dashboardCode: SNAPSHOT_SCOPE_DASHBOARD_CODES.stencilStatus,
    routeId: opaqueRouteId,
    query: {
      line: '23S16',
      factoryCode: 'LCT_MESSMT',
      routeId: opaqueRouteId,
      token: 'SECRET-TOKEN-VALUE',
    },
    authScope,
  })
  assert.equal(key.includes('SECRET-TOKEN-VALUE'), false)
  assert.equal(key.includes('SECRET-ACCESS'), false)
  assert.equal(key.includes('Bearer'), false)
  assert.equal(key.includes(opaqueRouteId), true)
  assert.equal(key.includes(SNAPSHOT_SCOPE_DASHBOARD_CODES.stencilStatus), true)
  assert.equal(key.includes('preview-factory'), true)
  assert.equal(key, keyReordered)
  assert.notEqual(authScope.factoryId, undefined)
})

test('KBN-10 dashboard type selection uses production backendCode mapping', () => {
  const backendCode = productionFn<typeof getPasteHeadBackendCode>(
    { getPasteHeadBackendCode },
    'getPasteHeadBackendCode',
  )
  const typeConfig = productionFn<typeof getPasteHeadDashboardTypeConfig>(
    { getPasteHeadDashboardTypeConfig },
    'getPasteHeadDashboardTypeConfig',
  )
  assert.equal(typeConfig('贴片头看板')?.backendCode, 'SMT_PASTE_HEAD_USAGE')
  assert.equal(typeConfig('吸嘴看板')?.backendCode, 'SMT_SUCTION_NOZZLE_USAGE')
  assert.equal(backendCode('paste_head_usage', '贴片头看板'), 'SMT_PASTE_HEAD_USAGE')
  assert.equal(backendCode('paste_head_usage', '吸嘴看板'), 'SMT_SUCTION_NOZZLE_USAGE')
})

test('normalizeRouteDepartmentSet is a unique trimmed production set', () => {
  const normalize = productionFn<typeof normalizeRouteDepartmentSet>(
    { normalizeRouteDepartmentSet },
    'normalizeRouteDepartmentSet',
  )
  const departments = normalize([
    { routeId: 'a', departmentCode: '制造一部' },
    { routeId: 'b', department: ' 制造一部 ' },
    { routeId: 'c', departmentName: '制造六部' },
    { routeId: 'd', deptCode: '制造六部' },
    { routeId: 'e' },
  ])
  assert.deepEqual(departments, ['制造一部', '制造六部'])
})

test('HTTP 503 normalized by request() retries routes 3 times with waits 1s then 2s', async () => {
  const delays: number[] = []
  const realSetTimeout = window.setTimeout.bind(window)
  window.setTimeout = ((fn: TimerHandler, ms?: number, ...args: unknown[]) => {
    if (typeof fn === 'function' && typeof ms === 'number' && ms >= 1000) {
      delays.push(ms)
      return realSetTimeout(fn as (...timerArgs: unknown[]) => void, 0, ...args)
    }
    return realSetTimeout(fn as (...timerArgs: unknown[]) => void, ms, ...args)
  }) as typeof window.setTimeout

  let calls = 0
  const previousAdapter = httpClient.defaults.adapter
  httpClient.defaults.adapter = async (config: AxiosRequestConfig) => {
    calls += 1
    if (calls < 3) {
      throw axiosStatusError(config, 503, 'Service Unavailable')
    }
    return {
      data: { code: 0, message: 'OK', data: [{ routeId: 'opaque-route' }] },
      status: 200,
      statusText: 'OK',
      headers: {},
      config: config as InternalAxiosRequestConfig,
    }
  }

  try {
    clearDashboardRouteCache()
    const routes = await fetchDashboardRoutes('STENCIL_STATUS', true)
    assert.equal(calls, 3)
    assert.deepEqual(delays, [1000, 2000])
    assert.equal(routes[0]?.routeId, 'opaque-route')
  } finally {
    httpClient.defaults.adapter = previousAdapter
    window.setTimeout = realSetTimeout
  }
})

test('HTTP 401/403/404 normalized by request() do not retry', async () => {
  for (const status of [401, 403, 404]) {
    let calls = 0
    const delays: number[] = []
    const realSetTimeout = window.setTimeout.bind(window)
    window.setTimeout = ((fn: TimerHandler, ms?: number, ...args: unknown[]) => {
      if (typeof fn === 'function' && typeof ms === 'number' && ms >= 1000) {
        delays.push(ms)
      }
      return realSetTimeout(fn as (...timerArgs: unknown[]) => void, 0, ...args)
    }) as typeof window.setTimeout
    const previousAdapter = httpClient.defaults.adapter
    httpClient.defaults.adapter = async (config: AxiosRequestConfig) => {
      calls += 1
      throw axiosStatusError(config, status, 'no retry')
    }
    try {
      clearDashboardRouteCache()
      await assert.rejects(() => fetchDashboardRoutes('STENCIL_STATUS', true))
      assert.equal(calls, 1, `${status} must fail fast`)
      assert.deepEqual(delays, [])
    } finally {
      httpClient.defaults.adapter = previousAdapter
      window.setTimeout = realSetTimeout
    }
  }
})

function axiosStatusError(config: AxiosRequestConfig, status: number, message: string): AxiosError {
  const error = new AxiosError(message, String(status), config as InternalAxiosRequestConfig, undefined, {
    data: { message },
    status,
    statusText: message,
    headers: {},
    config: config as InternalAxiosRequestConfig,
  })
  error.status = status
  return error
}

for (const item of tests) {
  try {
    await item.fn()
    results.push({ name: item.name, ok: true })
  } catch (error) {
    results.push({
      name: item.name,
      ok: false,
      message: error instanceof Error ? error.message : String(error),
    })
  }
}

const failed = results.filter((item) => !item.ok)
for (const item of results) {
  process.stdout.write(`${item.ok ? 'PASS' : 'FAIL'} ${item.name}${item.message ? `\n  ${item.message}` : ''}\n`)
}
process.stdout.write(`snapshot-scope tests ${results.length - failed.length}/${results.length} passed\n`)
process.exit(failed.length > 0 ? 1 : 0)
