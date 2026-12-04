/**
 * A8「FPY/PY 明细」——线体看板「主要工站产能达成」下方那张表的**纯逻辑层**。
 *
 * 抽成纯函数的理由：这两条规则都是客户**逐字裁定**的口径，而且都真的出过错
 * （2026-09-28 用户再次上报），放在 `.vue` 里只能靠肉眼截图验收。
 * 契约测试：`scripts/validate-smt-yield-table.mts`。
 *
 * ── 规则一：着色（用户原话）─────────────────────────────────────────────
 *   「FPY < FPY目标：红色；PY < PY目标：红色；
 *      FPY/PY 数值**高于目标值不变色**，低于目标值字体要变为红色」
 * ⇒ 只由「显示中的那一格」与它自己的目标比较决定：
 *    · 实际 <  目标 → 红（`bad`）
 *    · 实际 ≥  目标（**含相等**）→ 不变色
 *    · 任一侧无有效数值 → 不变色
 *
 * ⚠️ **不得回落到静态兜底表的 tone**：那张表（`smtLineBoardStaticTables`）是按
 * 「静态列顺序」下标命中的，而这里的列**已按差值重排**、数量也可能不同
 * （真实数据 4 列 vs 静态表 6 列）。回落到它会把好值染红、把「—」也染红。
 * 实测反例（真实后端 2026-09-28）：
 *   · 22F03：FPY `99.49%`（目标 98.12%）、PY `100.1%`（目标 99.50%）被误染红；
 *   · 22C22（该线无良率数据）：表里全是「—」，却有 3 格是红的。
 * 兜底底色**只在真的显示兜底值的时候**才允许使用（见 `usingFallbackValue`）。
 *
 * ── 规则二：排序（用户原话）─────────────────────────────────────────────
 *   「线体看板良率表格，需要按（FPY/PY 目标值 − 实际值）的差值大小降序排列，
 *     差异越大的工站排在表格最前面，快速定位良率缺口最大工序」
 * ⇒ 主键 = FPY（目标 − 实际）降序；**次级键** = PY（目标 − 实际）降序
 *   （FPY 差值相同的工位再用 PY 分先后）；两者都取不到有效数值的排最后；
 *   完全并列时保持接口返回顺序（稳定排序）。见 `sortYieldRowsByGapDesc()`。
 *
 * ── 规则三：表格列序（2026-09-29 客户新口径，覆盖 0929 #5 的「工序号顺序」）──
 *   「主要工站产能达成下方的表格：按照 PY 实际值 − 目标值，最小的靠前排序」
 * ⇒ (PY 实际 − PY 目标) **升序**；无值排最后；稳定排序。见 `sortYieldRowsByPyGapAsc()`。
 *   仅用于 A8 **表格**；图表（产能）仍用规则四的工序号顺序。
 */

/** 只约束排序/着色真正读到的字段，其余字段原样透传（保持泛型）。 */
export interface SmtYieldGapRow {
  readonly fpyTarget?: unknown
  readonly fpy?: unknown
  readonly pyTarget?: unknown
  readonly finalYield?: unknown
}

/** 单元格底色：`bad` = 低于目标（红）；`undefined` = 不变色。 */
export type SmtYieldTone = 'bad' | undefined

function toFiniteNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

/**
 * 目标 − 实际；任一侧无有效数值时返回 `null`（排序时排到最后）。
 */
export function yieldGapOf(target: unknown, actual: unknown): number | null {
  const targetValue = toFiniteNumber(target)
  const actualValue = toFiniteNumber(actual)
  return targetValue === null || actualValue === null ? null : targetValue - actualValue
}

/** 差值降序；`null`（无有效数值）排在最后，避免比较结果出现 NaN。 */
export function compareYieldGapDesc(left: number | null, right: number | null): number {
  if (left === null && right === null) return 0
  if (left === null) return 1
  if (right === null) return -1
  return right - left
}

/**
 * A8 行的展示顺序：FPY（目标−实际）差值降序 → PY（目标−实际）差值降序 → 原始顺序。
 *
 * ⚠️ 该方法同时服务 **A8 表格的列**与 **主要工站产能图**（两者必须同序，
 * 否则同一工位在图与表里位置不同，看板读数会错位）。
 */
