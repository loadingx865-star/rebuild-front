/**
 * KBN-09 设备保养看板 Portal 级联。
 *
 * 对齐 C# EquipmtMaint 登录页：厂部 → 制造部（无车间维度）。
 * `/routes` 的 factoryCode 为 HZ/NC，bigsscode 为 AMS 制造部编号；
 * DayTV/WeekTV/MQYTV 仅用于快照变体，级联按制造部去重。
 * 制程段为看板内可选筛选，从快照 processes 派生，不参与 routeId 解析。
 */

export type EquipmentMaintenanceRouteRecord = {
  routeId: string
  factoryCode?: unknown
  bigsscode?: unknown
  sourceSystemCode?: unknown
  mesSourceSystemCode?: unknown
  departmentName?: unknown
  displayName?: unknown
  bigsscodeDesc?: unknown
  segcode?: unknown
  segName?: unknown
  workshop?: unknown
  workshopName?: unknown
  paramAlias?: unknown
  processName?: unknown
  kanbanType?: unknown
  [key: string]: unknown
}

export type EquipmentMaintenanceFilterOptions = {
  base: string[]
  department: string[]
  workshop: string[]
  processSection: string[]
  line: string[]
}

export type EquipmentMaintenanceField = 'base' | 'department' | 'workshop' | 'processSection'

const EQUIPMENT_BASES = ['惠州', '南昌'] as const

const EQUIPMENT_BASE_LABELS: Record<string, string> = {
  hz: '惠州',
  nc: '南昌',
  huizhou: '惠州',
  nanchang: '南昌',
}

/** C# EquipmtMaintDal.GetDepartmentNameByID — AMS departmentid → 中文名 */
export const EQUIPMENT_DEPARTMENT_LABELS: Record<string, string> = {
  '1': '制造一部',
  '3': '制造三部',
  '5': '制造五部',
  '6': '制造六部/惠州SMT',
  '7': '惠州3号楼SMT',
  '8': '惠州3号楼组包',
  '9': '汽车电子',
  '41': '南昌-组包',
  '42': '南昌-SMT',
  '43': '南昌-三星',
  '44': '南昌-荣耀',
  '45': '南昌-华为',
}

/** 历史 URL 别名仅供精确解析；最新选项优先显示接口返回的 AMS 部门名称。 */
export const EQUIPMENT_DEPARTMENT_ALIASES: Record<string, string[]> = {
  '1': ['LCT_MES01', '惠州-制造-制造一部【二期4楼】'],
  '3': ['LCT_MESProd', '惠州-制造-制造一部【二期2&3楼】'],
  '5': ['LCT_MES05', '惠州-制造-制造五部'],
  '6': ['惠州SMT', '制造六部', 'LCT_MESSMT', '惠州-制造-制造三部【二期】'],
  '7': ['LCT_MES3HSMT', '惠州-制造-制造三部【三期】'],
  '8': ['LCT_MES3HZB', '惠州-制造-制造一部【三期】'],
  '9': ['LCT_MESAE', '惠州-制造-汽车电子【三期】'],
  '41': ['LCT_MESNC', '南昌组包'],
  '42': ['南昌SMT', 'LCT_MESNCSMT', '南昌-制造-制造一部'],
  '43': ['LCT_MESNCKSG', '南昌-制造-制造六部'],
  '44': ['LCT_MESNCSHR', '南昌-制造-制造五部'],
  '45': ['LCT_MESNCHW', '南昌-制造-制造二部'],
}

export function equipmentMaintenanceDepartmentLabelsForId(departmentId: unknown): string[] {
  const id = text(departmentId)
  if (!id) return []
  const primary = EQUIPMENT_DEPARTMENT_LABELS[id] || id
  return unique([primary, ...(EQUIPMENT_DEPARTMENT_ALIASES[id] || [])])
}

export function equipmentMaintenanceDepartmentMatchesSelection(
  departmentId: unknown,
  selected: unknown,
): boolean {
  const selectedNorm = normalized(selected)
  if (!selectedNorm) return true
  // 历史部门别名只用于精确解析，不参与最新 AMS 部门选项的裁剪。
  return equipmentMaintenanceDepartmentLabelsForId(departmentId).some(
    (label) => normalized(label) === selectedNorm,
  )
}

