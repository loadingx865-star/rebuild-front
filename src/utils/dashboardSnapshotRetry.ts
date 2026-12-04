import {
  isDataWarmingUp,
  isRefreshQueueBusy,
  type DashboardApiError,
} from '@/api/dashboardSnapshots'

export const DEFAULT_SNAPSHOT_RETRY_BUDGET_MS = 5 * 60_000
export const MAX_BROWSER_TIMEOUT_MS = 2_147_483_647

/** 缓存预热/队列排队阶段与服务端 retryAfter 对齐的固定轮询间隔。 */
export const DEFAULT_SNAPSHOT_WARMING_POLL_MS = 2_000
const DEFAULT_SNAPSHOT_RETRY_BASE_DELAY_MS = DEFAULT_SNAPSHOT_WARMING_POLL_MS
const SNAPSHOT_RETRY_CLIENT_CAP_MS = 30_000
const MAX_RETRY_EXPONENT = 30
const DEFAULT_RANDOM_SAMPLE = 0.5

function safeNonNegativeInteger(value: unknown): number | undefined {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return undefined
  return Math.min(Number.MAX_SAFE_INTEGER, Math.ceil(value))
}

function normalizedRetryIndex(retryCount: number): number {
  if (!Number.isFinite(retryCount) || retryCount < 0) return 0
  return Math.min(MAX_RETRY_EXPONENT, Math.floor(retryCount))
}

function normalizedBaseDelayMs(baseDelayMs: number): number {
  const normalized = safeNonNegativeInteger(baseDelayMs)
  if (normalized === undefined || normalized === 0) return DEFAULT_SNAPSHOT_RETRY_BASE_DELAY_MS
  return Math.min(SNAPSHOT_RETRY_CLIENT_CAP_MS, normalized)
}

function normalizedRandomSample(random: () => number): number {
  let sample = DEFAULT_RANDOM_SAMPLE
  try {
    if (typeof random === 'function') sample = random()
  } catch {
    return DEFAULT_RANDOM_SAMPLE
  }
  if (!Number.isFinite(sample)) return DEFAULT_RANDOM_SAMPLE
  return Math.min(1, Math.max(0, sample))
}

function readHeader(headers: unknown, name: string): string | undefined {
  if (!headers || typeof headers !== 'object') return undefined
  const record = headers as Record<string, unknown>
  const getter = record.get
  if (typeof getter === 'function') {
    const value = (getter as (this: unknown, header: string) => unknown).call(headers, name)
    return typeof value === 'string' ? value : undefined
  }
  const value = record[name] ?? record[name.toLowerCase()] ?? record[name.toUpperCase()]
  return typeof value === 'string' ? value : undefined
}

function retryAfterHeaderMs(headers: unknown, nowMs: number): number | undefined {
  const header = readHeader(headers, 'Retry-After')?.trim()
  if (!header) return undefined
  const seconds = Number(header)
  if (Number.isFinite(seconds) && seconds >= 0) {
    if (seconds >= Number.MAX_SAFE_INTEGER / 1_000) return Number.MAX_SAFE_INTEGER
    return safeNonNegativeInteger(seconds * 1_000)
  }
  const timestamp = Date.parse(header)
  if (!Number.isFinite(timestamp) || !Number.isFinite(nowMs)) return undefined
  return safeNonNegativeInteger(timestamp - nowMs)
}

export function normalizeSnapshotRetryAfterMs(
  payload: unknown,
  headers?: unknown,
  nowMs = Date.now(),
): number | undefined {
  const source = payload && typeof payload === 'object'
    ? payload as Record<string, unknown>
    : {}
  const nested = source.error && typeof source.error === 'object'
    ? source.error as Record<string, unknown>
    : {}
  const candidates = [
    source.retryAfterMs,
    source.retryAfterMillis,
    nested.retryAfterMs,
    nested.retryAfterMillis,
  ]
    .map(safeNonNegativeInteger)
    .filter((value): value is number => value !== undefined)
  const headerDelayMs = retryAfterHeaderMs(headers, nowMs)
  if (headerDelayMs !== undefined) candidates.push(headerDelayMs)
  return candidates.length > 0 ? Math.max(...candidates) : undefined
}

function isFixedWarmupPollError(error: DashboardApiError): boolean {
  return isDataWarmingUp(error) || isRefreshQueueBusy(error)
}

