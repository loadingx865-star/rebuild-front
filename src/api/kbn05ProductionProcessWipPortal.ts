/**
 * KBN-05 生产工序 WIP Portal 级联筛选。
 *
 * 层级：基地 → 制造部 → 车间 → 制程段 → 线体。
 * 选项来自后端 Discovery API（对齐 C# SMTWIP/Index）；routeId 为
 * `kbn05-{factoryCode}~{workshop}~{processSection}` 编码格式。
 */

import { request } from './http'
import { accountSetLabelFromFactoryCode } from './smtPortalFilters'
import type { DashboardFilterOptions } from '@/types/filterOptions'
import { formatUserFacingFilterError } from '@/utils/userFacingError'
import { getAuthCacheNamespace, onAuthCacheSessionChange } from '@/security/authCacheSession'
import { isScopeSelected } from '@/security/scope'

export {
  productionProcessWipLineMatches,
  resolveProductionProcessWipLineFilter,
} from './kbn05ProductionProcessWipStationWip'

export const KBN05_PRODUCTION_PROCESS_WIP_DASHBOARD_CODE = 'PRODUCTION_PROCESS_WIP'
const KBN05_ENDPOINT = `/v1/dashboards/${KBN05_PRODUCTION_PROCESS_WIP_DASHBOARD_CODE}`

export interface Kbn05BaseOption {
  baseCode: string
  displayName: string
}

export interface Kbn05DepartmentOption {
  factoryCode: string
  displayName: string
  baseCode: string
  routeId: string
  /** 账套权威代号（后端 `/departments` 已统一返回）。见 `accountSetCatalog.ts`。 */
  sourceSystemCode?: string
}

/**
 * 「账套」展示名 = **全仓统一口径**。
 *
 * 2026-09-28（用户新要求）：生产工序WIP看板的第二级筛选**就是「账套」**，
 * 展示名必须走 `accountSetLabelFromFactoryCode(factoryCode)` → 客户表 12 统称
 * （`LCT_MES01 → 惠州-制造-制造一部【二期4楼】` …），与线体族/扣料/中控等保持一致。
 *
 * 后端本看板的 routes / departments 只下发 `factoryCode`（真 MES 账套代号，无
 * `sourceSystemCode`），所以走 factoryCode 口径；表外代号返回 `''` 时回落到后端 `displayName`。
 *
 * 历史：2026-09-27 曾按当时用户要求改成后端短名（惠州SMT/南昌组包…），2026-09-28 按新要求改回统称。
 *
 * ⚠️ 选项产出与 `resolveDepartment`（把选中值匹配回部门）**必须共用本函数**，
 * 否则会出现「能选不能用」。
 */
function manufacturerDisplayName(option: Kbn05DepartmentOption): string {
  return accountSetLabelFromFactoryCode(text(option.factoryCode))
    || text(option.displayName)
    || text(option.factoryCode)
}

export interface Kbn05WorkshopOption {
  workshopName: string
}

export interface Kbn05ProcessSectionOption {
  processSection: string
}

export interface Kbn05LineOption {
  lineCode: string
}

type CatalogBucket<T> = {
  records: Map<string, { data: T[]; fetchedAt: number }>
  inflight: Map<string, Promise<T[]>>
}

type Kbn05Catalog = {
  identity: string
  controller: AbortController
  bases: CatalogBucket<Kbn05BaseOption>
  departmentsByBase: CatalogBucket<Kbn05DepartmentOption>
  workshopsByFactory: CatalogBucket<Kbn05WorkshopOption>
  processSectionsByWorkshop: CatalogBucket<Kbn05ProcessSectionOption>
  linesByProcessSection: CatalogBucket<Kbn05LineOption>
}

const ALL_LINES_LABEL = '全线'
const CATALOG_TTL_MS = 120_000
const WARMUP_RETRY_DELAYS_MS = [500, 1500, 3000]
const WARMUP_RETRY_BUDGET_MS = 30_000

let catalog: Kbn05Catalog = createEmptyCatalog()

function createBucket<T>(): CatalogBucket<T> {
  return { records: new Map(), inflight: new Map() }
}