const FIELD_KEYS: Record<EquipmentMaintenanceField, readonly string[]> = {
  base: ['factoryCode', 'factory', 'base', 'baseName'],
  department: ['departmentName', 'displayName', 'bigsscodeDesc', 'department', 'bigsscode'],
  workshop: ['workshopName', 'workshop', 'departmentName', 'displayName'],
  processSection: ['processName', 'paramAlias', 'processSection', 'process'],
}

const SENTINEL_DIMENSIONS = new Set(['', 'none', 'dept', 'maintenance', 'all'])

function text(value: unknown): string {
  return typeof value === 'string' || typeof value === 'number' ? String(value).trim() : ''
}

function normalized(value: unknown): string {
  return text(value).toLowerCase()
}

function unique(values: unknown[]): string[] {
  return [...new Set(values.map(text).filter(Boolean))]
}

function routeFieldValue(route: EquipmentMaintenanceRouteRecord, keys: readonly string[]): string {
  for (const key of keys) {
    const value = text(route[key])
    if (value) return value
  }
  return ''
}

function isEquipmentBaseLabel(value: string): value is typeof EQUIPMENT_BASES[number] {
  return EQUIPMENT_BASES.some((base) => base === value)
}

function displayBaseValue(value: string): string {
  const key = normalized(value)
  if (!key) return ''
  if (isEquipmentBaseLabel(value)) return value
  return EQUIPMENT_BASE_LABELS[key] || value
}

function displayDepartmentValue(route: EquipmentMaintenanceRouteRecord): string {
  const named = routeFieldValue(route, ['departmentName', 'displayName', 'bigsscodeDesc', 'department'])
  return named
}

function isSentinelDimension(value: string): boolean {
  return SENTINEL_DIMENSIONS.has(normalized(value))
}

function kanbanPriority(route: EquipmentMaintenanceRouteRecord): number {
  const type = normalized(route.kanbanType ?? route.kanban_type)
  if (type.includes('day')) return 0
  if (type.includes('week')) return 1
  if (type.includes('mqy')) return 2
  const routeId = normalized(route.routeId)
  if (routeId.endsWith('-day')) return 0
  if (routeId.endsWith('-week')) return 1
  if (routeId.endsWith('-mqy')) return 2
  return 3
}

function routeGroupKey(route: EquipmentMaintenanceRouteRecord): string {
  return [
    normalized(route.factoryCode),
    normalized(route.bigsscode),
    normalized(route.segcode ?? route.segCode),
    normalized(route.paramAlias),
  ].join('::')
}

export function dedupeEquipmentMaintenanceRoutes(
  routes: EquipmentMaintenanceRouteRecord[],
): EquipmentMaintenanceRouteRecord[] {
  const grouped = new Map<string, EquipmentMaintenanceRouteRecord>()
  for (const route of routes) {
    const key = routeGroupKey(route)
    const existing = grouped.get(key)
    if (!existing || kanbanPriority(route) < kanbanPriority(existing)) {
      grouped.set(key, route)
    }
  }
  return [...grouped.values()]
}

export function equipmentMaintenanceDimensionValues(
  route: EquipmentMaintenanceRouteRecord,
  field: EquipmentMaintenanceField,
): string[] {
  if (field === 'base') {
    const rawValue = routeFieldValue(route, FIELD_KEYS.base)
    const displayValue = displayBaseValue(rawValue)
    return unique(displayValue && displayValue !== rawValue ? [displayValue, rawValue] : [displayValue])
  }
  if (field === 'department') {
    const displayValue = displayDepartmentValue(route)
    if (!displayValue) return []
    const code = routeFieldValue(route, ['bigsscode'])
    const legacy = unique([
      displayValue,
      code,
      ...equipmentMaintenanceDepartmentLabelsForId(code),
    ].filter(Boolean))
    return legacy
  }
  const rawValue = routeFieldValue(route, FIELD_KEYS.processSection)
  if (!rawValue || isSentinelDimension(rawValue)) return []
  return [rawValue]
}

