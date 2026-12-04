type RecordValue = Record<string, unknown>

const ALL_LINES_LABEL = '全线'

function text(value: unknown): string {
  return typeof value === 'string' || typeof value === 'number' ? String(value).trim() : ''
}

function asRecord(value: unknown): RecordValue {
  return value && typeof value === 'object' ? (value as RecordValue) : {}
}

function asArray(value: unknown): RecordValue[] {
  return Array.isArray(value) ? value.filter((item): item is RecordValue => Boolean(item && typeof item === 'object')) : []
}

function firstText(row: RecordValue, ...keys: string[]): string {
  for (const key of keys) {
    const value = text(row[key])
    if (value) return value
  }
  return ''
}

function firstNumber(row: RecordValue, ...keys: string[]): number | null {
  for (const key of keys) {
    const value = row[key]
    if (value === null || value === undefined || (typeof value === 'string' && !value.trim())) continue
    const numeric = typeof value === 'number' ? value : Number(value)
    if (Number.isFinite(numeric)) return numeric
  }
  return null
}

export function resolveProductionProcessWipLineFilter(query: Record<string, unknown>): string | null {
  const values = text(query.line || query.lineCode || query.sscode).split(',').map((value) => value.trim()).filter(Boolean)
  if (values.some((value) => [ALL_LINES_LABEL, 'all_lines', 'all lines'].includes(value.toLowerCase()))) return null
  return values.filter((value, index) =>
    values.findIndex((candidate) => productionProcessWipLineMatches(candidate, value)) === index,
  ).join(',') || null
}

export function productionProcessWipLineMatches(left: string, right: string): boolean {
  return text(left).toLowerCase() === text(right).toLowerCase()
}

/** 空选表示全线；逗号分隔值与 Portal 多选控件、历史单选链接共用同一契约。 */
export function productionProcessWipLineIsSelected(line: string, selectedLines: string | null): boolean {
  return selectedLines === null
    || selectedLines.split(',').some((selected) => productionProcessWipLineMatches(line, selected))
}

function productionProcessWipOperationValue(ops: RecordValue, ...keys: string[]): number | null {
  for (const key of keys) {
    const direct = firstNumber(ops, key)
    if (direct !== null) return direct
    const match = Object.entries(ops).find(([name]) => name.toLowerCase() === key.toLowerCase())
    if (match) {
      const numeric = firstNumber(asRecord({ value: match[1] }), 'value')
      if (numeric !== null) return numeric
    }
  }
  return null
}

export function deriveProductionProcessWipOperationColumnOrderFromRows(rows: RecordValue[]): string[] {
  const ordered = new Map<string, number>()
  for (const row of rows) {
    const ops = asRecord(row.operationValues)
    for (const name of Object.keys(ops)) {
      const opName = String(name).trim()
      if (ordered.has(opName)) continue
      ordered.set(opName, ordered.size)
    }
  }
  return [...ordered.entries()]
    .sort((left, right) => left[1] - right[1])
    .map(([name]) => name)
}

export function resolveProductionProcessWipOperationColumnOrder(
  root: RecordValue,
  componentPayload: RecordValue,
  stationSeries: RecordValue[],
  rows: RecordValue[] = [],
): string[] {
  const operationColumns = [
    ...asArray(root.operationColumns),
    ...asArray(componentPayload.operationColumns),
  ]
  if (operationColumns.length > 0) {
    return [...operationColumns]
      .sort((left, right) => (firstNumber(left, 'sortNo') ?? 0) - (firstNumber(right, 'sortNo') ?? 0))
      .filter((column) => typeof column.opUnifiedName === 'string')
      .map((column) => typeof column.columnKey === 'string' ? column.columnKey : firstText(column, 'opUnifiedName'))
  }
  const fromSeries = stationSeries.filter((item) => typeof item.opUnifiedName === 'string')
    .map((item) => firstText(item, 'opUnifiedName'))
  if (fromSeries.length > 0) return fromSeries
  return deriveProductionProcessWipOperationColumnOrderFromRows(rows)
}

