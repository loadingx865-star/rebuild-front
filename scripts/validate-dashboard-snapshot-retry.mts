import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { AxiosError, type AxiosRequestConfig, type InternalAxiosRequestConfig } from 'axios'
import { effectScope, ref } from 'vue'
import {
  clearDashboardRouteCache,
  clearDashboardSnapshotCache,
  fetchDashboardSnapshot,
  formatDashboardRoutesError,
  isSnapshotRetryable,
  type DashboardApiError,
  type DashboardSnapshotResult,
} from '../src/api/dashboardSnapshots.ts'
import {
  fetchFeederMaintenanceSnapshot,
  fetchStencilStatusSnapshot,
} from '../src/api/legacyDashboardSnapshots.ts'
import {
  fetchKbn01Routes,
  fetchKbn01Snapshot,
  invalidateKbn01RoutesCache,
  prefetchKbn01Snapshot,
} from '../src/api/kbn01.ts'
import { useDashboardSnapshot } from '../src/hooks/useDashboardSnapshot.ts'
import { httpClient } from '../src/utils/request.ts'
import { formatUserFacingFilterError, toUserFacingFilterError } from '../src/utils/userFacingError.ts'
import { buildDashboardSnapshotStatusView, resolveDashboardSnapshotPhase } from '../src/utils/dashboardSnapshotStatus.ts'

type SnapshotRow = { id: string }
type RetryPolicyModule = typeof import('../src/utils/dashboardSnapshotRetry.ts')

const results: Array<{ name: string; ok: boolean; message?: string }> = []
const tests: Array<{ name: string; fn: () => void | Promise<void> }> = []
let retryPolicyModule: Promise<RetryPolicyModule> | undefined

function test(name: string, fn: () => void | Promise<void>): void {
  tests.push({ name, fn })
}

function retryPolicy(): Promise<RetryPolicyModule> {
  retryPolicyModule ??= import('../src/utils/dashboardSnapshotRetry.ts')
  return retryPolicyModule
}

async function flush(): Promise<void> {
  await Promise.resolve()
  await Promise.resolve()
  await Promise.resolve()
}

function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void } {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((next) => {
    resolve = next
  })
  return { promise, resolve }
}

function compilePortalFunction<T extends (...args: never[]) => unknown>(
  source: string,
  name: string,
  parameters: string[],
  bindings: Record<string, unknown>,
): T {
  const marker = `function ${name}(`
  const functionStart = source.indexOf(marker)
  assert.notEqual(functionStart, -1, `expected Portal function ${name}`)
  const bodyStart = source.indexOf('{', functionStart + marker.length)
  assert.notEqual(bodyStart, -1, `expected body for Portal function ${name}`)
  let depth = 0
  let bodyEnd = -1
  for (let index = bodyStart; index < source.length; index += 1) {
    if (source[index] === '{') depth += 1
    if (source[index] === '}') {
      depth -= 1
      if (depth === 0) {
        bodyEnd = index + 1
        break
      }
    }
  }
  assert.notEqual(bodyEnd, -1, `expected complete body for Portal function ${name}`)
  const body = source.slice(bodyStart, bodyEnd)
  const bindingNames = Object.keys(bindings)
  const lineStart = source.lastIndexOf('\n', functionStart) + 1
  const isAsync = source.slice(lineStart, functionStart).trimEnd().endsWith('async')
  const factory = new Function(
    ...bindingNames,
    `return ${isAsync ? 'async ' : ''}function ${name}(${parameters.join(', ')}) ${body}`,
  )
  return factory(...bindingNames.map((bindingName) => bindings[bindingName])) as T
}

function snapshotResult(id: string): DashboardSnapshotResult<SnapshotRow> {
  return { status: 200, data: { id }, error: null }
}

function retryableResult(code: string, retryAfterMs?: number): DashboardSnapshotResult<SnapshotRow> {
  return {
    status: 503,
    data: null,
    error: {
      code,
      message: `${code} retry`,
      status: 503,
      ...(retryAfterMs === undefined ? {} : { retryAfterMs }),
    },
  }
}