export function sortYieldRowsByGapDesc<T extends SmtYieldGapRow>(rows: readonly T[]): T[] {
  return rows
    .map((row, index) => ({ row, index }))
    .sort((left, right) => {
      const fpyOrder = compareYieldGapDesc(
        yieldGapOf(left.row.fpyTarget, left.row.fpy),
        yieldGapOf(right.row.fpyTarget, right.row.fpy),
      )
      if (fpyOrder !== 0) return fpyOrder
      const pyOrder = compareYieldGapDesc(
        yieldGapOf(left.row.pyTarget, left.row.finalYield),
        yieldGapOf(right.row.pyTarget, right.row.finalYield),
      )
      return pyOrder !== 0 ? pyOrder : left.index - right.index
    })
    .map((entry) => entry.row)
}

/**
 * A8 行的展示顺序（0929 口径）：按调用方给定的**工序号固定顺序**排列。
 *
 * 与 `sortYieldRowsByGapDesc()` 互斥：后者是 2026-09-28 的「缺口降序」口径，
 * 2026-09-29 用户改判为「工序号顺序」（见 `SMT_STATION_DISPLAY_ORDER`）。
 * 两个函数都保留：纯函数单测对后者仍然有效，渲染器改用本函数。
 *
 * 规则：表内工位按 `order` 下标升序；表外工位（不在 order 里）保持接口返回顺序，
 * 稳定排在所有已知工位之后。
 */
export function sortYieldRowsByStationOrder<
  T extends { readonly station?: unknown },
>(rows: readonly T[], order: readonly string[]): T[] {
  const rank = new Map<string, number>()
  for (let index = 0; index < order.length; index += 1) {
    const station = order[index]
    if (typeof station === 'string' && !rank.has(station)) rank.set(station, index)
  }
  const fallbackRank = order.length
  return rows
    .map((row, index) => ({ row, index }))
    .sort((left, right) => {
      const leftName = typeof left.row.station === 'string' ? left.row.station : ''
      const rightName = typeof right.row.station === 'string' ? right.row.station : ''
      const leftRank = rank.get(leftName) ?? fallbackRank
      const rightRank = rank.get(rightName) ?? fallbackRank
      if (leftRank !== rightRank) return leftRank - rightRank
      return left.index - right.index
    })
    .map((entry) => entry.row)
}

/**
 * HMI 主要工站产能/良率图（2026-10-21 用户口径）：按接口下发的**工序序号**升序。
 * 无序号的行（旧快照/mock）稳定排在最后；全都没有序号时由调用方回退静态工站顺序。
 */
export function sortYieldRowsByOperationSequence<
  T extends { readonly opSequence?: unknown },
>(rows: readonly T[]): T[] {
  return rows
    .map((row, index) => ({ row, index }))
    .sort((left, right) => {
      const leftSequence = toFiniteNumber(left.row.opSequence)
      const rightSequence = toFiniteNumber(right.row.opSequence)
      if (leftSequence === null && rightSequence === null) return left.index - right.index
      if (leftSequence === null) return 1
      if (rightSequence === null) return -1
      if (leftSequence !== rightSequence) return leftSequence - rightSequence
      return left.index - right.index
    })
    .map((entry) => entry.row)
}

/**
 * 2026-10-24 用户报障：HMI「主要工站产能达成及良率达成」柱状图“排序时对时不对”。
 *
 * `opSequence` 取自当前在制工单的路线（TBLROUTE2OP）；切换工单后路线可能不包含全部良率
 * 工序（例如 23S02 的 A02 工单路线只有 PCB_INPUTA/PCB_INPUTB/SVI），大量序号为空，
 * 前端按序号排序时会把 SVI 提到最前。C# 图表始终使用 TBLdemoCustomerOPFPY 的配置顺序
 * （list3 / ORDERINDEX），与当前工单无关。序号不完整时按接口下发的 capacityRows 顺序
 * 对齐，保证跨工单稳定且与 C# 一致。
 *
 * 返回 `null` 表示没有任何行能按产能顺序对齐，由调用方继续回退静态工站顺序。
 */
export function sortYieldRowsByCapacityOrder<
  T extends { readonly opcode?: unknown },
