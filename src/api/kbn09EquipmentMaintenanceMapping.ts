import {
  equipmentMaintenanceWorkshopLabelsMatch,
  normalizeEquipmentMaintenanceSscode,
} from './kbn09EquipmentMaintenanceMesDiscovery'

type RecordValue = Record<string, unknown>

export const EQUIPMENT_MAINTENANCE_SHIFTS = ['白班', '夜班'] as const

/** User-confirmed factory time: day [08:00, 20:00), night otherwise; CYCLE is unchanged. */
export function currentEquipmentMaintenanceShift(now = new Date()): string {
  const hour = Number(new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Shanghai', hour: '2-digit', hour12: false,
  }).format(now))
  return hour >= 8 && hour < 20 ? '白班' : '夜班'
}

export function resolveEquipmentMaintenanceShift(value: unknown, now = new Date()): string {
  const tokens = (Array.isArray(value) ? value : [value])
    .flatMap((item) => String(item ?? '').split(/[,，;；|]/))
    .map((item) => item.trim())
    .map((item) => item === 'D' ? '白班' : item === 'N' ? '夜班' : item)
  const selected = EQUIPMENT_MAINTENANCE_SHIFTS.filter((shift) => tokens.includes(shift))
  return selected.length > 0 ? selected.join(',') : currentEquipmentMaintenanceShift(now)
}

export function withEquipmentMaintenanceShiftDefault(
  values: Record<string, string>, now = new Date(),
): Record<string, string> {
  return { ...values, shift: resolveEquipmentMaintenanceShift(values.shift, now) }
}

/** An absent projection is an old/incomplete payload; an empty array is a valid empty shift. */
export function equipmentMaintenanceShiftLines(
  payload: RecordValue, shift: string,
): RecordValue[] | null {
  const variants = payload.shiftLines
  const lines = variants && typeof variants === 'object'
    ? (variants as RecordValue)[shift] : undefined
  return Array.isArray(lines) ? asArray(lines) : null
}

function text(value: unknown): string {
  return typeof value === 'string' || typeof value === 'number' ? String(value) : ''
}

function firstText(record: RecordValue, ...keys: string[]): string {
  for (const key of keys) {
    const value = text(record[key]).trim()
    if (value) return value
  }
  return ''
}

function asArray(value: unknown): RecordValue[] {
  return Array.isArray(value)
    ? value.filter((item): item is RecordValue => Boolean(item && typeof item === 'object'))
    : []
}

function parseEquipmentMaintenanceRate(value: unknown): number {
  const match = text(value).match(/[-+]?\d+(?:\.\d+)?/)
  return match ? Number(match[0]) : 0
}

/** KBN-09 snapshot lines use `sscode` + `processes`; map to dashboard tree nodes. */
export function mapEquipmentMaintenanceLineRows(lines: RecordValue[]): unknown[] {
  return lines.map((line, lineIndex) => {
    const lineCode = firstText(line, 'sscode', 'lineCode', 'line', 'name', 'lineName')
    return {
      id: lineCode || `line-${lineIndex}`,
      name: lineCode,
      children: asArray(line.processes).map((process, processIndex) => ({
        id: text(process.processIndex) || `${lineIndex}-${processIndex}`,
        name: firstText(process, 'processName', 'name', 'equipmentName', 'deviceName'),
        status: firstText(process, 'status', 'maintainStatus'),
        displayStatus: firstText(process, 'status', 'displayStatus', 'maintainStatus'),
      })),
    }
  })
}

/** MQY snapshot lines use `sscode` + month/quarter/year period blocks. */
export function mapEquipmentMaintenanceMqyLineRows(lines: RecordValue[]): unknown[] {
  const periodDefs = [
    { key: 'month', label: '月保养' },
    { key: 'quarter', label: '季度保养' },
    { key: 'year', label: '年度保养' },
  ] as const

  return lines.map((line, lineIndex) => {
    const lineCode = firstText(line, 'sscode', 'lineCode', 'line', 'name', 'lineName')
    return {
      id: lineCode || `line-${lineIndex}`,
      name: lineCode,
      children: periodDefs.map((period) => {
        const block = (line[period.key] && typeof line[period.key] === 'object'
          ? line[period.key]
          : {}) as RecordValue
        return {
          id: `${lineCode || lineIndex}-${period.key}`,
          name: period.label,
          status: firstText(block, 'status', 'maintainStatus') || 'pending',
          displayStatus: firstText(block, 'status', 'displayStatus', 'maintainStatus') || 'pending',
          lastDate: firstText(block, 'lastDay', 'lastDate'),
          plannedDate: firstText(block, 'planDay', 'plannedDate'),
        }
      }),
    }
  })
}