function createEmptyCatalog(): Kbn05Catalog {
  return {
    identity: catalogIdentity(),
    controller: new AbortController(),
    bases: createBucket(),
    departmentsByBase: createBucket(),
    workshopsByFactory: createBucket(),
    processSectionsByWorkshop: createBucket(),
    linesByProcessSection: createBucket(),
  }
}

function text(value: unknown): string {
  return typeof value === 'string' || typeof value === 'number' ? String(value).trim() : ''
}

function normalized(value: unknown): string {
  return text(value).toLowerCase()
}

function unique(values: string[]): string[] {
  return [...new Set(values.filter(Boolean))]
}

function catalogKey(...parts: string[]): string {
  // Only the factory code is case insensitive. Names and delimiters are source values.
  return JSON.stringify(parts.map((part, index) => index === 0 ? normalized(part) : text(part)))
}

function encodeRoutePart(value: string): string {
  return encodeURIComponent(value.trim())
}

export function encodeProductionProcessWipRouteId(
  factoryCode: string,
  workshopName: string,
  processSection: string,
): string {
  return `kbn05-${factoryCode}~${encodeRoutePart(workshopName)}~${encodeRoutePart(processSection)}`
}

function formatKbn05FilterError(status: number, message: string, path = ''): string {
  // 界面文案只在 formatUserFacingFilterError 里决定；不再向现场展示
  // 「重启本地后端 / 改看板开关」这类开发说明，细节只进 console。
  return formatUserFacingFilterError({
    source: 'kbn05-filter',
    status,
    detail: [message, path].filter((item) => Boolean(item)).join(' | '),
  })
}

export function clearProductionProcessWipCatalog(): void {
  catalog.controller.abort()
  catalog = createEmptyCatalog()
}

onAuthCacheSessionChange(clearProductionProcessWipCatalog)

function catalogIdentity(): string {
  return JSON.stringify([getAuthCacheNamespace(), isScopeSelected()])
}

function currentCatalog(): Kbn05Catalog {
  const identity = catalogIdentity()
  if (catalog.identity !== identity) clearProductionProcessWipCatalog()
  return catalog
}

function assertCurrentCatalog(owner: Kbn05Catalog): void {
  if (currentCatalog() !== owner || owner.controller.signal.aborted) {
    throw new Error('筛选请求已失效，请重试')
  }
}

function readCatalog<T>(bucket: CatalogBucket<T>, key: string): T[] | undefined {
  // Keep the displayed scope while open; expiry is handled by asynchronous loaders.
  return bucket.records.get(key)?.data
}

function isFresh<T>(bucket: CatalogBucket<T>, key: string): boolean {
  const record = bucket.records.get(key)
  return Boolean(record && Date.now() - record.fetchedAt < CATALOG_TTL_MS)
}

/** Whether Portal's base options still belong to the current session and are fresh. */
export function isProductionProcessWipCatalogReady(): boolean {
  return isFresh(currentCatalog().bases, 'bases')
}

function waitForWarmup(owner: Kbn05Catalog, delayMs: number): Promise<void> {
  assertCurrentCatalog(owner)
  return new Promise((resolve, reject) => {
    const signal = owner.controller.signal
    const onAbort = () => {
      clearTimeout(timer)
      reject(new Error('筛选请求已失效，请重试'))
    }
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort)
      resolve()
    }, delayMs)
    signal.addEventListener('abort', onAbort, { once: true })
  })
}

async function requestKbn05Json<T>(
  owner: Kbn05Catalog,
  path: string,
  fields: readonly string[],
): Promise<T[]> {
  const startedAt = Date.now()
  for (let attempt = 0; ; attempt += 1) {
    assertCurrentCatalog(owner)
    const response = await request<T[]>({
      url: `${KBN05_ENDPOINT}${path}`,
      method: 'GET',
      signal: owner.controller.signal,
    })
    assertCurrentCatalog(owner)
    const warming = response.code === 202
      || (response.code === 503 && response.errorCode === 'DATA_WARMING_UP')
    if (warming) {
      const hint = response.retryAfterMillis
      const delay = typeof hint === 'number' && Number.isFinite(hint) && hint >= 0
        ? Math.max(500, hint) : WARMUP_RETRY_DELAYS_MS[attempt] ?? 3000
      if (attempt >= WARMUP_RETRY_DELAYS_MS.length
        || Date.now() - startedAt + delay >= WARMUP_RETRY_BUDGET_MS) {
        console.warn('[kbn05-filter] DATA_WARMING_UP', response.code, response.message, path)
        throw new Error('数据准备中，请稍后重试')
      }
      await waitForWarmup(owner, delay)
      continue
    }
    if (!response.success) {
      throw new Error(formatKbn05FilterError(response.code, response.message, path))
    }
    if (!Array.isArray(response.data) || !response.data.every((item) =>
      item && typeof item === 'object' && fields.every((field) =>
        typeof (item as Record<string, unknown>)[field] === 'string'
        && text((item as Record<string, unknown>)[field])))) {
      throw new Error('生产工序 WIP 筛选接口返回无效数据')
    }
    return response.data
  }
}