>(rows: readonly T[], capacityRows: readonly { readonly opcode?: unknown }[]): T[] | null {
  const rank = new Map<string, number>()
  for (let index = 0; index < capacityRows.length; index += 1) {
    const opcode = normalizedOpcode(capacityRows[index]?.opcode)
    if (opcode && !rank.has(opcode)) rank.set(opcode, index)
  }
  if (rank.size === 0) return null
  if (!rows.some((row) => rank.has(normalizedOpcode(row.opcode)))) return null
  const fallbackRank = capacityRows.length
  return rows
    .map((row, index) => ({ row, index }))
    .sort((left, right) => {
      const leftRank = rank.get(normalizedOpcode(left.row.opcode)) ?? fallbackRank
      const rightRank = rank.get(normalizedOpcode(right.row.opcode)) ?? fallbackRank
      if (leftRank !== rightRank) return leftRank - rightRank
      return left.index - right.index
    })
    .map((entry) => entry.row)
}

function normalizedOpcode(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

/**
 * 「PY 实际值 − PY 目标值」；任一侧无有效数值时返回 `null`（排序时排到最后）。
 */
export function yieldActualMinusTarget(actual: unknown, target: unknown): number | null {
  const actualValue = toFiniteNumber(actual)
  const targetValue = toFiniteNumber(target)
  return actualValue === null || targetValue === null ? null : actualValue - targetValue
}

/**
 * A8 **表格**的列序（2026-09-29 客户新口径，覆盖 0929 #5 的「工序号顺序」）：
 * 「按照 PY 实际值 − 目标值，最小的靠前排序」——
 * 即 (finalYield − pyTarget) **升序**，缺口最大（差值为负最多）的工站排最前，
 * 便于快速定位 PY 达成最差的工序。
 *
 * 规则：
 *   · 主键 = PY（实际 − 目标）升序；
 *   · 任一侧无有效数值 → 排在所有有值工站之后；
 *   · 完全并列时保持接口返回顺序（稳定排序）。
 *
 * ⚠️ **只服务 A8 表格**。主要工站产能图（投入/产出达成）仍按
 * `sortYieldRowsByStationOrder()`（工序号顺序）—— 图与表度量不同（图=产能、表=良率），
 * 不同序是预期行为，勿把本函数接到图表上。
 */
export function sortYieldRowsByPyGapAsc<T extends SmtYieldGapRow>(rows: readonly T[]): T[] {
  return rows
    .map((row, index) => ({ row, index }))
    .sort((left, right) => {
      const leftDiff = yieldActualMinusTarget(left.row.finalYield, left.row.pyTarget)
      const rightDiff = yieldActualMinusTarget(right.row.finalYield, right.row.pyTarget)
      if (leftDiff === null && rightDiff === null) return left.index - right.index
      if (leftDiff === null) return 1
      if (rightDiff === null) return -1
      if (leftDiff !== rightDiff) return leftDiff - rightDiff
      return left.index - right.index
    })
    .map((entry) => entry.row)
}

export interface ResolveYieldCellToneOptions {
  /** 该格按接口数据算出来的实际值（无值为 `undefined`/`null`）。 */
  value: unknown
  /** 该格自己的目标值；「目标」行本身没有目标，传 `undefined`。 */
  target?: unknown
  /** 本格是否**正在显示静态兜底值**（接口无值 且 数据源为 mock 演示）。 */
  usingFallbackValue: boolean
  /** 静态兜底值自带的底色（仅当它自己被显示时才允许透出）。 */
  fallbackTone?: SmtYieldTone
}

/**
 * 单元格底色。规则见文件头「规则一」——**只由比较决定**，不做任何位置性回退。
 */
export function resolveYieldCellTone(options: ResolveYieldCellToneOptions): SmtYieldTone {
  const { value, target, usingFallbackValue, fallbackTone } = options
  // 只有「兜底值正在被显示」时，兜底色才成立（此时 value/target 必为空）。
  if (usingFallbackValue) return fallbackTone
  const actual = toFiniteNumber(value)
  const targetValue = toFiniteNumber(target)
  if (actual === null || targetValue === null) return undefined
  return actual < targetValue ? 'bad' : undefined
}
