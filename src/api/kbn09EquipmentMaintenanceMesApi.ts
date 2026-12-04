import { clearDashboardDirectoryCache, fetchReadyDashboardDirectory as fetchDashboardDirectory } from './dashboardDirectory'
import { getAuthCacheNamespace, onAuthCacheSessionChange } from '@/security/authCacheSession'

import type {

  EquipmentMaintenanceMesScope,

  EquipmentMaintenanceTblssLine,

} from './kbn09EquipmentMaintenanceMesDiscovery'



const DASHBOARD_CODE = 'EQUIPMENT_MAINTENANCE'



const DIRECTORY_PREFIX = `/v1/dashboards/${DASHBOARD_CODE}/departments/`
const LINE_CACHE_MS = 30_000
const tblssLineCache = new Map<string, { lines: EquipmentMaintenanceTblssLine[]; expiresAt: number }>()
// The process-section and line dropdowns read the same discovery tree in
// parallel. Share its entire fan-out while loading, including workshops.
const allTblssLinesInflight = new Map<string, Promise<EquipmentMaintenanceTblssLine[]>>()
let cacheGeneration = 0

onAuthCacheSessionChange(() => {
  cacheGeneration += 1
  tblssLineCache.clear()
  allTblssLinesInflight.clear()
})

function cancelled(): Error {
  return Object.assign(new Error('请求已取消'), { code: 'LOAD_CANCELLED' })
}

function rethrowAccessOrCancellation(error: unknown): void {
  const detail = error as { code?: string; status?: number } | null
  if (detail?.code === 'LOAD_CANCELLED' || detail?.status === 401 || detail?.status === 403) throw error
}



function cacheKey(scope: EquipmentMaintenanceMesScope, workshop?: string): string {

  const workshopKey = workshop?.trim() || '*'

  return `${getAuthCacheNamespace()}::${scope.factoryCode}::${scope.departmentId}::${workshopKey}`

}



function workshopQuery(workshop?: string): string {

  const normalized = workshop?.trim()

  if (!normalized) return ''

  return `?workshop=${encodeURIComponent(normalized)}`

}



function text(value: unknown): string {
  return typeof value === 'string' || typeof value === 'number' ? String(value).trim() : ''
}

/** Portal 制造部下拉展示：优先完整中文名，必要时补齐 bigsscode。 */
export function formatEquipmentMaintenanceWorkshopOption(raw: unknown): string {
  if (typeof raw === 'string' || typeof raw === 'number') return text(raw)
  if (!raw || typeof raw !== 'object') return ''
  const record = raw as Record<string, unknown>
  const workshop = text(
    record.workshop
    ?? record.workshopName
    ?? record.workshopDesc
    ?? record.segdesc
    ?? record.segDesc
    ?? record.label
    ?? record.name,
  )
  const bigsscode = text(
    record.bigsscode
    ?? record.BIGSSCODE
    ?? record.paramAlias
    ?? record.bigLine
    ?? record.bigLineName,
  )
  if (workshop && bigsscode) {
    const workshopKey = workshop.toLowerCase()
    const codeKey = bigsscode.toLowerCase()
    if (workshopKey === codeKey || workshop.includes(bigsscode)) return workshop
    return `${workshop} · ${bigsscode}`
  }
  return workshop || bigsscode
}

function normalizeTblssLine(raw: Record<string, unknown>): EquipmentMaintenanceTblssLine | null {
  const sscode = text(raw.sscode ?? raw.SSCODE ?? raw.lineCode ?? raw.line)
  const processSection = text(
    raw.processSection ?? raw.processSectionName ?? raw.processName ?? raw.process_section,
  )
  const processSectionCode = text(raw.processSectionCode)
  const workshop = text(raw.workshop ?? raw.workshopName ?? raw.bigsscode ?? raw.BIGSSCODE)

  if (!sscode) return null

  return {
    sscode,
    processSection,
    ...(processSectionCode ? { processSectionCode } : {}),
    ...(workshop ? { workshop } : {}),
  }
}



