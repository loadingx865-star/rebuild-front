/**
 * 看板快照轮询的“数据未变化”退避策略。
 *
 * 基础轮询间隔由各看板配置（默认 10s）。连续收到 3 次 304/未变化后
 * 拉长到 30s，连续 6 次后拉长到 60s；任何一次数据变化立即回到基础间隔。
 *
 * 供通用快照 hook、线体看板 hook 和 ESD 面板共用，避免三处策略漂移。
 */
export const DASHBOARD_UNCHANGED_BACKOFF_STEPS = [
  { at: 3, delayMs: 30_000 },
  { at: 6, delayMs: 60_000 },
] as const

export function unchangedBackoffDelayMs(streak: number): number {
  let delayMs = 0
  for (const step of DASHBOARD_UNCHANGED_BACKOFF_STEPS) {
    if (streak >= step.at) delayMs = step.delayMs
  }
  return delayMs
}
