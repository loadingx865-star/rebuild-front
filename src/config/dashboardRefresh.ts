/** 看板前端 HTTP 数据轮询间隔（毫秒）。API 快照与 SMT 生产看板共用。 */
export const DASHBOARD_SNAPSHOT_REFRESH_MS = 10_000

/** 传输层与展示层共用的默认预热重试上限。 */
export const DASHBOARD_SNAPSHOT_MAX_WARMING_RETRIES = 60

/**
 * 数据持续过期时的补拉间隔（毫秒）。
 *
 * 跨过看板自己的 stale SLA 后，前端会先立即补拉一次；若后端仍未产出新快照，
 * 之后每隔该间隔继续补拉，直到 sourceUpdatedAt 恢复新鲜。
 */
export const DASHBOARD_STALE_BYPASS_RETRY_MS = 60_000

/**
 * 看板 routes / snapshot / 级联筛选等数据接口超时（毫秒）。
 * 测试环境首次拉 Oracle 快照常超过 10s；与 KBN-01 联调文档建议一致。
 */
export const DASHBOARD_HTTP_TIMEOUT_MS = 120_000

function envNumber(value: unknown, fallback: number, minimum = 0, maximum = Number.MAX_SAFE_INTEGER): number {
  const parsed = typeof value === 'number'
    ? value
    : typeof value === 'string' && value.trim() !== ''
      ? Number(value)
      : Number.NaN
  if (!Number.isFinite(parsed) || parsed < minimum || parsed > maximum) return fallback
  return parsed
}

/**
 * 轮询间隔随机抖动比例（0.1 = ±10%）。
 * 多块看板同时打开时避免同一相位集中请求；可通过 VITE_POLL_JITTER_RATIO 调整。
 */
export const DASHBOARD_POLL_JITTER_RATIO = envNumber(
  import.meta.env.VITE_POLL_JITTER_RATIO,
  0.1,
  0,
  0.5,
)

/**
 * 可见页长时间无交互/无新数据时的降频阶梯。
 *
 * 注意：新快照到达或用户交互都会重置空闲计时，因此持续变化的产线看板仍保持基础
 * 10s 节奏；只有真正静止的数据才会触发 30s/60s 降频（与 304 未变化退避取较大值）。
 */
export const DASHBOARD_POLL_IDLE_STEPS = [
  {
    afterMs: envNumber(import.meta.env.VITE_POLL_IDLE_STEP1_AFTER_MS, 10 * 60_000, 60_000),
    delayMs: envNumber(import.meta.env.VITE_POLL_IDLE_STEP1_DELAY_MS, 30_000, 0),
  },
  {
    afterMs: envNumber(import.meta.env.VITE_POLL_IDLE_STEP2_AFTER_MS, 30 * 60_000, 120_000),
    delayMs: envNumber(import.meta.env.VITE_POLL_IDLE_STEP2_DELAY_MS, 60_000, 0),
  },
] as const

/**
 * 看板数据请求（快照/路由/筛选目录）的全局并发上限。
 * 后端同为有限连接池，前端在浏览器侧先排队可避免同一用户瞬时打满。
 */
export const DASHBOARD_REQUEST_MAX_CONCURRENCY = envNumber(
  import.meta.env.VITE_REQUEST_MAX_CONCURRENCY,
  6,
  1,
  32,
)

/** 筛选目录类低优先级请求的并发上限，为快照/路由保留至少一半槽位。 */
export const DASHBOARD_REQUEST_MAX_LOW_CONCURRENCY = envNumber(
  import.meta.env.VITE_REQUEST_MAX_LOW_CONCURRENCY,
  3,
  1,
  32,
)