export async function fetchEquipmentMaintenanceWorkshops(

  scope: EquipmentMaintenanceMesScope,

  options: { force?: boolean } = {},

): Promise<string[]> {

  const path =

    `/v1/dashboards/${DASHBOARD_CODE}/departments/${encodeURIComponent(scope.factoryCode)}`

    + `/${encodeURIComponent(scope.departmentId)}/workshops`



  const data = await fetchDashboardDirectory<unknown>(path, options.force)

  return data
    .map((item) => formatEquipmentMaintenanceWorkshopOption(item))
    .filter(Boolean)

    .sort((left, right) => left.localeCompare(right, 'zh-CN'))

}



export async function fetchEquipmentMaintenanceTblssLines(

  scope: EquipmentMaintenanceMesScope,

  options: { force?: boolean; workshop?: string } = {},

): Promise<EquipmentMaintenanceTblssLine[]> {

  const namespace = getAuthCacheNamespace()
  const generation = cacheGeneration
  const key = cacheKey(scope, options.workshop)



  const path =

    `/v1/dashboards/${DASHBOARD_CODE}/departments/${encodeURIComponent(scope.factoryCode)}`

    + `/${encodeURIComponent(scope.departmentId)}/tblss-lines`

    + workshopQuery(options.workshop)



  // The shared directory reader keeps SYNCING empties out of the usable cache,
  // bounds warm-up retries and fences invalidated/session-old responses.
  const data = await fetchDashboardDirectory<unknown>(path, options.force)
  if (getAuthCacheNamespace() !== namespace || generation !== cacheGeneration) throw cancelled()



  const lines = data

    .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))

    .map(normalizeTblssLine)

    .filter((item): item is EquipmentMaintenanceTblssLine => item !== null)



  tblssLineCache.set(key, { lines, expiresAt: Date.now() + LINE_CACHE_MS })

  return lines

}

/**
 * 聚合账套下所有制造部的 TBLSS 结果。
 *
 * 制造部不再是 Portal 筛选项，但部分 MES 账套只有按制造部查询时才返回
 * PROCESSSECTION；因此将各制造部结果合并，供制程段和线体筛选使用。
 *
 * ⚠️ 这个 fan-out（1+N 次请求）是契约：`scripts/validate-filter-panel-requests.mts`
 * 断言「并行的两个下拉共用同一份 fan-out」。调用方要避免重复付这笔开销，
 * 只能靠 `peekEquipmentMaintenanceTblssLines` / `force: false` 复用已加载结果，
 * 不要在这里按响应内容跳过补查。
 */
export async function fetchEquipmentMaintenanceAllTblssLines(
  scope: EquipmentMaintenanceMesScope,
  options: { force?: boolean } = {},
): Promise<EquipmentMaintenanceTblssLine[]> {
  const namespace = getAuthCacheNamespace()
  const key = cacheKey(scope)
  const existing = allTblssLinesInflight.get(key)
  if (existing) return existing
  let request!: Promise<EquipmentMaintenanceTblssLine[]>
  // eslint-disable-next-line prefer-const -- The shared promise must fence every caller with its own identity.
  request = (async () => {
    try {
      const lines = await fetchEquipmentMaintenanceAllTblssLinesInternal(scope, options)
      if (getAuthCacheNamespace() !== namespace || allTblssLinesInflight.get(key) !== request) throw cancelled()
      return lines
    } finally {
      if (allTblssLinesInflight.get(key) === request) allTblssLinesInflight.delete(key)
    }
  })()
  allTblssLinesInflight.set(key, request)
  return request
}

