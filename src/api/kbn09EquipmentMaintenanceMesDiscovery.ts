/** MES_DB.TBLSS.PROCESSSECTION → Portal 制程段 label (KBN-09). */
import {
  equipmentMaintenanceDepartmentMatchesSelection,
} from './kbn09EquipmentMaintenancePortal'

export const EQUIPMENT_MAINTENANCE_PROCESS_SECTION_LABELS = [
  '贴片',
  '板测',
  '预组',
  '组装',
  '二检',
  '老化',
  '包装',
  '入库',
] as const

export type EquipmentMaintenanceProcessSectionLabel =
  typeof EQUIPMENT_MAINTENANCE_PROCESS_SECTION_LABELS[number]

export type EquipmentMaintenanceTblssLine = {
  sscode: string
  workshop?: string
  processSection: string
  processSectionCode?: string
}

export type EquipmentMaintenanceMesScope = {
  factoryCode: string
  departmentId: string
}

function text(value: unknown): string {
  return typeof value === 'string' || typeof value === 'number' ? String(value).trim() : ''
}

const EQUIPMENT_BASE_CODES: Record<string, string> = {
  惠州: 'HZ',
  南昌: 'NC',
  hz: 'HZ',
  nc: 'NC',
}

/** Portal base label → route factoryCode. */
export function resolveEquipmentMaintenanceFactoryCode(base: unknown): string {
  const raw = text(base)
  if (!raw) return ''
  return EQUIPMENT_BASE_CODES[raw] || EQUIPMENT_BASE_CODES[raw.toLowerCase()] || raw.toUpperCase()
}

/** Resolve AMS bigsscode from selected base + department using /routes catalog. */
export function resolveEquipmentMaintenanceDepartmentId(
  query: Record<string, unknown>,
  routes: Array<Record<string, unknown>>,
): string {
  const base = text(query.base)
  const department = text(query.department)
  if (!base || !department) return ''

  const basedRoutes = routes.filter((route) =>
    text(route.factoryCode).toUpperCase() === resolveEquipmentMaintenanceFactoryCode(base))
  const selected = department.toLowerCase()
  const currentMatches = basedRoutes.filter((route) => [
    text(route.departmentName), text(route.displayName), text(route.bigsscodeDesc), text(route.bigsscode),
  ].filter(Boolean).some((value) => value.toLowerCase() === selected))
  const matched = currentMatches.length > 0 ? currentMatches : basedRoutes.filter((route) =>
    equipmentMaintenanceDepartmentMatchesSelection(route.bigsscode, department))

  const ids = [...new Set(matched.map((route) => text(route.bigsscode)).filter(Boolean))]
  return ids.length === 1 ? ids[0]! : ''
}

export function resolveEquipmentMaintenanceMesScope(
  query: Record<string, unknown>,
  routes: Array<Record<string, unknown>>,
): EquipmentMaintenanceMesScope | null {
  const factoryCode = resolveEquipmentMaintenanceFactoryCode(query.base)
  const departmentId = resolveEquipmentMaintenanceDepartmentId(query, routes)
  if (!factoryCode || !departmentId) return null
  return { factoryCode, departmentId }
}

export function distinctEquipmentMaintenanceProcessSections(
  lines: EquipmentMaintenanceTblssLine[],
): string[] {
  return [...new Set(lines.map((line) => text(line.processSection)).filter(Boolean))]
    .sort((left, right) => left.localeCompare(right, 'zh-CN'))
}

/** Portal 线体下拉：在车间/制程段范围内从 TBLSS 发现结果提取 SSCODE。 */
export function distinctEquipmentMaintenanceLineCodes(
  lines: EquipmentMaintenanceTblssLine[],
  options: { workshop?: unknown; processSection?: unknown; workshopAlreadyScoped?: boolean } = {},
): string[] {
  const selectedWorkshop = text(options.workshop)
  const selectedProcessSection = text(options.processSection)
  const workshopAlreadyScoped = options.workshopAlreadyScoped === true
  return [...new Set(
    lines
      .filter((line) => {
        if (selectedWorkshop && !workshopAlreadyScoped
          && !equipmentMaintenanceWorkshopLabelsMatch(line.workshop, selectedWorkshop)) {
          return false
        }
        if (selectedProcessSection && text(line.processSection) !== selectedProcessSection) return false
        return Boolean(text(line.sscode))
      })
      .map((line) => text(line.sscode)),
  )].sort((left, right) => left.localeCompare(right, 'zh-CN'))
}

