/**
 * 中控看板「各线体累计实时达成情况」柱色分档 —— **唯一真值**（R67 / 2026-09-29）
 *
 * ## 为什么要有这个文件（需求 9 的根因）
 *
 * 用户 2026-09-29 报案：「各线体累计实时达成情况柱状图，**达成目标但是柱状图仍然显示为红色**；
 * 柱状图颜色实际值 ≤ 目标的 90% 才显示红色柱状图，阈值颜色逻辑审查有无参照右上角标签」。
 *
 * 实测（真实后端，`artifacts/r67-jump/`）证明**颜色与图不是同一套口径**：
 *
 * | 线体 | 图上柱子（实际=累计产出） | 图上白线（累计目标） | 柱/线 比值 | 后端 `achievementRate` | 改前柱色 |
 * |---|---|---|---|---|---|
 * | 24S03（三部二期·贴片） | 877 | 5440 | 16.1% | **11.96** | 红 |
 * | 23F05（一部二期2&3楼·组装） | 1422 | 1470 | **96.7%** | **101.57** | **绿**（柱子却比目标线矮！） |
 *
 * 即：`achievementRate` 是后端按 **UPH × 已生产工时** 算的「时间达成率」，分母与图上那根
 * 「累计目标」白线的 `currentTarget` **不是同一个数**，两者可以任意方向地不一致。
 * 于是现场出现「眼看柱子高过目标线，颜色却是红的」——而横幅右上角的图例写的是
 * 「累计目标 / 实际≥100% / 90%~100% / 实际≤90%」，即**图例定义的是「实际 vs 累计目标」**。
 *
 * 修法：**颜色一律按图上画出来的那两个数（实际、累计目标）分档**，与图例严格同口径；
 * 只有当目标 ≤ 0（图上不画白线、比值无定义）时才退回后端达成率，保持改动前的行为。
 *
 * ## 与「通用-中控」的关系（有意不统一的那一半）
 *
 * 同一段逻辑在 `CentralControlDashboard.vue` 里也有一份，**本轮只改 HMI 侧**：
 * 通用侧的「达成率」还同时出现在底部明细表的达成率列与 KPI 卡（`kpis.achievementRate`，
 * 同源后端字段），只改图会让同一屏出现两个不同的「达成率」；要改就三处一起改，
 * 属于另一轮需求，已记录为待裁定项（见 `docs/r67-central-2boards-20260929.md` §9）。
 *
 * ⚠️ 本文件是**新增文件**，只被两个中控看板引用，不在已过审闭包（144 文件）内。
 */

/** 三档柱色语义（颜色值由各看板自己的调色板给出）。 */
export type CentralBarTone = 'success' | 'warning' | 'danger'

/**
 * 图上达成率（百分比）= **累计产出 / 累计目标**。
 *
 * 与 `createLineAchievementOption` 画出来的一一对应：柱子取 `actual`、白线取 `target`。
 * `target <= 0`（图上不画白线）或非有限值时退回 `fallbackRate`（后端达成率），
 * 两者都没有才返回 0（与改动前的 `rate ?? 0` 一致，不会凭空变绿）。
 */
export function resolveBarAchievementRate(input: {
  actual: unknown
  target: unknown
  /** 后端下发的达成率（`achievementRate`）—— 只在图上比值无定义时使用。 */
  fallbackRate?: unknown
}): number {
  const target = Number(input.target)
  const actual = Number(input.actual)
  if (Number.isFinite(target) && target > 0 && Number.isFinite(actual)) {
    return (actual / target) * 100
  }
  const fallback = Number(input.fallbackRate)
  return Number.isFinite(fallback) ? fallback : 0
}

/**
 * 三档分档 —— 与两块中控看板**右上角图例的文字**同口径：
 * `实际≥100%` 绿/蓝 / `90%~100%` 黄/绿 / `实际≤90%` 红。
 *
 * ⚠️ 边界取「**恰好 90% 归红**」：图例写的是「实际≤90%」，`>` 与 `>=` 在这里是可见差异
 *    （HMI 侧 R55 就是这么定的，R67 再次确认「实际值 <= 目标的 90% 才显示红色」）。
 * ⚠️ 不要再按元素拆成两档（历史上「红/黄/绿」与图例不同色正是 R55 修过的问题）。
 */
export function resolveBarTone(rate: number): CentralBarTone {
  if (!Number.isFinite(rate)) return 'danger'
  if (rate >= 100) return 'success'
  if (rate > 90) return 'warning'
  return 'danger'
}

/**
 * 按**行数据**分档（两块看板的唯一入口）。与 `resolveBarTone(resolveBarAchievementRate(...))`
 * 只差一条特例 —— 用户 2026-09-29 清单里两块看板各写了一条（通用 #3 / HMI #2）：
 *
 * > 「累计目标值为 0 的情况，**属于实际大于目标**，显示蓝色（HMI：使用实际≥100% 颜色）」
 *
 * 字面语义就是 `actual / target = ∞`：目标为 0（或缺失）时没有任何目标可「未达成」，
 * 因此归入 `success` 档。改前这种情况会拿到后端那个分母不同的达成率（或 `rate ?? 0` 的 0）
 * 而被染成红色 —— 与图例的「实际≤90%」语义正好相反。
 *
 * ⚠️ 目标为 0、实际也为 0（未生产）时同样返回 `success`，但柱体高度为 0、看不见，无副作用。
 */
export function resolveBarToneForRow(input: {
  actual: unknown
  target: unknown
  fallbackRate?: unknown
}): CentralBarTone {
  const target = Number(input.target)
  if (!Number.isFinite(target) || target <= 0) return 'success'
  return resolveBarTone(resolveBarAchievementRate(input))
}
