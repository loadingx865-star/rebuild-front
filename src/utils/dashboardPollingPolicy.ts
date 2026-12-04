/**
 * 看板前端轮询策略的纯函数集合。
 *
 * 所有使用 setTimeout 轮询的数据模块（通用快照、SMT 生产、KBN-01 ESD、WebSocket
 * 降级轮询）共用这一份策略，避免各自漂移：
 *   · 可见且活跃：基础间隔（默认 10s）；
 *   · 数据未变化：304 退避到 30s / 60s；
 *   · 长时间无交互且无新数据：按阶梯降频到 30s / 60s；
 *   · 页面隐藏：暂停（由各调用方决定是否可在隐藏时保留最低频轮询）；
 *   · 所有正常轮询附加 ±10% 随机抖动，避免多客户端同相位尖峰；
 *   · 服务端 Retry-After 只作为下限，不会被抖动缩短。
 */
import {
  DASHBOARD_POLL_IDLE_STEPS,
  DASHBOARD_POLL_JITTER_RATIO,
} from '@/config/dashboardRefresh'

export type PollDelayReason = 'base' | 'unchanged' | 'idle' | 'retry-after' | 'paused'

export interface PollDelayDecision {
  delayMs: number
  baseDelayMs: number
  unchangedDelayMs: number
  idleDelayMs: number
  minimumDelayMs: number
  reason: PollDelayReason
  /** 页面隐藏且策略要求暂停。 */
  paused: boolean
}

export interface PollDelayInput {
  baseMs: number
  minimumMs?: number
  unchangedDelayMs?: number
  idleDelayMs?: number
  hidden?: boolean
  random?: () => number
  jitterRatio?: number
}

function finiteNonNegative(value: number | undefined, fallback = 0): number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : fallback
}

function clampSample(sample: number): number {
  if (!Number.isFinite(sample)) return 0.5
  return Math.min(1, Math.max(0, sample))
}

/** 对称抖动：random=0 → 1-ratio，random=0.5 → 1.0，random=1 → 1+ratio。 */
export function jitterDelayMs(
  baseMs: number,
  random: () => number = Math.random,
  ratio: number = DASHBOARD_POLL_JITTER_RATIO,
): number {
  const base = finiteNonNegative(baseMs)
  if (base === 0) return 0
  const boundedRatio = Math.min(0.5, Math.max(0, finiteNonNegative(ratio)))
  let sample = 0.5
  try {
    sample = clampSample(random())
  } catch {
    sample = 0.5
  }
  return Math.max(0, Math.round(base * (1 + (sample * 2 - 1) * boundedRatio)))
}

/** 空闲降频：命中阶梯时返回对应间隔，否则 0。 */
export function idlePollDelayMs(
  idleMs: number,
  steps: readonly { afterMs: number; delayMs: number }[] = DASHBOARD_POLL_IDLE_STEPS,
): number {
  const idle = finiteNonNegative(idleMs)
  let delay = 0
  for (const step of steps) {
    if (idle >= step.afterMs) delay = Math.max(delay, finiteNonNegative(step.delayMs))
  }
  return delay
}

export function isIdleDegraded(
  idleMs: number,
  steps: readonly { afterMs: number; delayMs: number }[] = DASHBOARD_POLL_IDLE_STEPS,
): boolean {
  return idlePollDelayMs(idleMs, steps) > 0
}

/**
 * 计算下一次轮询间隔。
 *
 * 取「基础间隔 / 304 未变化退避 / 空闲降频」的最大值后加抖动，再以服务端
 * Retry-After（minimumMs）为下限。隐藏页默认暂停；调用方若允许隐藏轮询，
 * 应传入 hidden=false 并自行提供更低频率的 baseMs。
 */
export function resolvePollDelayMs(input: PollDelayInput): PollDelayDecision {
  const baseDelayMs = finiteNonNegative(input.baseMs)
  const unchangedDelayMs = finiteNonNegative(input.unchangedDelayMs)
  const idleDelayMs = finiteNonNegative(input.idleDelayMs)
  const minimumDelayMs = finiteNonNegative(input.minimumMs)
  if (input.hidden) {
    return {
      delayMs: 0,
      baseDelayMs,
      unchangedDelayMs,
      idleDelayMs,
      minimumDelayMs,
      reason: 'paused',
      paused: true,
    }
  }
  const interval = Math.max(baseDelayMs, unchangedDelayMs, idleDelayMs)
  const jittered = jitterDelayMs(interval, input.random, input.jitterRatio)
  const delayMs = Math.max(minimumDelayMs, jittered)
  const reason: PollDelayReason = minimumDelayMs > 0 && minimumDelayMs >= jittered
    ? 'retry-after'
    : idleDelayMs > 0 && idleDelayMs >= Math.max(baseDelayMs, unchangedDelayMs)
      ? 'idle'
      : unchangedDelayMs > 0 && unchangedDelayMs > baseDelayMs
        ? 'unchanged'
        : 'base'
  return {
    delayMs,
    baseDelayMs,
    unchangedDelayMs,
    idleDelayMs,
    minimumDelayMs,
    reason,
    paused: false,
  }
}

/**
 * 普通 HTTP 错误的退避：基础间隔 × 连续失败次数（封顶），加抖动，
 * 且不小于服务端 Retry-After。
 */
export function transientFailureDelayMs(
  streak: number,
  baseMs: number,
  capMs: number,
  retryAfterMs?: number,
  random: () => number = Math.random,
): number {
  const normalizedStreak = Number.isFinite(streak) ? Math.max(1, Math.floor(streak)) : 1
  const base = finiteNonNegative(baseMs)
  const cap = Math.max(base, finiteNonNegative(capMs, base))
  const clientDelay = Math.min(cap, base * Math.min(normalizedStreak, 6))
  const jittered = jitterDelayMs(clientDelay, random)
  return Math.max(finiteNonNegative(retryAfterMs), jittered)
}

/** 交互事件（节流由调用方处理）：只用于重置空闲计时。 */
export const DASHBOARD_POLL_INTERACTION_EVENTS = [
  'pointerdown',
  'keydown',
  'wheel',
  'touchstart',
] as const

/** 交互触发的补拉节流，避免一次点击产生 pointerdown/keydown 多次刷新。 */
export const DASHBOARD_POLL_INTERACTION_REFRESH_THROTTLE_MS = 2_000

export function isPageHidden(): boolean {
  if (typeof document === 'undefined') return false
  const state = (document as unknown as { visibilityState?: string }).visibilityState
  if (typeof state === 'string') return state === 'hidden' || state === 'prerender'
  return Boolean((document as unknown as { hidden?: boolean }).hidden)
}