export function resolveProductionProcessWipDisplayLineCode(
  selectedLine: string | null,
  defaultLineCode: string,
  rows: RecordValue[],
): string {
  if (selectedLine && !selectedLine.includes(',')) return selectedLine
  // 多选只扩大查询范围；左图仍展示范围内的一条线体，沿用默认线体/最大 WIP 回退规则。
  rows = rows.filter((row) => productionProcessWipLineIsSelected(firstText(row, 'lineCode'), selectedLine))
  const normalizedDefault = defaultLineCode.trim()
  if (
    normalizedDefault
    && rows.some((row) => productionProcessWipLineMatches(firstText(row, 'lineCode'), normalizedDefault))
  ) {
    return normalizedDefault
  }
  let bestLine = ''
  let bestWip = -1
  for (const row of rows) {
    const line = firstText(row, 'lineCode')
    const wip = firstNumber(row, 'wipSum') ?? 0
    if (!line) continue
    if (wip > bestWip) {
      bestWip = wip
      bestLine = line
    }
  }
  if (bestLine) return bestLine
  return selectedLine ? selectedLine.split(',')[0]! : normalizedDefault || firstText(rows[0] || {}, 'lineCode')
}

export function buildProductionProcessWipStationWipForLine(
  rows: RecordValue[],
  lineCode: string,
  columnOrder: string[],
): { categories: string[]; values: Array<number | null> } {
  const wipByOp = new Map<string, number | null>()
  for (const column of columnOrder) {
    wipByOp.set(column, null)
  }
  for (const row of rows) {
    if (!productionProcessWipLineMatches(firstText(row, 'lineCode'), lineCode)) continue
    const ops = asRecord(row.operationValues)
    for (const column of columnOrder) {
      const value = productionProcessWipOperationValue(ops, column)
      if (value !== null) wipByOp.set(column, (wipByOp.get(column) ?? 0) + value)
    }
  }
  if (columnOrder.length === 0) {
    for (const row of rows) {
      if (!productionProcessWipLineMatches(firstText(row, 'lineCode'), lineCode)) continue
      const ops = asRecord(row.operationValues)
      for (const [name, value] of Object.entries(ops)) {
        const opName = String(name).trim()
        if (!opName && !('' in ops)) continue
        const numeric = firstNumber({ value }, 'value')
        if (numeric !== null) wipByOp.set(opName, (wipByOp.get(opName) ?? 0) + numeric)
        else if (!wipByOp.has(opName)) wipByOp.set(opName, null)
      }
    }
    const categories = [...wipByOp.keys()]
    return {
      categories,
      values: categories.map((column) => wipByOp.get(column) ?? null),
    }
  }
  return {
    categories: columnOrder,
    values: columnOrder.map((column) => wipByOp.get(column) ?? null),
  }
}

export function formatProductionProcessWipStationTitle(
  titleTemplate: string,
  factoryDisplayName: string,
  lineCode: string,
  moCode: string,
): string {
  const trimmedTemplate = titleTemplate.trim()
  if (trimmedTemplate) {
    return trimmedTemplate
      .replaceAll('{lineCode}', lineCode)
      .replaceAll('{moCode}', moCode)
  }
  const titleParts = [factoryDisplayName, lineCode, moCode].filter(Boolean)
  return titleParts.length > 0 ? `${titleParts.join(' ')} 工站WIP` : '工站WIP'
}

export function stationWipHasValues(stationWip: { values: Array<number | null> }): boolean {
  return stationWip.values.some((value) => value !== null && value > 0)
}

export function stationSeriesForLine(
  stationSeries: RecordValue[],
  lineCode: string,
  defaultLineCode: string,
): RecordValue[] {
  if (!productionProcessWipLineMatches(lineCode, defaultLineCode)) return []
  return stationSeries
}

/**
 * 明细行的最小形状：`.workOrder`（工单号）+ `.operationValues`（key = 工序列 columnKey）。
 *
 * 看板组件里 `ProjectInfoRow` 就是这个形状（`fetchProductionProcessWipSnapshot` 归一化后的结果），
 * 这里只声明用得到的两个字段，方便脱离 Vue 单测。
 */
export type WorkOrderStationWipRow = {
  workOrder: string
  line?: string
  operationValues: Record<string, number | null>
}

/**
 * 按**工单号**聚合左上角「工站WIP」柱图的数据（用户 2026-10-23：
 * 「点击明细表格工单列需要级联筛选对应数据的左上角工站WIP柱状图」+ 修正
 * 「还是要按工单号聚合」）。
 *
 * 与 `buildProductionProcessWipStationWipForLine()` 同一套聚合规则，只是把「按线体」换成
 * 「按工单」：同一个工单号可能挂在多条线体上（换线/拆分），所以是**纵向求和**，
 * 而不是取第一行。返回的 `categories` 直接用工序列的显示名，长度恒等于工序列数 ——
 * 这样切到工单视图后横向滚动条长度不会跳（与线体视图共用同一个滚动窗口）。
 *
 * 「选中」只是**数据口径**，不落成视觉态：工单号会重复，若给被点的工单号加高亮，
 * 表里同号的多行会一起亮，看起来像选中了多行 —— 所以行与单元格都不做选中样式。
 *
 * 没有任何一行匹配该工单时返回 `null`，由调用方回退到线体视图（避免把图清空）。
 */