function loadCatalog<T>(
  owner: Kbn05Catalog,
  bucket: CatalogBucket<T>,
  key: string,
  path: string,
  fields: readonly string[],
): Promise<T[]> {
  assertCurrentCatalog(owner)
  if (isFresh(bucket, key)) return Promise.resolve(readCatalog(bucket, key)!)
  const inflight = bucket.inflight.get(key)
  if (inflight) return inflight
  const task = requestKbn05Json<T>(owner, path, fields).then((data) => {
    assertCurrentCatalog(owner)
    bucket.records.set(key, { data, fetchedAt: Date.now() })
    return data
  }).finally(() => {
    if (bucket.inflight.get(key) === task) bucket.inflight.delete(key)
  })
  bucket.inflight.set(key, task)
  return task
}

function resolveBase(query: Record<string, unknown>): Kbn05BaseOption | undefined {
  const selected = normalized(query.base)
  if (!selected) return undefined
  const matches = (readCatalog(catalog.bases, 'bases') || []).filter((base) =>
    normalized(base.displayName) === selected || normalized(base.baseCode) === selected)
  return new Set(matches.map((base) => normalized(base.baseCode))).size === 1 ? matches[0] : undefined
}

function resolveDepartment(query: Record<string, unknown>): Kbn05DepartmentOption | undefined {
  const base = resolveBase(query)
  if (!base) return undefined
  const departments = readCatalog(catalog.departmentsByBase, normalized(base.baseCode)) || []
  const selected = normalized(query.department)
  if (!selected) return undefined
  const matches = departments.filter((department) =>
    normalized(department.baseCode) === normalized(base.baseCode) && (
      normalized(manufacturerDisplayName(department)) === selected
      || normalized(department.displayName) === selected
      || normalized(department.factoryCode) === selected
      // Keep both unified labels and historical backend labels resolvable.
      || normalized(accountSetLabelFromFactoryCode(text(department.factoryCode))) === selected))
  return new Set(matches.map((department) => normalized(department.factoryCode))).size === 1 ? matches[0] : undefined
}

function resolveWorkshopName(query: Record<string, unknown>): string {
  const department = resolveDepartment(query)
  const selected = text(query.workshop)
  return department && (readCatalog(catalog.workshopsByFactory, normalized(department.factoryCode)) || [])
    .some((workshop) => workshop.workshopName === selected) ? selected : ''
}

function resolveProcessSectionName(query: Record<string, unknown>): string {
  const department = resolveDepartment(query)
  const workshop = resolveWorkshopName(query)
  const selected = text(query.processSection)
  return department && workshop && (readCatalog(catalog.processSectionsByWorkshop,
    catalogKey(department.factoryCode, workshop)) || [])
    .some((section) => section.processSection === selected) ? selected : ''
}

function lineOptionsForCodes(lineCodes: string[]): string[] {
  return lineCodes.length > 0 ? lineCodes : [ALL_LINES_LABEL]
}

function loadBases(owner: Kbn05Catalog): Promise<Kbn05BaseOption[]> {
  return loadCatalog(owner, owner.bases, 'bases', '/bases', ['baseCode', 'displayName'])
}

function loadDepartments(owner: Kbn05Catalog, baseCode: string): Promise<Kbn05DepartmentOption[]> {
  return loadCatalog(owner, owner.departmentsByBase, normalized(baseCode),
    `/departments?base=${encodeURIComponent(baseCode)}`, ['factoryCode', 'displayName', 'baseCode'])
}