export function normalizeEquipmentMaintenanceSscode(value: unknown): string {
  return text(value).replace(/\s+/g, '').toUpperCase()
}

export function normalizeEquipmentMaintenanceWorkshopLabel(value: unknown): string {
  return text(value).normalize('NFKC')
}

/** 下拉展示可能含 “ · bigsscode” 后缀；MES 过滤仍使用制造部中文名/bigsscode 本体。 */
export function parseEquipmentMaintenanceWorkshopSelection(value: unknown): string {
  const normalized = normalizeEquipmentMaintenanceWorkshopLabel(value)
  if (!normalized) return ''
  const separatorIndex = normalized.indexOf(' · ')
  if (separatorIndex >= 0) return normalized.slice(0, separatorIndex).trim()
  return normalized
}

export function equipmentMaintenanceWorkshopLabelsMatch(
  left: unknown,
  right: unknown,
): boolean {
  const normalizedLeft = parseEquipmentMaintenanceWorkshopSelection(left)
  const normalizedRight = parseEquipmentMaintenanceWorkshopSelection(right)
  if (!normalizedLeft || !normalizedRight) return false
  return normalizedLeft === normalizedRight
}

export function equipmentMaintenanceSscodesForProcessSection(
  lines: EquipmentMaintenanceTblssLine[],
  processSection: unknown,
): Set<string> {
  const selected = text(processSection)
  if (!selected) return new Set()
  return new Set(
    lines
      .filter((line) => text(line.processSection) === selected)
      .map((line) => normalizeEquipmentMaintenanceSscode(line.sscode))
      .filter(Boolean),
  )
}

/** 按 MES 车间 / 制程段解析允许展示的 SSCODE；无筛选时返回 null。 */
export function equipmentMaintenanceAllowedSscodes(
  lines: EquipmentMaintenanceTblssLine[],
  options: { workshop?: unknown; processSection?: unknown; workshopAlreadyScoped?: boolean } = {},
): Set<string> | null {
  const selectedWorkshop = text(options.workshop)
  const selectedProcessSection = text(options.processSection)
  const workshopAlreadyScoped = options.workshopAlreadyScoped === true
  if (!selectedWorkshop && !selectedProcessSection && !workshopAlreadyScoped) return null

  const scopedLines = lines.filter((line) => {
    if (selectedWorkshop && !workshopAlreadyScoped
      && !equipmentMaintenanceWorkshopLabelsMatch(line.workshop, selectedWorkshop)) {
      return false
    }
    if (selectedProcessSection && text(line.processSection) !== selectedProcessSection) return false
    return true
  })

  return new Set(
    scopedLines
      .map((line) => normalizeEquipmentMaintenanceSscode(line.sscode))
      .filter(Boolean),
  )
}

export function collectEquipmentMaintenanceTreeSscodes(
  tree: Array<{ id?: unknown; name?: unknown }>,
): Set<string> {
  return new Set(
    tree
      .flatMap((line) => [line.id, line.name])
      .map((value) => normalizeEquipmentMaintenanceSscode(value))
      .filter(Boolean),
  )
}

function looseEquipmentMaintenanceSscodeMatch(
  treeSscode: string,
  allowedSscode: string,
): boolean {
  if (!treeSscode || !allowedSscode) return false
  if (treeSscode === allowedSscode) return true
  return treeSscode.endsWith(allowedSscode) || allowedSscode.endsWith(treeSscode)
}

export function lineMatchesEquipmentMaintenanceSscode(
  line: { id?: unknown; name?: unknown },
  allowedSscodes: Set<string>,
): boolean {
  if (allowedSscodes.size === 0) return false
  const candidates = [line.id, line.name]
    .map((value) => normalizeEquipmentMaintenanceSscode(value))
    .filter(Boolean)
  return candidates.some((candidate) =>
    [...allowedSscodes].some((allowed) => looseEquipmentMaintenanceSscodeMatch(candidate, allowed)),
  )
}