export function buildStationWipForWorkOrder(
  rows: readonly WorkOrderStationWipRow[],
  workOrder: string,
  columns: ReadonlyArray<{ columnKey?: string; opUnifiedName: string }>,
): { categories: string[]; values: Array<number | null> } | null {
  const wanted = text(workOrder).toLowerCase()
  if (!wanted) return null
  const matched = rows.filter((row) => text(row.workOrder).toLowerCase() === wanted)
  if (matched.length === 0) return null

  return {
    categories: columns.map((column) => column.opUnifiedName),
    values: columns.map((column) => {
      const key = column.columnKey ?? column.opUnifiedName
      let total: number | null = null
      for (const row of matched) {
        const value = row.operationValues[key]
        if (typeof value === 'number' && Number.isFinite(value)) total = (total ?? 0) + value
      }
      return total
    }),
  }
}

/** 该工单号命中的明细行里，若全部属于同一条线体则返回该线体号，跨线体返回 `''`（标题不换线）。 */
export function resolveWorkOrderLine(
  rows: readonly WorkOrderStationWipRow[],
  workOrder: string,
): string {
  const wanted = text(workOrder).toLowerCase()
  if (!wanted) return ''
  const lines = new Set(
    rows
      .filter((row) => text(row.workOrder).toLowerCase() === wanted)
      .map((row) => text(row.line))
      .filter((line) => line !== ''),
  )
  return lines.size === 1 ? [...lines][0] ?? '' : ''
}

/**
 * 把「工站WIP」图标题里的工单号换成被点选的工单，保留后端/配置定义的标题格式。
 *
 * 例（Mock 契约 `titleTemplate: '{lineCode}线（{moCode}）工站WIP'`）：
 *   `34S08线（105THZ7L26721001ZB）工站WIP` + 点选 `105THZ7L26723999ZB`
 *   → `34S08线（105THZ7L26723999ZB）工站WIP`
 *
 * 为什么用「替换」而不是自己拼：标题模板由后端下发（工厂名、"线"后缀、括号形态都可能不同），
 * 前端只拿得到已经替换好的成品标题。优先在标题里找**当前表格已知的工单号**（同线体其它工单），
 * 找不到再退到「长字母数字串」的通用匹配，最后才是兜底拼接。
 */
export function buildWorkOrderStationTitle(
  baseTitle: string,
  workOrder: string,
  knownWorkOrders: readonly string[] = [],
  options: { line?: string; knownLines?: readonly string[] } = {},
): string {
  const target = text(workOrder)
  const line = text(options.line)
  const knownLines = (options.knownLines ?? [])
    .map((candidate) => text(candidate))
    .filter((candidate) => candidate.length >= 3)
    .sort((left, right) => right.length - left.length)
  // 明细行可能属于另一条线体（未按线体筛选时）：先把标题里的线体号换掉，
  // 否则会出现「标题写着 34S08、画的却是 34S09 那行的数据」。
  let base = typeof baseTitle === 'string' ? baseTitle : ''
  if (line && base) {
    const staleLine = knownLines.find((candidate) => candidate !== line && base.includes(candidate))
    if (staleLine) {
      // 线体号后面常跟「线」字，替换只换号、保留「线」。
      base = base.replace(new RegExp(`${staleLine.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?=线|\\s|$)`), line)
    }
  }
  if (!target) return base
  if (!base) return `${target} 工站WIP`

  const candidates = knownWorkOrders
    .map((candidate) => text(candidate))
    .filter((candidate) => candidate.length >= 4 && candidate.toLowerCase() !== target.toLowerCase())
    .sort((left, right) => right.length - left.length)
  const knownHit = candidates.find((candidate) => base.includes(candidate))
  if (knownHit) return base.replace(knownHit, target)

  // 通用兜底：标题里第一个「≥6 位的字母数字串」大概率就是工单号（如 105THZ7L26721D81ZB）。
  const generic = base.match(/[0-9A-Z]{6,}/i)
  if (generic) return base.replace(generic[0], target)

  return `${target} ${base}`.trim()
}