function loadWorkshops(owner: Kbn05Catalog, factoryCode: string): Promise<Kbn05WorkshopOption[]> {
  return loadCatalog(owner, owner.workshopsByFactory, normalized(factoryCode),
    `/departments/${encodeURIComponent(factoryCode)}/workshops`, ['workshopName'])
}

function loadProcessSections(
  owner: Kbn05Catalog,
  factoryCode: string,
  workshopName: string,
): Promise<Kbn05ProcessSectionOption[]> {
  return loadCatalog(owner, owner.processSectionsByWorkshop, catalogKey(factoryCode, workshopName),
    `/departments/${encodeURIComponent(factoryCode)}/workshops/${encodeURIComponent(workshopName)}/process-sections`,
    ['processSection'])
}

function loadLines(
  owner: Kbn05Catalog,
  factoryCode: string,
  workshopName: string,
  processSection: string,
): Promise<Kbn05LineOption[]> {
  return loadCatalog(owner, owner.linesByProcessSection, catalogKey(factoryCode, workshopName, processSection),
    `/departments/${encodeURIComponent(factoryCode)}/workshops/${encodeURIComponent(workshopName)}/process-sections/${encodeURIComponent(processSection)}/lines`,
    ['lineCode'])
}

export async function fetchProductionProcessWipFilterOptions(): Promise<DashboardFilterOptions> {
  const owner = currentCatalog()
  const bases = await loadBases(owner)
  assertCurrentCatalog(owner)
  return { base: unique(bases.map((base) => base.displayName)) }
}

export function cascadeProductionProcessWipFilterOptions(
  query: Record<string, unknown> = {},
): DashboardFilterOptions {
  currentCatalog()
  const base = resolveBase(query)
  const departments = base
    ? readCatalog(catalog.departmentsByBase, normalized(base.baseCode)) || [] : []
  const department = resolveDepartment(query)
  const workshops = department
    ? readCatalog(catalog.workshopsByFactory, normalized(department.factoryCode)) || [] : []
  const workshopName = resolveWorkshopName(query)
  const processSections = department && workshopName
    ? readCatalog(catalog.processSectionsByWorkshop, catalogKey(department.factoryCode, workshopName)) || [] : []
  const processSection = resolveProcessSectionName(query)
  const lines = department && workshopName && processSection
    ? readCatalog(catalog.linesByProcessSection, catalogKey(department.factoryCode, workshopName, processSection))
    : undefined

  return {
    base: unique((readCatalog(catalog.bases, 'bases') || []).map((item) => item.displayName)),
    department: unique(departments.filter((item) => normalized(item.baseCode) === normalized(base?.baseCode))
      .map(manufacturerDisplayName)),
    workshop: unique(workshops.map((item) => item.workshopName)),
    processSection: unique(processSections.map((item) => item.processSection)),
    // 全线 belongs only to a successfully loaded line scope, including an empty result.
    line: lines ? unique(lineOptionsForCodes(lines.map((item) => item.lineCode))) : [],
  }
}

export async function loadProductionProcessWipCascadeOptions(
  changedKey: string,
  query: Record<string, unknown>,
): Promise<Partial<DashboardFilterOptions>> {
  if (!['base', 'department', 'workshop', 'processSection'].includes(changedKey)) return {}
  // Vue can mutate its query while awaiting; one call must keep one selection and owner.
  const selection = { ...query }
  const owner = currentCatalog()
  const emptyByKey: Record<string, Partial<DashboardFilterOptions>> = {
    base: { department: [], workshop: [], processSection: [], line: [] },
    department: { workshop: [], processSection: [], line: [] },
    workshop: { processSection: [], line: [] },
    processSection: { line: [] },
  }
  const empty = emptyByKey[changedKey]!
  await loadBases(owner)
  assertCurrentCatalog(owner)
  const base = resolveBase(selection)
  if (!base) return empty
  await loadDepartments(owner, base.baseCode)
  assertCurrentCatalog(owner)
  if (changedKey === 'base') {
    return { ...empty, department: cascadeProductionProcessWipFilterOptions(selection).department }
  }
  const department = resolveDepartment(selection)
  if (!department) return empty
  await loadWorkshops(owner, department.factoryCode)
  assertCurrentCatalog(owner)
  if (changedKey === 'department') {
    return { ...empty, workshop: cascadeProductionProcessWipFilterOptions(selection).workshop }
  }
  const workshopName = resolveWorkshopName(selection)
  if (!workshopName) return empty
  await loadProcessSections(owner, department.factoryCode, workshopName)
  assertCurrentCatalog(owner)
  if (changedKey === 'workshop') {
    return { ...empty, processSection: cascadeProductionProcessWipFilterOptions(selection).processSection }
  }
  const processSection = resolveProcessSectionName(selection)
  if (!processSection) return empty
  await loadLines(owner, department.factoryCode, workshopName, processSection)
  assertCurrentCatalog(owner)
  return { line: cascadeProductionProcessWipFilterOptions(selection).line }
}

