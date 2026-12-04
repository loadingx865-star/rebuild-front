/**
 * 看板数据层轻量诊断（不进入 UI，不影响请求行为）。
 *
 * 默认只在开发模式或显式开启 `VITE_DATA_DIAGNOSTICS=1` 时输出 console，
 * 同时在 globalThis 暴露 __kanbanDataMetrics 便于只读接口/日志核验。
 * 指标键会归一化路由参数，不记录 token、账号或完整业务响应。
 */
import type { PollDelayDecision } from '@/utils/dashboardPollingPolicy'
import { getRequestSchedulerStats } from '@/utils/requestScheduler'

export interface RequestMetric {
  key: string
  count: number
  success: number
  notModified: number
  warming: number
  error: number
  totalDurationMs: number
  maxDurationMs: number
  totalQueueWaitMs: number
  lastStatus: number
  lastAt: number
}

export interface RequestMetricSnapshot extends RequestMetric {
  averageDurationMs: number
}

const MAX_METRIC_KEYS = 64
const metrics = new Map<string, RequestMetric>()

function envFlag(value: unknown): boolean {
  return value === '1' || value === 'true' || value === true
}

/** 构建时会静态替换 import.meta.env；Node 测试环境由 alias 提供。 */
export const DATA_DIAGNOSTICS_ENABLED = Boolean(
  import.meta.env.DEV || envFlag(import.meta.env.VITE_DATA_DIAGNOSTICS),
)

export function requestDiagnosticsEnabled(): boolean {
  return DATA_DIAGNOSTICS_ENABLED
}

function requestPath(url: string): string {
  const raw = String(url ?? '').trim()
  if (!raw) return ''
  try {
    return new URL(raw, 'http://kanban.local').pathname
  } catch {
    return raw.split('?')[0] ?? raw
  }
}

/** 归一化路由参数，避免指标键无限增长，也不把业务 id 写入日志键。 */
export function normalizeRequestMetricKey(url: string): string {
  const path = requestPath(url)
  if (!path) return '<unknown>'
  return path
    .replace(/\/v1\/dashboards\/[^/]+/i, '/v1/dashboards/:dashboard')
    .replace(/\/routes\/[^/]+\/(snapshot|details)(?:\/|$)/i, '/routes/:route/$1')
    .replace(/\/v1\/kbn01\/snapshots\/[^/]+/i, '/v1/kbn01/snapshots/:route')
    .replace(/\/v1\/dashboards\/[^/]+\/factories\/[^/]+/i, '/v1/dashboards/:dashboard/factories/:factory')
}

function ensureMetric(key: string): RequestMetric {
  let metric = metrics.get(key)
  if (!metric) {
    if (metrics.size >= MAX_METRIC_KEYS) {
      let oldestKey = ''
      let oldestAt = Number.POSITIVE_INFINITY
      for (const [candidateKey, candidate] of metrics) {
        if (candidate.lastAt < oldestAt) {
          oldestAt = candidate.lastAt
          oldestKey = candidateKey
        }
      }
      if (oldestKey) metrics.delete(oldestKey)
    }
    metric = {
      key,
      count: 0,
      success: 0,
      notModified: 0,
      warming: 0,
      error: 0,
      totalDurationMs: 0,
      maxDurationMs: 0,
      totalQueueWaitMs: 0,
      lastStatus: 0,
      lastAt: 0,
    }
    metrics.set(key, metric)
  }
  return metric
}

type RequestTimingConfig = {
  __kanbanRequestStartedAt?: unknown
  __kanbanQueueWaitMs?: unknown
} | undefined

function nowPerformanceMs(): number {
  if (typeof performance !== 'undefined' && typeof performance.now === 'function') {
    return performance.now()
  }
  return Date.now()
}

export function recordRequestMetric(
  url: string | undefined,
  status: number | undefined,
  config?: RequestTimingConfig,
): void {
  try {
    const key = normalizeRequestMetricKey(url ?? '')
    const normalizedStatus = typeof status === 'number' && Number.isFinite(status) ? status : -1
    const startedAt = typeof config?.__kanbanRequestStartedAt === 'number'
      ? config.__kanbanRequestStartedAt
      : null
    const queueWaitMs = typeof config?.__kanbanQueueWaitMs === 'number'
      ? Math.max(0, config.__kanbanQueueWaitMs)
      : 0
    const durationMs = startedAt === null ? 0 : Math.max(0, nowPerformanceMs() - startedAt)
    const metric = ensureMetric(key)
    metric.count += 1
    metric.lastStatus = normalizedStatus
    metric.lastAt = Date.now()
    metric.totalDurationMs += durationMs
    metric.maxDurationMs = Math.max(metric.maxDurationMs, durationMs)
    metric.totalQueueWaitMs += queueWaitMs
    if (normalizedStatus === 304) metric.notModified += 1
    else if (normalizedStatus === 202) metric.warming += 1
    else if (normalizedStatus >= 400 || normalizedStatus < 0) metric.error += 1
    else metric.success += 1

    if (DATA_DIAGNOSTICS_ENABLED) {
      // eslint-disable-next-line no-console
      console.debug(
        `[kanban-data] ${key} -> ${normalizedStatus} ${Math.round(durationMs)}ms`
        + (queueWaitMs > 1 ? ` (queue ${Math.round(queueWaitMs)}ms)` : ''),
      )
      publishMetrics()
    }
  } catch {
    // 诊断绝不能影响请求主流程。
  }
}

export function logPollDecision(
  source: string,
  decision: PollDelayDecision,
  extra: Record<string, unknown> = {},
): void {
  if (!DATA_DIAGNOSTICS_ENABLED) return
  try {
    const suffix = Object.entries(extra)
      .map(([key, value]) => `${key}=${String(value)}`)
      .join(' ')
    // eslint-disable-next-line no-console
    console.debug(
      `[kanban-poll] ${source} next=${decision.delayMs}ms reason=${decision.reason}`
      + (suffix ? ` ${suffix}` : ''),
    )
  } catch {
    // ignore
  }
}

function snapshotValue(metric: RequestMetric): RequestMetricSnapshot {
  return {
    ...metric,
    averageDurationMs: metric.count > 0 ? Math.round(metric.totalDurationMs / metric.count) : 0,
  }
}

export function getRequestMetricsSnapshot(): RequestMetricSnapshot[] {
  return [...metrics.values()]
    .map(snapshotValue)
    .sort((left, right) => right.count - left.count || left.key.localeCompare(right.key))
}

function publishMetrics(): void {
  try {
    ;(globalThis as typeof globalThis & { __kanbanDataMetrics?: unknown }).__kanbanDataMetrics = {
      enabled: true,
      updatedAt: new Date().toISOString(),
      scheduler: getRequestSchedulerStats(),
      requests: getRequestMetricsSnapshot(),
    }
  } catch {
    // 诊断绝不能影响请求主流程。
  }
}

export function resetRequestMetrics(): void {
  metrics.clear()
  try {
    delete (globalThis as typeof globalThis & { __kanbanDataMetrics?: unknown }).__kanbanDataMetrics
  } catch {
    // ignore
  }
}