async function fetchEquipmentMaintenanceAllTblssLinesInternal(
  scope: EquipmentMaintenanceMesScope,
  options: { force?: boolean } = {},
): Promise<EquipmentMaintenanceTblssLine[]> {
  let unscopedLines: EquipmentMaintenanceTblssLine[] = []
  let unscopedFailure: unknown
  try {
    unscopedLines = await fetchEquipmentMaintenanceTblssLines(scope, { force: options.force })
  } catch (error) {
    rethrowAccessOrCancellation(error)
    unscopedFailure = error
  }

  let workshops: string[] = []
  try {
    workshops = await fetchEquipmentMaintenanceWorkshops(scope, options)
  } catch (error) {
    rethrowAccessOrCancellation(error)
    if (unscopedLines.length === 0) throw unscopedFailure ?? error
    return unscopedLines
  }

  const scopedResults = await Promise.allSettled(
    workshops.map(async (option) => {
      const workshop = option.split(' · ')[0]?.trim() || option.trim()
      if (!workshop) return []
      return fetchEquipmentMaintenanceTblssLines(scope, { workshop, force: options.force })
    }),
  )
  const scopedLines: EquipmentMaintenanceTblssLine[] = []
  let scopedFailure: unknown
  for (const result of scopedResults) {
    if (result.status === 'fulfilled') scopedLines.push(...result.value)
    else {
      rethrowAccessOrCancellation(result.reason)
      scopedFailure ??= result.reason
    }
  }

  // Preserve the existing workshop fallback when it yields usable lines, while
  // surfacing an unavailable directory instead of reporting a successful empty list.
  if (unscopedLines.length === 0 && (scopedFailure || (scopedLines.length === 0 && unscopedFailure))) {
    throw unscopedFailure ?? scopedFailure
  }
  if (scopedLines.length === 0) return unscopedLines
  const unique = new Map<string, EquipmentMaintenanceTblssLine>()
  for (const line of [...unscopedLines, ...scopedLines]) {
    const key = `${line.sscode}\u0000${line.workshop ?? ''}\u0000${line.processSection}`
    if (!unique.has(key)) unique.set(key, line)
  }
  return [...unique.values()]
}



export function peekEquipmentMaintenanceTblssLines(

  scope: EquipmentMaintenanceMesScope | null,

  workshop?: string,

): EquipmentMaintenanceTblssLine[] {

  if (!scope) return []

  const key = cacheKey(scope, workshop)
  const entry = tblssLineCache.get(key)
  if (!entry || entry.expiresAt <= Date.now()) {
    tblssLineCache.delete(key)
    return []
  }
  return entry.lines

}



export function clearEquipmentMaintenanceTblssLineCache(): void {

  cacheGeneration += 1
  tblssLineCache.clear()
  allTblssLinesInflight.clear()
  clearDashboardDirectoryCache(DIRECTORY_PREFIX)

}



export async function fetchEquipmentMaintenanceProcessSections(

  scope: EquipmentMaintenanceMesScope,

  workshop?: string,

): Promise<string[]> {

  const path =

    `/v1/dashboards/${DASHBOARD_CODE}/departments/${encodeURIComponent(scope.factoryCode)}`

    + `/${encodeURIComponent(scope.departmentId)}/process-sections`

    + workshopQuery(workshop)



  const deriveFromTblssLines = async (): Promise<string[]> => {
    const lines = await fetchEquipmentMaintenanceTblssLines(scope, { workshop })
    return [...new Set(lines.map((line) => line.processSection).filter(Boolean))]
      .sort((left, right) => left.localeCompare(right, 'zh-CN'))
  }

  let sections: string[] = []
  try {
    const data = await fetchDashboardDirectory<{ processSection?: string }>(path)
    sections = data
      .map((item) => (typeof item.processSection === 'string' ? item.processSection.trim() : ''))
      .filter(Boolean)
      .sort((left, right) => left.localeCompare(right, 'zh-CN'))
  } catch (error) {
    rethrowAccessOrCancellation(error)
    // 真实失败或预热超时：沿用既有降级——用 TBLSS 线体结果派生制程段候选。
    return deriveFromTblssLines()
  }

  if (sections.length === 0) {
    const derived = await deriveFromTblssLines()
    if (derived.length > 0) {
      return derived
    }
  }

  return sections

}