export function resolveProductionProcessWipRouteId(query: Record<string, unknown> = {}): string | null {
  currentCatalog()
  const explicitRouteId = text(query.routeId)
  if (explicitRouteId) return explicitRouteId
  const department = resolveDepartment(query)
  if (!department) return null
  const workshopName = resolveWorkshopName(query)
  const processSection = resolveProcessSectionName(query)
  if (text(query.workshop) && !workshopName) return null
  if (text(query.processSection) && !processSection) return null
  if (workshopName && processSection) {
    return encodeProductionProcessWipRouteId(department.factoryCode, workshopName, processSection)
  }
  const workshops = readCatalog(catalog.workshopsByFactory, normalized(department.factoryCode)) || []
  const routeIds = unique(workshops.filter((item) => !workshopName || item.workshopName === workshopName)
    .flatMap((item) => (readCatalog(catalog.processSectionsByWorkshop,
      catalogKey(department.factoryCode, item.workshopName)) || [])
      .map((section) => encodeProductionProcessWipRouteId(department.factoryCode, item.workshopName, section.processSection))))
  return routeIds.length === 1 ? routeIds[0] : null
}

/** @internal 供单元脚本注入 Discovery 缓存 */
export function primeProductionProcessWipCatalogForTest(seed: {
  bases?: Kbn05BaseOption[]
  departmentsByBase?: Record<string, Kbn05DepartmentOption[]>
  workshopsByFactory?: Record<string, Kbn05WorkshopOption[]>
  processSectionsByWorkshop?: Record<string, Kbn05ProcessSectionOption[]>
  linesByProcessSection?: Record<string, Kbn05LineOption[]>
}): void {
  clearProductionProcessWipCatalog()
  const fetchedAt = Date.now()
  catalog.bases.records.set('bases', { data: seed.bases || [], fetchedAt })
  for (const [key, value] of Object.entries(seed.departmentsByBase || {})) {
    catalog.departmentsByBase.records.set(normalized(key), { data: value, fetchedAt })
  }
  for (const [key, value] of Object.entries(seed.workshopsByFactory || {})) {
    catalog.workshopsByFactory.records.set(normalized(key), { data: value, fetchedAt })
  }
  for (const [key, value] of Object.entries(seed.processSectionsByWorkshop || {})) {
    catalog.processSectionsByWorkshop.records.set(seedKey(key), { data: value, fetchedAt })
  }
  for (const [key, value] of Object.entries(seed.linesByProcessSection || {})) {
    catalog.linesByProcessSection.records.set(seedKey(key), { data: value, fetchedAt })
  }
}

function seedKey(key: string): string {
  if (key.startsWith('[')) return catalogKey(...JSON.parse(key) as string[])
  const [factory = '', workshop = '', section] = key.split('|')
  const workshopName = (readCatalog(catalog.workshopsByFactory, normalized(factory)) || [])
    .find((item) => normalized(item.workshopName) === normalized(workshop))?.workshopName || workshop
  const parts = [factory, workshopName]
  if (section !== undefined) {
    const sectionName = (readCatalog(catalog.processSectionsByWorkshop, catalogKey(...parts)) || [])
      .find((item) => normalized(item.processSection) === normalized(section))?.processSection || section
    parts.push(sectionName)
  }
  return catalogKey(...parts)
}