function snapshotClientDelayMs(
  baseDelayMs: number,
  retryCount: number,
  random: () => number,
  fixedInterval: boolean,
): number {
  const delayMs = fixedInterval
    ? normalizedBaseDelayMs(baseDelayMs)
    : Math.min(
      SNAPSHOT_RETRY_CLIENT_CAP_MS,
      normalizedBaseDelayMs(baseDelayMs) * 2 ** normalizedRetryIndex(retryCount),
    )
  const jitterFactor = 0.8 + normalizedRandomSample(random) * 0.4
  return Math.min(
    SNAPSHOT_RETRY_CLIENT_CAP_MS,
    Math.max(0, Math.round(delayMs * jitterFactor)),
  )
}

export function snapshotRetryDelayMs(
  error: DashboardApiError,
  retryCount: number,
  random: () => number = Math.random,
  baseDelayMs = DEFAULT_SNAPSHOT_RETRY_BASE_DELAY_MS,
): number {
  const fixedInterval = isFixedWarmupPollError(error)
  const clientDelayMs = snapshotClientDelayMs(baseDelayMs, retryCount, random, fixedInterval)
  const serverDelayMs = safeNonNegativeInteger(error?.retryAfterMs)
  return Math.max(serverDelayMs ?? 0, clientDelayMs)
}

export function snapshotRetryBudgetExpired(
  startedAtMs: number,
  nowMs: number,
  maxElapsedMs = DEFAULT_SNAPSHOT_RETRY_BUDGET_MS,
): boolean {
  if (!Number.isFinite(startedAtMs) || !Number.isFinite(nowMs)) return true
  if (!Number.isFinite(maxElapsedMs) || maxElapsedMs < 0) return true
  return Math.max(0, nowMs - startedAtMs) >= maxElapsedMs
}

type SnapshotTimeoutHandle = ReturnType<typeof globalThis.setTimeout>

export interface BrowserSafeTimeoutOptions {
  setTimeout?: (callback: () => void, delayMs: number) => SnapshotTimeoutHandle
  clearTimeout?: (handle: SnapshotTimeoutHandle) => void
  isCancelled?: () => boolean
  onCancelled?: () => void
}

export function scheduleBrowserSafeTimeout(
  callback: () => void,
  delayMs: number,
  options: BrowserSafeTimeoutOptions = {},
): () => void {
  const totalDelayMs = safeNonNegativeInteger(delayMs) ?? 0
  const setTimeoutFn = options.setTimeout ?? ((handler, delay) => globalThis.setTimeout(handler, delay))
  const clearTimeoutFn = options.clearTimeout ?? ((handle) => globalThis.clearTimeout(handle))
  let remainingDelayMs = totalDelayMs
  let handle: SnapshotTimeoutHandle | undefined
  let cancelled = false
  let settled = false

  const finishCancelled = (): void => {
    if (settled) return
    settled = true
    options.onCancelled?.()
  }

  const arm = (): void => {
    if (cancelled) return
    if (options.isCancelled?.()) {
      finishCancelled()
      return
    }
    const chunkDelayMs = Math.min(MAX_BROWSER_TIMEOUT_MS, remainingDelayMs)
    handle = setTimeoutFn(() => {
      handle = undefined
      if (cancelled) return
      if (options.isCancelled?.()) {
        finishCancelled()
        return
      }
      remainingDelayMs -= chunkDelayMs
      if (remainingDelayMs > 0) {
        arm()
        return
      }
      settled = true
      callback()
    }, chunkDelayMs)
  }

  arm()

  return () => {
    if (cancelled || settled) return
    cancelled = true
    if (handle !== undefined) {
      clearTimeoutFn(handle)
      handle = undefined
    }
  }
}

export function waitForBrowserSafeTimeout(
  delayMs: number,
  signal?: AbortSignal,
  options: BrowserSafeTimeoutOptions = {},
): Promise<boolean> {
  return new Promise((resolve) => {
    let settled = false
    let cancelTimer = (): void => undefined

    const finish = (completed: boolean): void => {
      if (settled) return
      settled = true
      signal?.removeEventListener('abort', onAbort)
      resolve(completed)
    }
    const onAbort = (): void => {
      cancelTimer()
      finish(false)
    }

    if (signal?.aborted) {
      finish(false)
      return
    }
    signal?.addEventListener('abort', onAbort, { once: true })
    cancelTimer = scheduleBrowserSafeTimeout(
      () => finish(true),
      delayMs,
      {
        ...options,
        onCancelled: () => {
          options.onCancelled?.()
          finish(false)
        },
      },
    )
  })
}