export function mapEquipmentMaintenancePeriodicPlans(plans: RecordValue): unknown[] {
  const hasAggregateRates = Boolean(
    text(plans.yearRate) || text(plans.quarterRate) || text(plans.monthRate),
  )
  if (!hasAggregateRates) {
    return asArray(plans.lines || plans.rows || plans.items)
  }
  return [
    { key: 'annual', label: '年度保养', completionRate: parseEquipmentMaintenanceRate(plans.yearRate), status: 'auditOk' },
    { key: 'quarterly', label: '季度保养', completionRate: parseEquipmentMaintenanceRate(plans.quarterRate), status: 'auditOk' },
    { key: 'monthly', label: '月保养', completionRate: parseEquipmentMaintenanceRate(plans.monthRate), status: 'auditOk' },
  ]
}

export type EquipmentMaintenanceTreeNode = {
  id: string
  name: string
  status?: string
  displayStatus?: string
  children?: EquipmentMaintenanceTreeNode[]
}

export function parseEquipmentMaintenanceLineValues(query: Record<string, unknown>): string[] {
  const raw = query.line ?? query.lineCode ?? query.sscode
  if (Array.isArray(raw)) {
    return [...new Set(raw.map((value) => text(value)).filter(Boolean))]
  }
  const scalar = text(raw)
  if (!scalar) return []
  return [...new Set(scalar.split(',').map((value) => value.trim()).filter(Boolean))]
}

/**
 * 把「选中的制程段」解析成**真正可以用于过滤的**值。
 *
 * 为什么需要它：`filterEquipmentMaintenanceTreeByProcessSection` 在选中值于 TBLSS 里
 * 无匹配时会把整棵树清成 `[]`；而 TBLSS（MES 发现）是**异步**到达的，于是表现为
 * 「首帧先显示全部线体 → TBLSS 到达后整片筛空 → 暂无设备点检数据」。
 * 实测（2026-09-27，NC/42 南昌-SMT）：TBLSS 只有 `贴片`，选中 `预组` 时 14 条 → 0 条。
 *
 * 用户 2026-09-27 裁定：**无效制程段就摈弃它** —— 显示全部线体并提示，
 * 而不是把看板整片筛空（那会让人误以为「没有点检数据」）。
 *
 * ⚠️ `tblssLines` 为空时**不判定**：此时「无匹配」只说明还没加载完，
 * 把合法值误判成无效会让筛选时有时无。
 *
 * @returns 可安全用于过滤的制程段；选中值无效时返回 `''`（= 不按制程段过滤）
 */
export function resolveEffectiveProcessSection(
  selected: unknown,
  tblssLines: ReadonlyArray<{ processSection?: unknown }> = [],
): string {
  const value = text(selected)
  if (!value) return ''
  if (tblssLines.length === 0) return value
  const available = tblssLines.some((line) => text(line.processSection) === value)
  return available ? value : ''
}

