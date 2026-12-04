/**
 * 中控明细「计划数量 / 当前目标 / 当前投入 / 当前产出 / 达成率 / PY / FPY」的线体看板口径。
 *
 * 用户口径（2026-10-26）：中控-通用取线体-通用，中控-HMI 取线体-HMI；这些值不再由中控
 * 后端那套 C# 明细 SQL 计算，而是直接复用线体看板的快照适配结果，保证两张看板同源同值。
 *
 * 本模块只做**纯映射**：入参是 `adaptKbn01SnapshotToSmtProduction` 的输出，不发请求、不碰
 * window，便于用真实快照做不启动浏览器的数据模块检查。
 */
import type { SmtProductionResponse } from '@/types/smtProduction'

export interface CentralLineBoardMetric {
  plan?: number
  currentTarget?: number
  input?: number
  output?: number
  achievementRate?: number
  py?: number
  fpy?: number
}

export type CentralLineBoardVariant = 'GENERAL' | 'HMI'

function finite(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}

/**
 * 线体看板页面显示的达成率：
 *   · 通用：C# `KanBanDetail_D5.js` 的 `floor(产出 / 投入 * 10000) / 100`；
 *   · HMI：`XMKB_ZZ.js` 的 `floor(累计产出 / TotalTarget * 10000) / 100`。
 * 分母为 0 时与页面一致：通用记 0，HMI 记无值（页面显示「—」）。
 */
function displayedAchievementRate(
  variant: CentralLineBoardVariant,
  output: number | undefined,
  input: number | undefined,
  currentTarget: number | undefined,
): number | undefined {
  if (output === undefined) return undefined
  const denominator = variant === 'HMI' ? currentTarget : input
  if (denominator === undefined) return undefined
  if (denominator === 0) return variant === 'HMI' ? undefined : 0
  return Math.floor((output / denominator) * 10_000) / 100
}

export function extractCentralLineBoardMetric(
  response: SmtProductionResponse,
  variant: CentralLineBoardVariant,
): CentralLineBoardMetric | null {
  const a1 = response.regions.a1
  if (!a1) return null
  const plan = finite(a1.dailyTarget)
  const currentTarget = finite(a1.currentTarget)
  const input = finite(a1.totalInput)
  const output = finite(a1.currentOutput)
  const achievementRate = displayedAchievementRate(variant, output, input, currentTarget)
  const a9 = response.regions.a9
  const yields = a9 && a9.variant === 'DUAL_TOP3'
    ? { py: finite(a9.finalYield), fpy: finite(a9.firstPassYield) }
    : { py: undefined, fpy: undefined }
  return {
    plan,
    currentTarget,
    input,
    output,
    achievementRate,
    ...yields,
  }
}

/**
 * 把线体看板指标覆盖到中控明细行。
 *
 * 只覆盖线体看板实际给出的字段；线体看板没有该项（例如维修布局没有 PY/FPY 环）时保留中控
 * 原值，避免把可用数据清空。指标缺失（预热/无权限）时不传 metric，保持中控原值。
 */
export function applyCentralLineBoardMetric<T extends {
  plannedQty?: number
  currentTarget?: number
  currentInput?: number
  currentOutput?: number
  achievementRate?: number
  py?: number
  fpy?: number
}>(row: T, metric?: CentralLineBoardMetric): T {
  if (!metric) return row
  return {
    ...row,
    ...(metric.plan === undefined ? {} : { plannedQty: metric.plan }),
    ...(metric.currentTarget === undefined ? {} : { currentTarget: metric.currentTarget }),
    ...(metric.input === undefined ? {} : { currentInput: metric.input }),
    ...(metric.output === undefined ? {} : { currentOutput: metric.output }),
    ...(metric.achievementRate === undefined ? {} : { achievementRate: metric.achievementRate }),
    ...(metric.py === undefined ? {} : { py: metric.py }),
    ...(metric.fpy === undefined ? {} : { fpy: metric.fpy }),
  }
}

/** `20261026` → `2026-10-26`；已经带分隔符或非法值原样返回空串。 */
export function formatCentralShiftDay(value: unknown): string {
  const text = String(value ?? '').trim()
  if (!/^\d{8}$/.test(text)) return ''
  return `${text.slice(0, 4)}-${text.slice(4, 6)}-${text.slice(6, 8)}`
}