function failedResult(code = 'REQUEST_FAILED', status = 500): DashboardSnapshotResult<SnapshotRow> {
  return {
    status,
    data: null,
    error: { code, message: `${code} terminal`, status },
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

type FakeClock = {
  now: () => number
  advanceBy: (elapsedMs: number) => void
  pendingDelays: () => number[]
  runNext: () => Promise<void>
}

async function withFakeClock(run: (clock: FakeClock) => Promise<void>): Promise<void> {
  const realDateNow = Date.now
  const realSetTimeout = window.setTimeout
  const realClearTimeout = window.clearTimeout
  let nowMs = 1_000
  let nextTimerId = 1
  const timers = new Map<
    number,
    {
      dueAtMs: number
      handler: TimerHandler
      args: unknown[]
    }
  >()

  Date.now = () => nowMs
  window.setTimeout = ((handler: TimerHandler, timeout?: number, ...args: unknown[]) => {
    const id = nextTimerId
    nextTimerId += 1
    const rawDelay = typeof timeout === 'number' ? timeout : 0
    const delay = Number.isFinite(rawDelay) ? Math.max(0, rawDelay) : 0
    timers.set(id, { dueAtMs: nowMs + delay, handler, args })
    return id
  }) as typeof window.setTimeout
  window.clearTimeout = ((id?: number) => {
    if (typeof id === 'number') timers.delete(id)
  }) as typeof window.clearTimeout

  const clock: FakeClock = {
    now: () => nowMs,
    advanceBy: (elapsedMs) => {
      assert.ok(Number.isFinite(elapsedMs) && elapsedMs >= 0)
      nowMs += elapsedMs
    },
    pendingDelays: () => [...timers.values()].map((timer) => timer.dueAtMs - nowMs).sort((left, right) => left - right),
    runNext: async () => {
      const next = [...timers.entries()].sort(
        (left, right) => left[1].dueAtMs - right[1].dueAtMs || left[0] - right[0],
      )[0]
      assert.ok(next, 'expected a pending timer')
      const [id, timer] = next
      timers.delete(id)
      nowMs = timer.dueAtMs
      assert.equal(typeof timer.handler, 'function', 'tests require callable timer handlers')
      timer.handler(...timer.args)
      await flush()
    },
  }

  try {
    await run(clock)
  } finally {
    Date.now = realDateNow
    window.setTimeout = realSetTimeout
    window.clearTimeout = realClearTimeout
  }
}

function axiosStatusError(
  config: AxiosRequestConfig,
  status: number,
  payload: unknown,
  headers: Record<string, string> = {},
): AxiosError {
  const internalConfig = config as InternalAxiosRequestConfig
  const error = new AxiosError(`HTTP ${status}`, String(status), internalConfig, undefined, {
    data: payload,
    status,
    statusText: `HTTP ${status}`,
    headers,
    config: internalConfig,
  })
  error.status = status
  return error
}

function axiosSuccess(
  config: AxiosRequestConfig,
  data: unknown,
  status = 200,
  headers: Record<string, string> = {},
): {
  data: unknown
  status: number
  statusText: string
  headers: Record<string, string>
  config: InternalAxiosRequestConfig
} {
  return {
    data,
    status,
    statusText: 'OK',
    headers,
    config: config as InternalAxiosRequestConfig,
  }
}

async function withImmediateTimeouts<T>(
  run: (delays: number[]) => Promise<T>,
): Promise<T> {
  const realSetTimeout = window.setTimeout
  const realClearTimeout = window.clearTimeout
  const delays: number[] = []
  let nextTimerId = 1
  const cancelled = new Set<number>()
  window.setTimeout = ((handler: TimerHandler, timeout?: number, ...args: unknown[]) => {
    const id = nextTimerId
    nextTimerId += 1
    delays.push(typeof timeout === 'number' ? timeout : 0)
    queueMicrotask(() => {
      if (!cancelled.has(id) && typeof handler === 'function') handler(...args)
    })
    return id
  }) as typeof window.setTimeout
  window.clearTimeout = ((id?: number) => {
    if (typeof id === 'number') cancelled.add(id)
  }) as typeof window.clearTimeout
  try {
    return await run(delays)
  } finally {
    window.setTimeout = realSetTimeout
    window.clearTimeout = realClearTimeout
  }
}

async function normalizedSnapshotError(
  payload: unknown,
  headers: Record<string, string> = {},
): Promise<DashboardApiError> {
  const previousAdapter = httpClient.defaults.adapter
  httpClient.defaults.adapter = async (config: AxiosRequestConfig) => {
    throw axiosStatusError(config, 503, payload, headers)
  }
  try {
    clearDashboardSnapshotCache('SNAPSHOT_RETRY_TEST')
    const result = await fetchDashboardSnapshot<SnapshotRow>('SNAPSHOT_RETRY_TEST', `route-${Math.random()}`, {
      bypassCache: true,
    })
    assert.equal(result.data, null)
    assert.ok(result.error)
    return result.error
  } finally {
    httpClient.defaults.adapter = previousAdapter
  }
}

test('only the six bounded snapshot error codes retry', () => {
  const retryableCodes = [
    'DATA_WARMING_UP',
    'DATA_TEMPORARILY_UNAVAILABLE',
    'REFRESH_QUEUE_BUSY',
    'REFRESH_QUEUE_GOVERNANCE_UNAVAILABLE',
    'SOURCE_REFRESH_PAUSED',
    'REFRESH_RUNTIME_NOT_READY',
  ]
  for (const code of retryableCodes) {
    assert.equal(isSnapshotRetryable({ code, message: code }), true, `${code} must retry`)
  }
  for (const code of ['AUTHENTICATION_REQUIRED', 'FORBIDDEN', 'NOT_FOUND', 'INVALID_REQUEST', 'UNKNOWN']) {
    assert.equal(isSnapshotRetryable({ code, message: code }), false, `${code} must fail fast`)
  }
  assert.equal(isSnapshotRetryable(null), false)
})

test('empty cache snapshots retain a running refresh signal across 200 and 304', async () => {
  const previousAdapter = httpClient.defaults.adapter
  const routeId = `refreshing-header-${Math.random()}`
  let calls = 0
  httpClient.defaults.adapter = async (config: AxiosRequestConfig) => {
    calls += 1
    if (calls === 1) {
      return axiosSuccess(
        config,
        { rows: [] },
        200,
        { ETag: '"refreshing-empty"', 'X-Kanban-Refreshing': 'true' },
      )
    }
    return axiosSuccess(
      config,
      undefined,
      304,
      { ETag: '"refreshing-empty"', 'X-Kanban-Refreshing': 'true' },
    )
  }
  try {
    clearDashboardSnapshotCache('SNAPSHOT_RETRY_TEST')
    const first = await fetchDashboardSnapshot<{ rows: unknown[] }>('SNAPSHOT_RETRY_TEST', routeId)
    const second = await fetchDashboardSnapshot<{ rows: unknown[] }>('SNAPSHOT_RETRY_TEST', routeId)
    assert.equal(first.refreshing, true)
    assert.equal(second.notModified, true)
    assert.equal(second.refreshing, true)
    assert.equal(second.data?.rows.length, 0)
    assert.equal(calls, 2)
  } finally {
    httpClient.defaults.adapter = previousAdapter
  }
})

test('source timestamps survive 200, 304, uncached 304 fallback and 202 responses', async () => {
  const previousAdapter = httpClient.defaults.adapter
  const sourceUpdatedAt = '2026-10-20T08:00:00+08:00'
  const headers = { ETag: 'source-time', 'x-kanban-source-updated-at': ` ${sourceUpdatedAt} ` }
  const routeId = `source-time-${Math.random()}`
  let calls = 0
  httpClient.defaults.adapter = async (config: AxiosRequestConfig) => {
    calls++
    if (calls === 1 || calls === 4) return axiosSuccess(config, { id: 'cached' }, 200, headers)
    if (calls === 5) return axiosSuccess(config, { code: 'DATA_WARMING_UP' }, 202, headers)
    return axiosSuccess(config, undefined, 304, headers)
  }
  try {
    clearDashboardSnapshotCache('SNAPSHOT_RETRY_TEST')
    const first = await fetchDashboardSnapshot<SnapshotRow>('SNAPSHOT_RETRY_TEST', routeId)
    const unchanged = await fetchDashboardSnapshot<SnapshotRow>('SNAPSHOT_RETRY_TEST', routeId)
    assert.equal(first.sourceUpdatedAt, sourceUpdatedAt)
    assert.equal(unchanged.sourceUpdatedAt, sourceUpdatedAt)
    assert.equal(unchanged.notModified, true)
    const fallback = await fetchDashboardSnapshot<SnapshotRow>('SNAPSHOT_RETRY_TEST', `${routeId}-no-cache`)
    assert.equal(fallback.sourceUpdatedAt, sourceUpdatedAt)
    assert.equal(calls, 4)
    const preparing = await fetchDashboardSnapshot<SnapshotRow>('SNAPSHOT_RETRY_TEST', `${routeId}-preparing`)
    assert.equal(preparing.status, 202)
    assert.equal(preparing.sourceUpdatedAt, sourceUpdatedAt)
  } finally {
    httpClient.defaults.adapter = previousAdapter
  }
})

test('empty readable snapshot stays empty during background refresh', () => {
  const base = {
    enabled: true,
    loading: false,
    hasData: true,
    hasRows: false,
    error: null,
    warmingRetryCount: 0,
    lastHttpStatus: 200,
  }
  assert.equal(resolveDashboardSnapshotPhase({ ...base, refreshing: true }), 'empty')
  assert.equal(resolveDashboardSnapshotPhase({ ...base, refreshing: false }), 'empty')
})

test('snapshot hook clears the running refresh signal after the backend publishes', async () => {
  const responses: DashboardSnapshotResult<SnapshotRow>[] = [
    { status: 200, data: { id: 'empty' }, error: null, refreshing: true },
    { status: 200, data: { id: 'published' }, error: null, refreshing: false },
  ]
  const hook = withHook(() => useDashboardSnapshot<SnapshotRow>(
    () => Promise.resolve(responses.shift() ?? snapshotResult('steady')),
    { enabled: true, refreshMs: 60_000, pollRandom: () => 0.5 },
  ))
  try {
    await hook.api.refresh()
    assert.equal(hook.api.refreshing.value, true)
    await hook.api.refresh()
    assert.equal(hook.api.refreshing.value, false)
  } finally {
    hook.dispose()
  }
})

test('body aliases and Retry-After seconds normalize to the largest millisecond value', async () => {
  const error = await normalizedSnapshotError(
    {
      code: 'DATA_WARMING_UP',
      message: 'warming',
      retryAfterMs: 2_500,
      retryAfterMillis: 4_000,
    },
    { 'Retry-After': '3' },
  )
  assert.equal(error.retryAfterMs, 4_000)
})

test('Retry-After HTTP date normalizes relative to the current time', async () => {
  const realDateNow = Date.now
  const nowMs = Date.parse('2026-08-26T00:00:00.000Z')
  Date.now = () => nowMs
  try {
    const error = await normalizedSnapshotError(
      { code: 'DATA_WARMING_UP', message: 'warming' },
      { 'Retry-After': new Date(nowMs + 6_000).toUTCString() },
    )
    assert.equal(error.retryAfterMs, 6_000)
  } finally {
    Date.now = realDateNow
  }
})

test('invalid retry metadata is ignored and finite huge values clamp safely', async () => {
  const invalid = await normalizedSnapshotError(
    {
      code: 'DATA_WARMING_UP',
      message: 'warming',
      retryAfterMs: -1,
      retryAfterMillis: Number.POSITIVE_INFINITY,
    },
    { 'Retry-After': '-2' },
  )
  assert.equal(invalid.retryAfterMs, undefined)

  const clamped = await normalizedSnapshotError({
    code: 'DATA_WARMING_UP',
    message: 'warming',
    retryAfterMs: Number.MAX_VALUE,
  })
  assert.equal(clamped.retryAfterMs, Number.MAX_SAFE_INTEGER)
})

test('extremely large finite Retry-After seconds saturate before multiplication', async () => {
  const error = await normalizedSnapshotError(
    { code: 'SOURCE_REFRESH_PAUSED', message: 'paused' },
    { 'Retry-After': '1e308' },
  )
  assert.equal(error.retryAfterMs, Number.MAX_SAFE_INTEGER)
})

test('code-less HTTP 503 normalizes to non-retryable REQUEST_FAILED', async () => {
  const error = await normalizedSnapshotError({ message: 'temporarily unavailable' })
  assert.equal(error.code, 'REQUEST_FAILED')
  assert.equal(isSnapshotRetryable(error), false)
})

test('DATA_WARMING_UP and REFRESH_QUEUE_BUSY use fixed polling instead of exponential backoff', async () => {
  const { snapshotRetryDelayMs } = await retryPolicy()
  for (const code of ['DATA_WARMING_UP', 'REFRESH_QUEUE_BUSY'] as const) {
    const error: DashboardApiError = { code, message: code }
    const delays = [0, 1, 2, 3, 4, 5].map((retryCount) => snapshotRetryDelayMs(error, retryCount, () => 0.5))
    assert.deepEqual(delays, [2_000, 2_000, 2_000, 2_000, 2_000, 2_000], `${code} must stay on fixed poll cadence`)
  }
})

test('other retryable errors still follow the exponential sequence and 30 second cap', async () => {
  const { snapshotRetryDelayMs } = await retryPolicy()
  const error: DashboardApiError = { code: 'SOURCE_REFRESH_PAUSED', message: 'paused' }
  const delays = [0, 1, 2, 3, 4, 5].map((retryCount) => snapshotRetryDelayMs(error, retryCount, () => 0.5))
  assert.deepEqual(delays, [2_000, 4_000, 8_000, 16_000, 30_000, 30_000])
})

test('client jitter reaches deterministic 0.8 and 1.2 bounds', async () => {
  const { snapshotRetryDelayMs } = await retryPolicy()
  const error: DashboardApiError = { code: 'DATA_WARMING_UP', message: 'warming' }
  assert.equal(
    snapshotRetryDelayMs(error, 0, () => 0),
    1_600,
  )
  assert.equal(
    snapshotRetryDelayMs(error, 0, () => 1),
    2_400,
  )
})

test('maximum jitter is capped at 30 seconds after jitter for exponential backoff only', async () => {
  const { snapshotRetryDelayMs } = await retryPolicy()
  const warmingError: DashboardApiError = { code: 'DATA_WARMING_UP', message: 'warming' }
  assert.equal(
    snapshotRetryDelayMs(warmingError, 100, () => 1),
    2_400,
  )
  const pausedError: DashboardApiError = { code: 'SOURCE_REFRESH_PAUSED', message: 'paused' }
  assert.equal(
    snapshotRetryDelayMs(pausedError, 100, () => 1),
    30_000,
  )
})

test('server 60 second retry delay remains authoritative above the client cap', async () => {
  const { snapshotRetryDelayMs } = await retryPolicy()
  const error: DashboardApiError = {
    code: 'SOURCE_REFRESH_PAUSED',
    message: 'paused',
    retryAfterMs: 60_000,
  }
  assert.equal(
    snapshotRetryDelayMs(error, 100, () => 1),
    60_000,
  )
})

test('invalid retry, random, base, and server inputs always produce safe delays', async () => {
  const { snapshotRetryDelayMs } = await retryPolicy()
  const invalidInputs = [
    snapshotRetryDelayMs(
      { code: 'DATA_WARMING_UP', message: 'warming', retryAfterMs: -1 },
      Number.NaN,
      () => Number.NaN,
      Number.NaN,
    ),
    snapshotRetryDelayMs({ code: 'DATA_WARMING_UP', message: 'warming' }, -10, () => -10, -10),
    snapshotRetryDelayMs(
      { code: 'DATA_WARMING_UP', message: 'warming' },
      Number.POSITIVE_INFINITY,
      () => Number.POSITIVE_INFINITY,
      Number.POSITIVE_INFINITY,
    ),
    snapshotRetryDelayMs({ code: 'DATA_WARMING_UP', message: 'warming' }, 0, () => {
      throw new Error('random unavailable')
    }),
  ]
  for (const delay of invalidInputs) {
    assert.equal(Number.isSafeInteger(delay), true)
    assert.ok(delay >= 0)
  }
})

test('Long.MAX-derived delay uses browser-safe chained timer chunks without early callback', async () => {
  const {
    MAX_BROWSER_TIMEOUT_MS,
    scheduleBrowserSafeTimeout,
    snapshotRetryDelayMs,
  } = await retryPolicy()
  assert.equal(typeof scheduleBrowserSafeTimeout, 'function')
  assert.equal(MAX_BROWSER_TIMEOUT_MS, 2_147_483_647)

  const scheduled: Array<{ id: number; delay: number; callback: () => void }> = []
  const cleared = new Set<number>()
  let nextId = 1
  let callbackCalls = 0
  const delayMs = snapshotRetryDelayMs(
    {
      code: 'SOURCE_REFRESH_PAUSED',
      message: 'paused',
      retryAfterMs: Number.MAX_SAFE_INTEGER,
    },
    100,
    () => 1,
  )
  const cancel = scheduleBrowserSafeTimeout(
    () => {
      callbackCalls += 1
    },
    delayMs,
    {
      setTimeout: (callback: () => void, delay: number) => {
        const id = nextId
        nextId += 1
        scheduled.push({ id, delay: delay > MAX_BROWSER_TIMEOUT_MS ? 1 : delay, callback })
        return id
      },
      clearTimeout: (id: number) => {
        cleared.add(id)
      },
    },
  )

  assert.equal(scheduled[0]?.delay, MAX_BROWSER_TIMEOUT_MS)
  scheduled[0]?.callback()
  assert.equal(callbackCalls, 0, 'intermediate chunk must not call the loader callback')
  assert.equal(scheduled[1]?.delay, MAX_BROWSER_TIMEOUT_MS)
  cancel()
  assert.equal(cleared.has(scheduled[1]?.id ?? -1), true)
})

test('abortable browser-safe wait cancels its active chunk and settles immediately', async () => {
  const { waitForBrowserSafeTimeout } = await retryPolicy()
  const controller = new AbortController()
  let timerCallback: (() => void) | undefined
  let clearCalls = 0
  let settled = false
  const pending = waitForBrowserSafeTimeout(
    Number.MAX_SAFE_INTEGER,
    controller.signal,
    {
      setTimeout: (callback: () => void) => {
        timerCallback = callback
        return 1
      },
      clearTimeout: () => {
        clearCalls += 1
      },
    },
  )
  void pending.then(() => {
    settled = true
  })

  controller.abort(new Error('portal route changed'))
  assert.equal(await pending, false)
  assert.equal(settled, true)
  assert.equal(clearCalls, 1)
  assert.equal(typeof timerCallback, 'function')
})

test('retry budget expires exactly at five minutes and rejects invalid custom budgets', async () => {
  const { DEFAULT_SNAPSHOT_RETRY_BUDGET_MS, snapshotRetryBudgetExpired } = await retryPolicy()
  assert.equal(DEFAULT_SNAPSHOT_RETRY_BUDGET_MS, 5 * 60_000)
  assert.equal(snapshotRetryBudgetExpired(1_000, 1_000 + 5 * 60_000 - 1), false)
  assert.equal(snapshotRetryBudgetExpired(1_000, 1_000 + 5 * 60_000), true)
  assert.equal(snapshotRetryBudgetExpired(10, 19, 10), false)
  assert.equal(snapshotRetryBudgetExpired(10, 20, 10), true)
  assert.equal(snapshotRetryBudgetExpired(10, 10, Number.NaN), true)
  assert.equal(snapshotRetryBudgetExpired(10, 10, -1), true)
  assert.equal(snapshotRetryBudgetExpired(10, 10, Number.POSITIVE_INFINITY), true)
})

test('repeated DATA_WARMING_UP errors keep a fixed poll interval', async () => {
  await withFakeClock(async (clock) => {
    let calls = 0
    const hook = withHook(() =>
      useDashboardSnapshot<SnapshotRow>(
        () => {
          calls += 1
          return Promise.resolve(retryableResult('DATA_WARMING_UP'))
        },
        {
          enabled: true,
          warmingRetryMs: 4,
          retryRandom: () => 0.5,
          maxRetryElapsedMs: 100,
          refreshMs: 1_000,
          pollRandom: () => 0.5,
        },
      ),
    )
    try {
      await hook.api.refresh()
      assert.deepEqual(clock.pendingDelays(), [4])
      await clock.runNext()
      assert.deepEqual(clock.pendingDelays(), [4])
      await clock.runNext()
      assert.deepEqual(clock.pendingDelays(), [4])
      assert.equal(calls, 3)
      assert.equal(hook.api.warmingRetryCount.value, 3)
    } finally {
      hook.dispose()
    }
  })
})

test('source paused schedules the authoritative 60 second server delay', async () => {
  await withFakeClock(async (clock) => {
    const hook = withHook(() =>
      useDashboardSnapshot<SnapshotRow>(() => Promise.resolve(retryableResult('SOURCE_REFRESH_PAUSED', 60_000)), {
        enabled: true,
        warmingRetryMs: 4,
        retryRandom: () => 0.5,
        maxRetryElapsedMs: 120_000,
        refreshMs: 1_000,
        pollRandom: () => 0.5,
      }),
    )
    try {
      await hook.api.refresh()
      assert.deepEqual(clock.pendingDelays(), [60_000])
      assert.equal(hook.api.warmingRetryCount.value, 1)
    } finally {
      hook.dispose()
    }
  })
})

test('budget downgrade never schedules a normal refresh before the server delay', async () => {
  await withFakeClock(async (clock) => {
    let calls = 0
    const hook = withHook(() =>
      useDashboardSnapshot<SnapshotRow>(
        () => {
          calls += 1
          return Promise.resolve(retryableResult('SOURCE_REFRESH_PAUSED', 60))
        },
        {
          enabled: true,
          warmingRetryMs: 4,
          retryRandom: () => 0.5,
          maxRetryElapsedMs: 10,
          refreshMs: 5,
          pollRandom: () => 0.5,
        },
      ),
    )
    try {
      await hook.api.refresh()
      assert.deepEqual(clock.pendingDelays(), [10])
      await clock.runNext()
      assert.equal(calls, 1, 'budget-boundary wakeup must not issue a request')
      assert.deepEqual(clock.pendingDelays(), [50], 'normal cadence must wait out the authoritative server minimum')
    } finally {
      hook.dispose()
    }
  })
})

test('elapsed retry budget stops high-frequency calls at the boundary and keeps the error', async () => {
  await withFakeClock(async (clock) => {
    let calls = 0
    const hook = withHook(() =>
      useDashboardSnapshot<SnapshotRow>(
        () => {
          calls += 1
          return Promise.resolve(retryableResult('DATA_WARMING_UP'))
        },
        {
          enabled: true,
          warmingRetryMs: 10,
          retryRandom: () => 0.5,
          maxRetryElapsedMs: 15,
          refreshMs: 1_000,
          pollRandom: () => 0.5,
        },
      ),
    )
    try {
      await hook.api.refresh()
      assert.deepEqual(clock.pendingDelays(), [10])
      await clock.runNext()
      assert.deepEqual(clock.pendingDelays(), [5], 'second poll must cap to remaining budget')
      await clock.runNext()
      assert.equal(calls, 2, 'budget-boundary wakeup must not issue an early retry')
      assert.deepEqual(clock.pendingDelays(), [1_000])
      assert.equal(hook.api.error.value?.code, 'DATA_WARMING_UP')
      assert.equal(hook.api.warmingRetryCount.value, 2)
    } finally {
      hook.dispose()
    }
  })
})

test('success resets retry count and starts a fresh retry budget', async () => {
  await withFakeClock(async (clock) => {
    const responses = [retryableResult('DATA_WARMING_UP'), snapshotResult('ok'), retryableResult('DATA_WARMING_UP')]
    const hook = withHook(() =>
      useDashboardSnapshot<SnapshotRow>(() => Promise.resolve(responses.shift() ?? snapshotResult('steady')), {
        enabled: true,
        warmingRetryMs: 5,
        retryRandom: () => 0.5,
        maxRetryElapsedMs: 20,
        refreshMs: 100,
        pollRandom: () => 0.5,
      }),
    )
    try {
      await hook.api.refresh()
      assert.deepEqual(clock.pendingDelays(), [5])
      assert.equal(hook.api.warmingRetryCount.value, 1)
      await hook.api.refresh()
      assert.deepEqual(clock.pendingDelays(), [100])
      assert.equal(hook.api.warmingRetryCount.value, 0)
      await hook.api.refresh()
      assert.deepEqual(clock.pendingDelays(), [5])
      assert.equal(hook.api.warmingRetryCount.value, 1)
    } finally {
      hook.dispose()
    }
  })
})

test('scope A to B resets the budget and cancels the A timer', async () => {
  await withFakeClock(async (clock) => {
    const scopeKey = ref('A')
    const requests: string[] = []
    let bCalls = 0
    const hook = withHook(() =>
      useDashboardSnapshot<SnapshotRow>(
        () => {
          const key = scopeKey.value
          requests.push(key)
          if (key === 'A') return Promise.resolve(retryableResult('DATA_WARMING_UP'))
          bCalls += 1
          return Promise.resolve(bCalls === 1 ? retryableResult('DATA_WARMING_UP') : snapshotResult('B'))
        },
        {
          enabled: true,
          scopeKey,
          warmingRetryMs: 10,
          retryRandom: () => 0.5,
          maxRetryElapsedMs: 12,
          refreshMs: 100,
          pollRandom: () => 0.5,
        },
      ),
    )
    try {
      await hook.api.refresh()
      assert.deepEqual(clock.pendingDelays(), [10])
      clock.advanceBy(6)
      scopeKey.value = 'B'
      await flush()
      assert.deepEqual(requests, ['A', 'B'])
      assert.deepEqual(clock.pendingDelays(), [10], 'B must receive a fresh full budget')
      assert.equal(hook.api.warmingRetryCount.value, 1)
      await clock.runNext()
      assert.deepEqual(requests, ['A', 'B', 'B'], 'cancelled A timer must never fire')
      assert.equal(hook.api.data.value?.id, 'B')
    } finally {
      hook.dispose()
    }
  })
})

test('non-retryable terminal error resets retry state', async () => {
  await withFakeClock(async (clock) => {
    const responses = [retryableResult('DATA_WARMING_UP'), failedResult('ACCESS_DENIED', 403), retryableResult('DATA_WARMING_UP')]
    const hook = withHook(() =>
      useDashboardSnapshot<SnapshotRow>(() => Promise.resolve(responses.shift() ?? failedResult('ACCESS_DENIED', 403)), {
        enabled: true,
        warmingRetryMs: 5,
        retryRandom: () => 0.5,
        maxRetryElapsedMs: 20,
        refreshMs: 100,
        pollRandom: () => 0.5,
      }),
    )
    try {
      await hook.api.refresh()
      assert.equal(hook.api.warmingRetryCount.value, 1)
      await hook.api.refresh()
      assert.deepEqual(clock.pendingDelays(), [], 'terminal errors stop automatic polling')
      assert.equal(hook.api.warmingRetryCount.value, 0)
      await hook.api.refresh()
      assert.deepEqual(clock.pendingDelays(), [5])
      assert.equal(hook.api.warmingRetryCount.value, 1)
    } finally {
      hook.dispose()
    }
  })
})

test('deactivate and stop cancel retry timers and reset retry state', async () => {
  await withFakeClock(async (clock) => {
    const deactivateHook = withHook(() =>
      useDashboardSnapshot<SnapshotRow>(() => Promise.resolve(retryableResult('DATA_WARMING_UP')), {
        enabled: true,
        warmingRetryMs: 5,
        retryRandom: () => 0.5,
        maxRetryElapsedMs: 20,
      }),
    )
    try {
      await deactivateHook.api.refresh()
      assert.deepEqual(clock.pendingDelays(), [5])
      deactivateHook.api.deactivate()
      assert.deepEqual(clock.pendingDelays(), [])
      assert.equal(deactivateHook.api.warmingRetryCount.value, 0)
    } finally {
      deactivateHook.dispose()
    }

    const stopHook = withHook(() =>
      useDashboardSnapshot<SnapshotRow>(() => Promise.resolve(retryableResult('DATA_WARMING_UP')), {
        enabled: true,
        warmingRetryMs: 5,
        retryRandom: () => 0.5,
        maxRetryElapsedMs: 20,
      }),
    )
    try {
      await stopHook.api.refresh()
      assert.deepEqual(clock.pendingDelays(), [5])
      stopHook.api.stop()
      assert.deepEqual(clock.pendingDelays(), [])
      assert.equal(stopHook.api.warmingRetryCount.value, 0)
      await stopHook.api.refresh()
      assert.deepEqual(clock.pendingDelays(), [5])
      assert.equal(stopHook.api.warmingRetryCount.value, 1)
    } finally {
      stopHook.dispose()
    }
  })
})

test('compatibility retry cap falls back to the normal dashboard interval', async () => {
  await withFakeClock(async (clock) => {
    let calls = 0
    const hook = withHook(() =>
      useDashboardSnapshot<SnapshotRow>(
        () => {
          calls += 1
          return Promise.resolve(retryableResult('REFRESH_QUEUE_BUSY'))
        },
        {
          enabled: true,
          warmingRetryMs: 5,
          retryRandom: () => 0.5,
          maxRetryElapsedMs: 100,
          maxWarmingRetries: 1,
          refreshMs: 100,
          pollRandom: () => 0.5,
        },
      ),
    )
    try {
      await hook.api.refresh()
      assert.deepEqual(clock.pendingDelays(), [5])
      await clock.runNext()
      assert.equal(calls, 2)
      assert.deepEqual(clock.pendingDelays(), [100])
      assert.equal(hook.api.error.value?.code, 'REFRESH_QUEUE_BUSY')
      assert.equal(hook.api.warmingRetryCount.value, 1)
    } finally {
      hook.dispose()
    }
  })
})

test('only the newest request generation may clear loading', async () => {
  const first = deferred<DashboardSnapshotResult<SnapshotRow>>()
  const second = deferred<DashboardSnapshotResult<SnapshotRow>>()
  let calls = 0
  const hook = withHook(() =>
    useDashboardSnapshot<SnapshotRow>(
      () => {
        calls += 1
        return calls === 1 ? first.promise : second.promise
      },
      { enabled: true, refreshMs: 100, pollRandom: () => 0.5 },
    ),
  )
  try {
    const firstRefresh = hook.api.refresh()
    const secondRefresh = hook.api.refresh()
    assert.equal(hook.api.loading.value, true)
    first.resolve(snapshotResult('stale'))
    await firstRefresh
    assert.equal(hook.api.loading.value, true, 'stale completion must not hide the newer request')
    second.resolve(snapshotResult('newest'))
    await secondRefresh
    assert.equal(hook.api.loading.value, false)
    assert.equal(hook.api.data.value?.id, 'newest')
  } finally {
    hook.dispose()
  }
})

test('stop and deactivate clear loading immediately for in-flight requests', async () => {
  const stopPending = deferred<DashboardSnapshotResult<SnapshotRow>>()
  const stopHook = withHook(() =>
    useDashboardSnapshot<SnapshotRow>(() => stopPending.promise, { enabled: true }),
  )
  const stopRefresh = stopHook.api.refresh()
  assert.equal(stopHook.api.loading.value, true)
  stopHook.api.stop()
  assert.equal(stopHook.api.loading.value, false)
  stopPending.resolve(snapshotResult('stopped'))
  await stopRefresh
  stopHook.dispose()

  const deactivatePending = deferred<DashboardSnapshotResult<SnapshotRow>>()
  const deactivateHook = withHook(() =>
    useDashboardSnapshot<SnapshotRow>(() => deactivatePending.promise, { enabled: true }),
  )
  const deactivateRefresh = deactivateHook.api.refresh()
  assert.equal(deactivateHook.api.loading.value, true)
  deactivateHook.api.deactivate()
  assert.equal(deactivateHook.api.loading.value, false)
  deactivatePending.resolve(snapshotResult('deactivated'))
  await deactivateRefresh
  deactivateHook.dispose()
})

test('cancel aborts the active snapshot transport and allows a fresh request', async () => {
  const previousAdapter = httpClient.defaults.adapter
  const started = deferred<void>()
  let calls = 0
  let aborted = false
  httpClient.defaults.adapter = (config: AxiosRequestConfig) => {
    calls += 1
    if (calls > 1) return Promise.resolve(axiosSuccess(config, { id: 'fresh' }))
    started.resolve()
    return new Promise((_, reject) => {
      config.signal?.addEventListener('abort', () => {
        aborted = true
        reject(new AxiosError('cancelled', 'ERR_CANCELED', config as InternalAxiosRequestConfig))
      }, { once: true })
    })
  }
  const hook = withHook(() => useDashboardSnapshot<SnapshotRow>(
    (options) => fetchDashboardSnapshot<SnapshotRow>('SNAPSHOT_ABORT_TEST', 'route-1', options),
    { enabled: true },
  ))
  try {
    const first = hook.api.refresh()
    await started.promise
    hook.api.cancel()
    await first
    assert.equal(aborted, true, 'cancel must abort the actual HTTP request')
    assert.equal(hook.api.data.value, null)
    assert.equal(hook.api.cancelled.value, true)
    await hook.api.refresh()
    assert.equal(hook.api.data.value?.id, 'fresh')
    assert.equal(calls, 2)
  } finally {
    hook.dispose()
    httpClient.defaults.adapter = previousAdapter
  }
})

test('an aborted response never enters the shared snapshot cache', async () => {
  const previousAdapter = httpClient.defaults.adapter
  const started = deferred<void>()
  const stale = deferred<ReturnType<typeof axiosSuccess>>()
  let calls = 0
  httpClient.defaults.adapter = async (config: AxiosRequestConfig) => {
    calls += 1
    if (calls === 1) {
      started.resolve()
      return stale.promise
    }
    return axiosSuccess(config, { id: 'fresh' })
  }
  try {
    const controller = new AbortController()
    const first = fetchDashboardSnapshot<SnapshotRow>('SNAPSHOT_ABORT_TEST', 'route-2', { signal: controller.signal })
    await started.promise
    controller.abort()
    stale.resolve(axiosSuccess({} as AxiosRequestConfig, { id: 'stale' }, 200, { ETag: 'stale' }))
    assert.equal((await first).data, null)
    const second = await fetchDashboardSnapshot<SnapshotRow>('SNAPSHOT_ABORT_TEST', 'route-2')
    assert.equal(second.data?.id, 'fresh')
    assert.equal(calls, 2)
  } finally {
    httpClient.defaults.adapter = previousAdapter
  }
})

test('feeder and stencil hook loaders make one snapshot attempt per invocation', async () => {
  const previousAdapter = httpClient.defaults.adapter
  let feederSnapshotCalls = 0
  let stencilSnapshotCalls = 0
  httpClient.defaults.adapter = async (config: AxiosRequestConfig) => {
    const url = String(config.url ?? '')
    if (url.endsWith('/v1/dashboards/STENCIL_STATUS/routes')) {
      return axiosSuccess(config, [{ routeId: 'KBN12_LCT_MESSMT', factoryCode: 'LCT_MESSMT' }])
    }
    if (url.includes('/FEEDER_MAINTENANCE_WARNING/') && url.endsWith('/snapshot')) {
      feederSnapshotCalls += 1
      throw axiosStatusError(config, 503, { code: 'DATA_WARMING_UP', message: 'warming' })
    }
    if (url.includes('/STENCIL_STATUS/') && url.endsWith('/snapshot')) {
      stencilSnapshotCalls += 1
      throw axiosStatusError(config, 503, { code: 'DATA_WARMING_UP', message: 'warming' })
    }
    throw new Error(`unexpected retry test URL: ${url}`)
  }
  try {
    await withImmediateTimeouts(async () => {
      clearDashboardSnapshotCache()
      clearDashboardRouteCache('STENCIL_STATUS')
      const feeder = await fetchFeederMaintenanceSnapshot({ routeId: 'feeder-review-route' })
      const stencil = await fetchStencilStatusSnapshot({
        base: '惠州',
        accountSet: '惠州-制造-SMT库',
      })
      assert.equal(feeder.error?.code, 'DATA_WARMING_UP')
      assert.equal(stencil.error?.code, 'DATA_WARMING_UP')
    })
    assert.equal(feederSnapshotCalls, 1)
    assert.equal(stencilSnapshotCalls, 1)
  } finally {
    httpClient.defaults.adapter = previousAdapter
  }
})

test('KBN-01 direct retry uses the shared deterministic backoff policy', async () => {
  const previousAdapter = httpClient.defaults.adapter
  let calls = 0
  httpClient.defaults.adapter = async (config: AxiosRequestConfig) => {
    calls += 1
    if (calls === 1) {
      throw axiosStatusError(config, 503, { code: 'DATA_WARMING_UP', message: 'warming' })
    }
    return axiosSuccess(config, { schemaVersion: 2, routeId: 'kbn01-review-route' })
  }
  try {
    await withImmediateTimeouts(async (delays) => {
      const result = await fetchKbn01Snapshot('kbn01-review-route', {
        maxWarmupAttempts: 1,
        warmupRetryMs: 5,
        retryRandom: () => 0.5,
        maxRetryElapsedMs: 100,
      })
      assert.ok(result.data)
      assert.deepEqual(delays, [5])
    })
    assert.equal(calls, 2)
  } finally {
    httpClient.defaults.adapter = previousAdapter
  }
})

test('KBN-01 retry caps sleep to budget and preserves abort cancellation', async () => {
  await withFakeClock(async (clock) => {
    const previousAdapter = httpClient.defaults.adapter
    const controller = new AbortController()
    let calls = 0
    let pending: Promise<unknown> | undefined
    httpClient.defaults.adapter = async (config: AxiosRequestConfig) => {
      calls += 1
      throw axiosStatusError(config, 503, {
        code: 'SOURCE_REFRESH_PAUSED',
        message: 'source paused',
        retryAfterMs: 50,
      })
    }
    try {
      pending = fetchKbn01Snapshot('kbn01-budget-review-route', {
        signal: controller.signal,
        maxWarmupAttempts: 30,
        warmupRetryMs: 5,
        retryRandom: () => 0.5,
        maxRetryElapsedMs: 10,
      })
      for (let index = 0; index < 10 && clock.pendingDelays().length === 0; index += 1) {
        await flush()
      }
      assert.equal(calls, 1)
      assert.deepEqual(clock.pendingDelays(), [10])
      controller.abort(new Error('cancelled by newer request'))
      await assert.rejects(pending, /cancelled by newer request/)
      assert.deepEqual(clock.pendingDelays(), [])
    } finally {
      if (!controller.signal.aborted) controller.abort(new Error('test cleanup'))
      await pending?.catch(() => undefined)
      httpClient.defaults.adapter = previousAdapter
    }
  })
})

test('KBN-01 prefetch replacement and returned cleanup cancel active requests and waits', async () => {
  await withFakeClock(async (clock) => {
    const previousAdapter = httpClient.defaults.adapter
    const urls: string[] = []
    const signals: AbortSignal[] = []
    let cancelFirst: unknown
    let cancelSecond: unknown
    httpClient.defaults.adapter = async (config: AxiosRequestConfig) => {
      urls.push(String(config.url ?? ''))
      if (config.signal) signals.push(config.signal)
      throw axiosStatusError(config, 503, {
        code: 'SOURCE_REFRESH_PAUSED',
        message: 'paused',
        retryAfterMs: 60_000,
      })
    }
    try {
      cancelFirst = prefetchKbn01Snapshot('prefetch-route-a')
      for (let index = 0; index < 10 && clock.pendingDelays().length === 0; index += 1) {
        await flush()
      }
      assert.deepEqual(clock.pendingDelays(), [60_000])

      cancelSecond = prefetchKbn01Snapshot('prefetch-route-b')
      for (
        let index = 0;
        index < 10 && (urls.length < 2 || clock.pendingDelays().length === 0);
        index += 1
      ) {
        await flush()
      }
      // Completed HTTP signals have already been released. Verify that route
      // replacement cancels the remaining warmup wait instead.
      assert.deepEqual(clock.pendingDelays(), [60_000], 'prior chained wait must be cleared immediately')
      assert.deepEqual(urls.map((url) => url.split('/').at(-1)), ['prefetch-route-a', 'prefetch-route-b'])

      assert.equal(typeof cancelSecond, 'function', 'prefetch must return a cleanup handle')
      ;(cancelSecond as () => void)()
      await flush()
      assert.deepEqual(clock.pendingDelays(), [])
      clock.advanceBy(120_000)
      await flush()
      assert.equal(urls.length, 2, 'cancelled warmup waits must not issue another request')
    } finally {
      if (typeof cancelFirst === 'function') cancelFirst()
      if (typeof cancelSecond === 'function') cancelSecond()
      httpClient.defaults.adapter = previousAdapter
    }
  })
})

test('Portal closeModals cancels both retry paths before clearing modal selection', async () => {
  const source = await readFile(new URL('../src/views/Portal.vue', import.meta.url), 'utf8')
  const events: string[] = []
  const trackedRef = (event: string, initial: unknown) => {
    let current = initial
    return Object.defineProperty({}, 'value', {
      get: () => current,
      set: (value) => {
        current = value
        events.push(event)
      },
    })
  }
  const closeModals = compilePortalFunction<() => void>(
    source,
    'closeModals',
    [],
    {
      cancelPortalSnapshotRetry: () => events.push('cancelPortal'),
      cancelSmtSnapshotPrefetch: () => events.push('cancelSmt'),
      cancelKbn04SnapshotPrefetch: () => events.push('cancelKbn04'),
      showFieldModal: trackedRef('hideFieldModal', true),
      showScopeModal: trackedRef('hideScopeModal', true),
      selectedDashboard: trackedRef('clearDashboard', { code: 'smt_production' }),
      selectedFields: {
        value: {
          clear: () => events.push('clearFields'),
        },
      },
    },
  )

  closeModals()
  assert.deepEqual(events, [
    'cancelPortal',
    'cancelSmt',
    'cancelKbn04',
    'hideFieldModal',
    'hideScopeModal',
    'clearDashboard',
    'clearFields',
  ])
})

test('direct dashboard filter confirmation keeps the mounted view when its query is unchanged', async () => {
  const source = await readFile(new URL('../src/views/Portal.vue', import.meta.url), 'utf8')
  const events: string[] = []
  const selected = { code: 'work_order_query', path: '/work-order-query' }
  const confirmPanel = compilePortalFunction<() => Promise<void>>(
    source,
    'confirmPanel',
    [],
    {
      selectedDashboard: { value: selected },
      getAuthCacheNamespace: () => 'confirmation-test',
      filterPanelOpenSnapshot: { value: {} },
      refreshRouteCatalogBeforeConfirm: async () => true,
      PRODUCTION_PROCESS_WIP_DASHBOARD_CODE: 'production_process_wip',
      copyRecord: (value: Record<string, string>) => ({ ...value }),
      isPortalEntry: () => true,
      filterOptionsLoading: { value: {} },
      filterOptionsError: { value: {} },
      validateSelectedDashboardFilters: () => true,
      isDashboardApiMode: () => true,
      previewSelectedDashboard: () => true,
      previewQuery: { value: { routeId: 'route-1' } },
      portalDashboardNeedsRouteId: () => true,
      saveFilterLastPreset: () => undefined,
      clearPortalPreviewSession: () => undefined,
      currentFullscreenPath: { value: '/work-order-query' },
      route: { path: '/work-order-query', query: { routeId: 'route-1' } },
      dashboardQueryKey: (path: string, query: Record<string, unknown>) => `${path}:${JSON.stringify(query)}`,
      currentDashboardComponent: { value: {} },
      router: { push: async () => { events.push('navigate') } },
      showFilterPanel: { value: true },
      filterValues: { value: {} },
      ensureSmtLineProcessSection: () => undefined,
    },
  )
  await confirmPanel()
  assert.deepEqual(events, ['navigate'])
})

test('Portal SMT to non-SMT confirmation cancels prior prefetch before preview replacement', async () => {
  const source = await readFile(new URL('../src/views/Portal.vue', import.meta.url), 'utf8')
  const events: string[] = []
  const confirmPanel = compilePortalFunction<() => Promise<void>>(
    source,
    'confirmPanel',
    [],
    {
      isPortalEntry: () => false,
      PRODUCTION_PROCESS_WIP_DASHBOARD_CODE: 'production_process_wip',
      copyRecord: (value: Record<string, string>) => ({ ...value }),
      dashboardPreviewRevision: { value: 0 },
      cancelSmtSnapshotPrefetch: () => events.push('cancelSmt'),
      cancelKbn17SnapshotPrefetch: () => events.push('cancelKbn17'),
      cancelKbn04SnapshotPrefetch: () => events.push('cancelKbn04'),
      validateSelectedDashboardFilters: () => {
        events.push('validate')
        return true
      },
      previewSelectedDashboard: () => {
        events.push('preview')
        return true
      },
      confirmedPreviewQuery: { value: {} },
      previewQuery: { value: { line: 'A1' } },
      confirmedFilterValues: { value: {} },
      filterValues: { value: { line: 'A1' } },
      ensureSmtLineProcessSection: () => undefined,
      confirmedDashboard: { value: null },
      activeSelectedDashboard: { value: { code: 'work_order_wip', path: '/work-order-query' } },
      selectedDashboard: { value: { code: 'smt_production' } },
      confirmedSelectedFields: { value: new Set<string>() },
      selectedFields: { value: new Set(['line']) },
      showFilterPanel: { value: true },
      isSmtLineDashboard: () => false,
      buildSmtPortalLineDashboardQuery: () => {
        throw new Error('non-SMT confirmation must not build an SMT route')
      },
      authorizedSmtRoutes: { value: [] },
      prefetchKbn01Snapshot: () => {
        events.push('prefetch')
        return () => undefined
      },
      cancelActiveSmtSnapshotPrefetch: null,
      saveFilterLastPreset: () => undefined,
      scheduleContainerSizeSync: () => undefined,
      savePortalPreviewSession: () => undefined,
      currentDashboardCode: { value: null },
      currentFullscreenPath: { value: null },
    },
  )

  await confirmPanel()
  assert.deepEqual(events, ['cancelSmt', 'cancelKbn17', 'cancelKbn04', 'validate', 'preview'])
})

test('KBN-01 route errors and Portal route messages expose only safe guidance', async () => {
  const previousAdapter = httpClient.defaults.adapter
  const banned = /KBN01D_NOT_DEPLOYED|\/api\/v1\/kbn01|KANBAN|UNIFIED|credential|凭据|traceId|INTERNAL_ROUTE_CODE|raw backend/i
  try {
    httpClient.defaults.adapter = async (config: AxiosRequestConfig) => {
      throw axiosStatusError(config, 404, {
        code: 'KBN01D_NOT_DEPLOYED',
        message: 'raw backend /api/v1/kbn01/routes KANBAN_KBN01_ENABLED UNIFIED_WAVE credentials',
        traceId: 'secret-trace',
      })
    }
    invalidateKbn01RoutesCache()
    const unavailable = await fetchKbn01Routes({ force: true })
    assert.equal(unavailable.error?.code, 'REQUEST_FAILED')
    assert.equal(
      unavailable.error?.message,
      '该看板暂未启用',
    )
    assert.equal(unavailable.error?.traceId, undefined)
    assert.doesNotMatch(JSON.stringify(unavailable.error), banned)

    httpClient.defaults.adapter = async (config: AxiosRequestConfig) => {
      throw axiosStatusError(config, 401, {
        code: 'INTERNAL_ROUTE_CODE',
        message: 'raw backend auth failure',
        traceId: 'secret-trace',
      })
    }
    invalidateKbn01RoutesCache()
    const unauthenticated = await fetchKbn01Routes({ force: true })
    assert.equal(unauthenticated.error?.code, 'AUTHENTICATION_REQUIRED')
    assert.equal(unauthenticated.error?.message, '无权限，请重新登录')
    assert.equal(unauthenticated.error?.traceId, undefined)
    assert.doesNotMatch(JSON.stringify(unauthenticated.error), banned)

    const portalSource = await readFile(new URL('../src/views/Portal.vue', import.meta.url), 'utf8')
    const buildMessage = compilePortalFunction<
      (code?: string, message?: string, status?: number, traceId?: string) => string
    >(
      portalSource,
      'buildSmtRouteMetaErrorMessage',
      ['code', 'message', 'status', 'traceId'],
      // 该函数委派共享的用户文案 helper，harness 的 bindings 必须把依赖注入进作用域。
      { formatUserFacingFilterError },
    )
    const portalMessage = buildMessage(
      'KBN01D_NOT_DEPLOYED',
      'raw backend /api/v1/kbn01/routes KANBAN_KBN01_ENABLED',
      404,
      'secret-trace',
    )
    // 统一口径：界面只留一句短提示，细节进 console。
    assert.equal(portalMessage, '筛选加载失败，请重试')
    assert.doesNotMatch(portalMessage, banned)
    assert.equal(
      buildMessage('AUTHENTICATION_REQUIRED', 'raw backend auth failure', 401, 'secret-trace'),
      '无权限，请重新登录',
    )
  } finally {
    httpClient.defaults.adapter = previousAdapter
    invalidateKbn01RoutesCache()
  }
})

test('KBN-01 code-less HTTP 503 is terminal REQUEST_FAILED', async () => {
  const previousAdapter = httpClient.defaults.adapter
  httpClient.defaults.adapter = async (config: AxiosRequestConfig) => {
    throw axiosStatusError(config, 503, { message: 'malformed unavailable response' })
  }
  try {
    const result = await fetchKbn01Snapshot('kbn01-malformed-review-route', {
      maxWarmupAttempts: 0,
    })
    assert.equal(result.error?.code, 'REQUEST_FAILED')
  } finally {
    httpClient.defaults.adapter = previousAdapter
  }
})

test('legacy hook loaders and Portal preloads contain no fixed snapshot retry bypass', async () => {
  const [legacySource, portalSource, kbn01Source, smtProductionSource, dashboardSnapshotsSource] = await Promise.all([
    readFile(new URL('../src/api/legacyDashboardSnapshots.ts', import.meta.url), 'utf8'),
    readFile(new URL('../src/views/Portal.vue', import.meta.url), 'utf8'),
    readFile(new URL('../src/api/kbn01.ts', import.meta.url), 'utf8'),
    readFile(new URL('../src/api/smtProduction.ts', import.meta.url), 'utf8'),
    readFile(new URL('../src/api/dashboardSnapshots.ts', import.meta.url), 'utf8'),
  ])
  assert.doesNotMatch(legacySource, /loadRawSnapshotWithWarmingRetry/)
  assert.doesNotMatch(legacySource, /fetchStencilRouteSnapshotWithRetry/)
  assert.doesNotMatch(legacySource, /STENCIL_SNAPSHOT_RETRY_DELAYS_MS/)
  assert.match(portalSource, /fetchPortalSnapshotWithRetry/)
  assert.match(portalSource, /snapshotRetryDelayMs/)
  assert.doesNotMatch(portalSource, /const retryDelaysMs = \[0,\s*2000,\s*5000/)
  assert.doesNotMatch(portalSource, /resolveWorkOrderSnapshotWarmupDelayMs/)
  assert.match(kbn01Source, /snapshotRetryDelayMs/)
  assert.match(kbn01Source, /snapshotRetryBudgetExpired/)
  assert.doesNotMatch(kbn01Source, /resolveWarmupDelayMs/)
  assert.match(kbn01Source, /export function prefetchKbn01Snapshot\([^)]*\): \(\) => void/)
  assert.match(portalSource, /cancelSmtSnapshotPrefetch/)
  assert.match(portalSource, /cancelSmtSnapshotPrefetch\(\)[\s\S]*onUnmounted/)
  assert.match(portalSource, /waitForBrowserSafeTimeout/)
  assert.match(portalSource, /replacePortalSnapshotRetrySignal/)
  assert.doesNotMatch(portalSource, /已等待约 5 分钟/)
  assert.doesNotMatch(portalSource, /后台 Oracle 刷新/)
  assert.doesNotMatch(smtProductionSource, /约 2\.5 分钟/)
  assert.doesNotMatch(smtProductionSource, /RefreshWorker/)
  assert.doesNotMatch(smtProductionSource, /kanban\.refresh/)
  assert.doesNotMatch(smtProductionSource, /traceId=/)
  assert.doesNotMatch(smtProductionSource, /入队 WARMUP/)
  assert.match(dashboardSnapshotsSource, /看板数据暂时不可用，页面会自动退避后重试/)
})

test('预热和排队在重试阈值或预算耗尽后保持静默，真实失败仍提示错误', async () => {
  const warming = {
    enabled: true,
    loading: false,
    hasData: false,
    hasRows: false,
    error: { code: 'DATA_WARMING_UP', message: 'Dashboard data is warming up', status: 503, retryAfterMs: 2000 },
    warmingRetryCount: 0,
    lastHttpStatus: 503,
  }
  // 传输层仍保留次数/时间预算；展示层不把可重试的未就绪状态变成失败。
  for (const warmingGiveUpRetries of [60, 150]) {
    for (const warmingRetryCount of [0, 30, 59, 60, 149, 150, 300]) {
      for (const retryExhausted of [undefined, false, true]) {
        const metrics = { ...warming, warmingGiveUpRetries, warmingRetryCount, retryExhausted }
        assert.equal(resolveDashboardSnapshotPhase(metrics), 'warming')
        assert.equal(buildDashboardSnapshotStatusView(metrics).showBanner, false)
        const busy = { ...metrics, error: { code: 'REFRESH_QUEUE_BUSY', message: 'busy', status: 429 } }
        assert.equal(resolveDashboardSnapshotPhase(busy), 'queue_busy')
        assert.equal(buildDashboardSnapshotStatusView(busy).showBanner, false)
      }
    }
  }
  // 有旧数据时的真实终止错误也必须提示，不能因静默预热规则被吞掉。
  for (const hasData of [false, true]) {
    const failed = {
      ...warming, hasData, hasRows: hasData, retryExhausted: true,
      error: { code: 'FORBIDDEN', message: '无权限', status: 403 },
    }
    assert.equal(resolveDashboardSnapshotPhase(failed), 'error')
    assert.equal(buildDashboardSnapshotStatusView(failed).showBanner, true)
  }
})

test('在制工单两块看板同时声明 warmingGiveUpRetries 与 maxWarmingRetries（防两层漂移）', async () => {
  const [generic, hmi] = await Promise.all([
    readFile(new URL('../src/views/dashboard/WorkOrderQueryDashboard.vue', import.meta.url), 'utf8'),
    readFile(new URL('../src/views/dashboard/AssemblyWorkOrderQueryDashboard.vue', import.meta.url), 'utf8'),
  ])
  for (const [name, source] of [['WorkOrderQueryDashboard', generic], ['AssemblyWorkOrderQueryDashboard', hmi]] as const) {
    const maxWarming = source.match(/maxWarmingRetries:\s*(\d+)/)?.[1]
    const giveUp = source.match(/warmingGiveUpRetries:\s*(\d+)/)?.[1]
    assert.ok(maxWarming, `${name} 必须声明 maxWarmingRetries`)
    assert.ok(giveUp, `${name} 必须声明 warmingGiveUpRetries`)
    assert.equal(giveUp, maxWarming, `${name} 的 warmingGiveUpRetries 必须与 maxWarmingRetries 同值`)
    assert.match(source, /maxRetryElapsedMs:\s*10\s*\*\s*60_000/, `${name} 的传输层预算应为 10 分钟`)
  }
})

/**
 * 筛选面板错误文案必须面向用户。
 *
 * 双向锁：
 *   ① 界面文案：不得含地址 / 部署脚本 / `UNIFIED_WAVE` / `VITE_*` / `kanban.*` / `Oracle` / HTTP / 内部代号，
 *      且长度 ≤ 11 字；
 *   ② 诊断细节**不能丢**：必须已经进了 `console.warn`（现场排障照旧拿得到）。
 */
test('dashboard routes error text stays user-facing while details go to console only', () => {
  const codes = [
    'SMT_MAINBOARD_REPAIR',
    'WORK_ORDER_WIP_GENERAL',
    'HMI_WORK_ORDER_WIP',
    'KEY_POSITION_ATTENDANCE',
    'ZERO_DEFECT',
    'ZERO_DEFECT_STAFF_QUALIFICATION',
    'CONTROL_CENTER_GENERAL',
    'NOT_A_DASHBOARD',
  ]
  const statuses = [404, 401, 403, 500, 502, 503, 504, -1]
  const leaky = /(https?:\/\/|:[0-9]{2,5}\b|deploy\/|\.sh\b|UNIFIED_WAVE|VITE_|kanban\.|Oracle|HTTP|KBN-)/i
  const warned: string[] = []
  const original = console.warn
  console.warn = (...args: unknown[]) => {
    warned.push(args.map((item) => String(item)).join(' '))
  }
  try {
    for (const code of codes) {
      for (const status of statuses) {
        const text = formatDashboardRoutesError(code, status, 'raw /api/v1/xxx KANBAN_ENABLED secret-trace')
        assert.ok(text.length <= 11, `${code}/${status} 文案过长（${text.length} 字）：${text}`)
        assert.ok(!leaky.test(text), `${code}/${status} 文案含开发细节：${text}`)
      }
    }
  } finally {
    console.warn = original
  }
  assert.ok(
    warned.length >= codes.length * statuses.length,
    `诊断细节没有进 console.warn（只收到 ${warned.length} 条）`,
  )
  assert.ok(
    warned.some((item) => item.includes('dashboard-routes') ),
    'console.warn 里没有可用的诊断前缀',
  )
  assert.ok(warned.every((item) => !/模块未启用|UNIFIED_WAVE|discover-kbn0607/.test(item)),
    '不能仅凭 HTTP 失败推断模块未启用或要求旧启动脚本')
})
test('用户可见错误文案不得出现英文或技术标记（后端原文一律翻译）', async () => {
  // 用户 2026-10-12 报案：筛选面板上出现了 `Dashboard data is warming up [refill-enqueued]`。
  // 根因是后端 message 被若干路径直通界面。此后所有此类文案必须经 toUserFacingFilterError 翻译。
  const raws = [
    'Dashboard data is warming up [refill-enqueued]',
    'DATA_WARMING_UP',
    'REFRESH_QUEUE_BUSY',
    'backend http 503 warming up, retry later',
    'ROUTE_NOT_FOUND: KBN05_xxx',
    'Unauthorized',
  ]
  for (const raw of raws) {
    const text = toUserFacingFilterError(new Error(raw))
    assert.ok(text.length <= 11, `${raw} → 文案过长（${text.length} 字）：${text}`)
    assert.doesNotMatch(text, /[A-Za-z]{3,}/, `${raw} → 文案含英文/技术标记：${text}`)
  }
  assert.equal(
    toUserFacingFilterError(new Error('Dashboard data is warming up [refill-enqueued]')),
    '数据准备中，请稍后重试',
  )
  // 已经是本模块产出的用户文案 → 原样透传，不要二次翻译成更含糊的提示
  assert.equal(toUserFacingFilterError(new Error('服务暂不可用，请重试')), '服务暂不可用，请重试')
  const portalSource = await readFile(new URL('../src/views/Portal.vue', import.meta.url), 'utf8')
  assert.doesNotMatch(
    portalSource,
    /error instanceof Error \? error\.message/,
    'Portal 又把后端原文直接透传到界面了：必须走 toUserFacingFilterError',
  )
})

for (const item of tests) {
  try {
    await item.fn()
    results.push({ name: item.name, ok: true })
  } catch (error) {
    results.push({
      name: item.name,
      ok: false,
      message: error instanceof Error ? (error.stack ?? error.message) : String(error),
    })
  }
}


test('所有筛选 / 路由错误文案共用同一套用户口径（6 处不得各写一套开发说明）', async () => {
  // 同类文案曾有多个就地实现（写接口未部署 / 改 kanban.* / 看 HTTP 状态 / 后端地址），现统一委派
  // `formatUserFacingFilterError`；本断言锁住「委派」，防止又有人就地新写一套开发说明。
  const files = [
    'src/api/dashboardSnapshots.ts',
    'src/api/kbn01PortalFilters.ts',
    'src/api/kbn05ProductionProcessWipPortal.ts',
    'src/api/kbn13HmiWorkOrderPortal.ts',
    'src/api/kbn15BoardTestPortal.ts',
    'src/views/Portal.vue',
    'src/utils/userFacingError.ts',
  ]
  for (const file of files) {
    const source = await readFile(new URL(`../${file}`, import.meta.url), 'utf8')
    assert.ok(
      source.includes('formatUserFacingFilterError'),
      `${file} 未走共享的用户文案 helper（筛选面板不给用户看开发说明）`,
    )
  }
})


const failed = results.filter((item) => !item.ok)
for (const item of results) {
  process.stdout.write(`${item.ok ? 'PASS' : 'FAIL'} ${item.name}${item.message ? `\n  ${item.message}` : ''}\n`)
}
process.stdout.write(`snapshot-retry tests ${results.length - failed.length}/${results.length} passed\n`)
process.exit(failed.length > 0 ? 1 : 0)