/** Portal MES/AMS 筛选：线体列按 discovery 返回的 SSCODE + 车间 + 制程段过滤。 */
export function filterEquipmentMaintenanceTreeByProcessSection(
  tree: EquipmentMaintenanceTreeNode[],
  processSection: unknown,
  tblssLines: Array<{ sscode: string; processSection: string; workshop?: string }> = [],
  workshop?: unknown,
  options: {
    workshopAlreadyScoped?: boolean
    mesFilterPending?: boolean
    fullTblssLines?: Array<{ sscode: string; processSection: string; workshop?: string }>
    line?: unknown
  } = {},
): EquipmentMaintenanceTreeNode[] {
  const selectedWorkshop = text(workshop).trim()
  const selectedProcessSection = text(processSection).trim()
  const selectedLine = text(options.line).trim()
  const workshopAlreadyScoped = options.workshopAlreadyScoped === true
  const hasWorkshopFilter = Boolean(selectedWorkshop || workshopAlreadyScoped)
  const hasMesFilter = Boolean(hasWorkshopFilter || selectedProcessSection || selectedLine)
  if (!hasMesFilter) return tree
  if (options.mesFilterPending) return tree

  const fullLines = options.fullTblssLines ?? tblssLines
  const scopedLines = workshopAlreadyScoped ? tblssLines : fullLines

  let filtered: EquipmentMaintenanceTreeNode[]

  if (workshopAlreadyScoped) {
    if (scopedLines.length === 0) return []
    const allowed = new Set(
      scopedLines
        .map((line) => normalizeEquipmentMaintenanceSscode(line.sscode))
        .filter(Boolean),
    )
    filtered = tree.filter((line) => {
      const key = normalizeEquipmentMaintenanceSscode(line.id ?? line.name)
      if (!key || !allowed.has(key)) return false
      if (!selectedProcessSection) return true
      const meta = scopedLines.find(
        (item) => normalizeEquipmentMaintenanceSscode(item.sscode) === key,
      )
      return meta ? text(meta.processSection) === selectedProcessSection : false
    })
  } else if (fullLines.length === 0 && scopedLines.length === 0) {
    filtered = tree
  } else {
    const metadataIndex = buildEquipmentMaintenanceMesIndex(
      scopedLines.length > 0 ? scopedLines : fullLines,
    )
    const fullMetadataIndex = buildEquipmentMaintenanceMesIndex(fullLines)

    if (!hasWorkshopFilter && selectedProcessSection) {
      const mesOverlap = tree.some((line) =>
        fullMetadataIndex.has(normalizeEquipmentMaintenanceSscode(line.id ?? line.name)),
      )
      if (tree.length > 0 && !mesOverlap) return applyEquipmentMaintenanceLineFilter(tree, selectedLine)
    }

    filtered = tree.filter((line) => {
      const key = normalizeEquipmentMaintenanceSscode(line.id ?? line.name)
      if (!key) return false
      const meta = metadataIndex.get(key) ?? fullMetadataIndex.get(key)
      if (!meta) return true
      if (selectedWorkshop
        && !equipmentMaintenanceWorkshopLabelsMatch(meta.workshop, selectedWorkshop)) {
        return false
      }
      if (selectedProcessSection && text(meta.processSection) !== selectedProcessSection) return false
      return true
    })
  }

  return applyEquipmentMaintenanceLineFilter(filtered, selectedLine)
}

function applyEquipmentMaintenanceLineFilter(
  tree: EquipmentMaintenanceTreeNode[],
  selectedLine: string,
): EquipmentMaintenanceTreeNode[] {
  const targets = parseEquipmentMaintenanceLineValues({ line: selectedLine })
  if (targets.length === 0) return tree
  const allowed = new Set(
    targets.map((value) => normalizeEquipmentMaintenanceSscode(value)).filter(Boolean),
  )
  return tree.filter((line) =>
    allowed.has(normalizeEquipmentMaintenanceSscode(line.id ?? line.name)),
  )
}

function buildEquipmentMaintenanceMesIndex(
  lines: Array<{ sscode: string; processSection: string; workshop?: string }>,
): Map<string, { sscode: string; processSection: string; workshop?: string }> {
  const index = new Map<string, { sscode: string; processSection: string; workshop?: string }>()
  for (const line of lines) {
    const key = normalizeEquipmentMaintenanceSscode(line.sscode)
    if (!key || index.has(key)) continue
    index.set(key, line)
  }
  return index
}

/** 与 AMS 中文状态一致：待点检 / 点检OK / 点检NG / 审核OK / 审核NG */
export function isPendingMaintenanceStatusLabel(value: unknown): boolean {
  const raw = text(value).trim()
  if (!raw) return true
  const low = raw.toLowerCase()
  return raw === '待点检' || low.includes('pending') || raw === '待'
}

export function summarizeEquipmentMaintenanceLines(tree: EquipmentMaintenanceTreeNode[]): {
  total: number
  inspectionCompleted: number
  pendingInspection: number
} {
  let inspectionCompleted = 0
  let pendingInspection = 0

  for (const line of tree) {
    const children = line.children ?? []
    if (children.length === 0) {
      pendingInspection += 1
      continue
    }
    const hasPending = children.some((item) =>
      isPendingMaintenanceStatusLabel(item.displayStatus ?? item.status),
    )
    if (hasPending) pendingInspection += 1
    else inspectionCompleted += 1
  }

  return {
    total: tree.length,
    inspectionCompleted,
    pendingInspection,
  }
}