export function matchesEquipmentMaintenanceDimension(
  route: EquipmentMaintenanceRouteRecord,
  field: EquipmentMaintenanceField,
  selectedValue: unknown,
): boolean {
  const selected = normalized(selectedValue)
  if (!selected) return true
  if (field === 'department') {
    const code = routeFieldValue(route, ['bigsscode'])
    if (equipmentMaintenanceDepartmentMatchesSelection(code, selectedValue)) return true
  }
  return equipmentMaintenanceDimensionValues(route, field).some((value) => normalized(value) === selected)
}

function optionValue(route: EquipmentMaintenanceRouteRecord, field: EquipmentMaintenanceField): string {
  return equipmentMaintenanceDimensionValues(route, field)[0] || ''
}

function optionsFor(
  routes: EquipmentMaintenanceRouteRecord[],
  field: EquipmentMaintenanceField,
  query: Record<string, unknown>,
  parentFields: readonly EquipmentMaintenanceField[],
): string[] {
  if (parentFields.some((parent) => !normalized(query[parent]))) return []
  return unique(routes
    .filter((route) => parentFields.every((parent) => matchesEquipmentMaintenanceDimension(route, parent, query[parent])))
    .map((route) => optionValue(route, field))
    .filter(Boolean))
}

export function cascadeEquipmentMaintenanceFilterOptions(
  routes: EquipmentMaintenanceRouteRecord[],
  query: Record<string, unknown> = {},
): EquipmentMaintenanceFilterOptions {
  const scopedRoutes = dedupeEquipmentMaintenanceRoutes(routes)
  const department = optionsFor(scopedRoutes, 'department', query, ['base'])
  return {
    base: optionsFor(scopedRoutes, 'base', query, []).filter(isEquipmentBaseLabel),
    department,
    workshop: [],
    processSection: [],
    line: [],
  }
}

export function dateTypeToEquipmentMaintenanceSuffix(dateType: unknown): 'day' | 'week' | 'mqy' {
  const value = normalized(dateType)
  if (value.includes('week')) return 'week'
  if (value.includes('mqy') || value.includes('monthly') || value.includes('quarterly') || value.includes('yearly')) {
    return 'mqy'
  }
  return 'day'
}

export function applyEquipmentMaintenanceDateType(routeId: string, dateType: unknown): string {
  const normalizedRouteId = text(routeId)
  if (!normalizedRouteId) return ''
  const suffix = dateTypeToEquipmentMaintenanceSuffix(dateType)
  if (/-(day|week|mqy)$/i.test(normalizedRouteId)) {
    return normalizedRouteId.replace(/-(day|week|mqy)$/i, `-${suffix}`)
  }
  return normalizedRouteId
}

export function resolveEquipmentMaintenanceRouteId(
  routes: EquipmentMaintenanceRouteRecord[],
  query: Record<string, unknown> = {},
): string | null {
  const requestedRouteId = text(query.routeId)
  if (requestedRouteId) {
    const route = routes.find((item) => normalized(item.routeId) === normalized(requestedRouteId))
    return route ? text(route.routeId) || null : null
  }

  const scopedRoutes = dedupeEquipmentMaintenanceRoutes(routes)
  const hasBase = Boolean(normalized(query.base))
  const hasDepartment = Boolean(normalized(query.department))

  if (!hasBase || !hasDepartment) return null

  // KBN-09 routes are keyed by factory + department only; processSection is an
  // optional portal filter and must not affect trusted routeId resolution.
  const basedRoutes = scopedRoutes.filter((route) =>
    matchesEquipmentMaintenanceDimension(route, 'base', query.base))
  const currentMatches = basedRoutes.filter((route) => unique([
    displayDepartmentValue(route), routeFieldValue(route, ['bigsscode']),
  ]).some((value) => normalized(value) === normalized(query.department)))
  const matched = currentMatches.length > 0 ? currentMatches : basedRoutes.filter((route) =>
    matchesEquipmentMaintenanceDimension(route, 'department', query.department))

  return matched.length === 1 ? text(matched[0].routeId) || null : null
}
