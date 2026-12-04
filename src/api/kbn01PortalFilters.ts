import { request, isWarmingEnvelope } from './http'
import type { Kbn01RouteOption } from '@/types/kbn01'
import { normalizeKbn01RouteValue } from '@/utils/smtRouteMetadata'
import {
  filterSmtRoutesByOrg,
  resolveSmtDepartmentBigsscode,
  resolveWorkshopDesc,
} from './smtPortalFilters'
import { KBN01_PROCESS_SECTION_NAMES } from './kbn01ProcessSections'
import { isMappedSourceSystemCode, sourceSystemCodeForUnifiedAccountSetLabel } from './accountSetCatalog'
import { formatUserFacingFilterError } from '@/utils/userFacingError'
import { isFilterSyncing } from './filterSyncStatus'
import { getAuthCacheNamespace, onAuthCacheSessionChange } from '@/security/authCacheSession'
import { normalizeKbn01RoutesBigsscode } from './kbn01RoutesScope'

export function formatKbn01WorkshopLabel(segcode: string | null, segDesc: string | null): string {
  return resolveWorkshopDesc(text(segcode), text(segDesc))
}

function mapOracleLineOptions(lines: readonly Kbn01LineOption[]): string[] {
  return unique(lines.map((line) => normalizeKbn01RouteValue(line.sscode)))
}

const KBN01_ENDPOINT = '/v1/kbn01'

export interface Kbn01BigLineOption {
  paramCode: string | null
  paramAlias: string | null
}

export interface Kbn01WorkshopOption {
  segcode: string | null
  segdesc: string | null
}

export interface Kbn01LineOption {
  sscode: string | null
  /**
   * 逐级补强字段（后端 2026-10 起在 filter-catalog 的 lines 层级下发）：
   * 该线体对应的 KBN-01 授权路由。有 routeId 时前端不必再拉 31,824 条 /routes 全量清单
   * 反查 —— 见 `buildScopedLineRoutes`。
   */
  routeId?: string | null
  kanbanType?: string | null
  processSectionCode?: string | null
  processSectionName?: string | null
}

interface Kbn01FactoryFilterCatalog {
  bigLines: Kbn01BigLineOption[]
  workshopsByAlias: { paramAlias: string; options: Kbn01WorkshopOption[] }[]
  /**
   * 线体目录按车间（segcode）成组：同一车间跨制造部时后端把线体合并成一组，
   * 组上没有 paramAlias（契约见后端 `KBN-01.md`）。旧后端会按「制造部 + 车间」
   * 分别成组并携带 paramAlias，这里一并兼容。
   */
  linesBySegcode: { paramAlias?: string | null; segcode: string; options: Kbn01LineOption[] }[]
}

type CatalogBucket<T> = {
  records: Map<string, { data: T; fetchedAt: number }>
  inflight: Map<string, Promise<T>>
}

type Kbn01PortalCatalog = {
  factories: CatalogBucket<Kbn01FactoryFilterCatalog | null>
  bigLinesByFactory: CatalogBucket<Kbn01BigLineOption[]>
  workshopsByBigLine: CatalogBucket<Kbn01WorkshopOption[]>
  linesByWorkshop: CatalogBucket<Kbn01LineOption[]>
  controller: AbortController
}

const CATALOG_TTL_MS = 120_000
let catalog: Kbn01PortalCatalog = createEmptyCatalog()
onAuthCacheSessionChange(clearKbn01PortalCatalog)

function createBucket<T>(): CatalogBucket<T> {
  return { records: new Map(), inflight: new Map() }
}

function createEmptyCatalog(): Kbn01PortalCatalog {
  return {
    factories: createBucket(),
    bigLinesByFactory: createBucket(),
    workshopsByBigLine: createBucket(),
    linesByWorkshop: createBucket(),
    controller: new AbortController(),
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
  return parts.map((part) => normalized(part)).join('|')
}

function formatKbn01FilterError(status: number, message: string, path = ''): string {
  // 界面文案只在 formatUserFacingFilterError 里决定；这里只组织控制台诊断素材，
  // 开发说明（内部代号 / 接口路径 / HTTP 码）不得出现在界面上。
  return formatUserFacingFilterError({
    source: 'kbn01-filter',
    status,
    detail: [message, path].filter((item) => Boolean(item)).join(' | '),
  })
}

async function requestKbn01Json<T>(path: string, signal: AbortSignal): Promise<T> {
  const response = await request<T>({
    url: `${KBN01_ENDPOINT}${path}`,
    method: 'GET',
    signal,
  })
  if (!response.success) {
    throw new Error(formatKbn01FilterError(response.code, response.message, path))
  }
  if (isWarmingEnvelope(response)) {
    throw new Error('数据准备中，请稍后重试')
  }
  if (!Array.isArray(response.data)) {
    throw new Error('KBN-01 筛选接口返回空数据')
  }
  return response.data as T
}

export function clearKbn01PortalCatalog(): void {
  catalog.controller.abort()
  catalog = createEmptyCatalog()
}

function readFreshCatalog<T>(bucket: CatalogBucket<T>, key: string): T | undefined {
  const record = bucket.records.get(key)
  if (record && Date.now() - record.fetchedAt < CATALOG_TTL_MS) return record.data
  bucket.records.delete(key)
  return undefined
}

function loadCatalog<T>(
  owner: Kbn01PortalCatalog,
  bucket: CatalogBucket<T>,
  key: string,
  stateUrl: string,
  isEmpty: (data: T) => boolean,
  load: () => Promise<T>,
): Promise<T> {
  const cached = readFreshCatalog(bucket, key)
  if (cached !== undefined) return Promise.resolve(cached)
  const inflight = bucket.inflight.get(key)
  if (inflight) return inflight
  const task = load().then((data) => {
    getAuthCacheNamespace()
    if (catalog !== owner) throw new Error('请求所属会话已变更')
    // An empty SYNCING scope is a state, not a stable catalog: leave it uncached so the
    // next request sees the background demand/full sync result.
    if (!(isEmpty(data) && isFilterSyncing(stateUrl))) {
      bucket.records.set(key, { data, fetchedAt: Date.now() })
    }
    return data
  }).finally(() => {
    if (bucket.inflight.get(key) === task) bucket.inflight.delete(key)
  })
  bucket.inflight.set(key, task)
  return task
}

function isFactoryFilterCatalog(value: unknown): value is Kbn01FactoryFilterCatalog {
  if (!value || typeof value !== 'object') return false
  const data = value as Kbn01FactoryFilterCatalog
  if (!Array.isArray(data.bigLines) || !Array.isArray(data.workshopsByAlias) || !Array.isArray(data.linesBySegcode)) return false
  const nullableText = (field: unknown) => field === null || typeof field === 'string'
  const optionalText = (field: unknown) => field === undefined || nullableText(field)
  if (!data.bigLines.every((row) => row && nullableText(row.paramCode) && nullableText(row.paramAlias))) return false
  if (!data.workshopsByAlias.every((group) => group && typeof group.paramAlias === 'string' && Array.isArray(group.options)
    && group.options.every((row) => row && nullableText(row.segcode) && nullableText(row.segdesc)))) return false
  if (!data.linesBySegcode.every((group) => group && optionalText(group.paramAlias)
    && typeof group.segcode === 'string' && Array.isArray(group.options)
    && group.options.every((row) => row && nullableText(row.sscode)))) return false
  const aliases = new Set(data.bigLines.map((row) => row.paramAlias).filter((field) => field !== null))
  const aliasGroups = new Set(data.workshopsByAlias.map((group) => group.paramAlias))
  const workshopKeys = new Set(data.workshopsByAlias.flatMap((group) =>
    group.options
      .filter((row) => row.segcode != null)
      .map((row) => catalogKey(group.paramAlias, String(row.segcode)))))
  const workshopSegcodes = new Set(data.workshopsByAlias.flatMap((group) =>
    group.options.map((row) => row.segcode).filter((field) => field !== null)))
  const lineKeys = new Set(data.linesBySegcode.map((group) => group.paramAlias == null
    ? group.segcode
    : catalogKey(group.paramAlias, group.segcode)))
  const lineSegcodes = new Set(data.linesBySegcode.map((group) => group.segcode))
  // 旧形态每组都带 paramAlias：按「制造部 + 车间」逐一对应。
  // 当前后端按车间成组（同名车间的线体已合并），只要每个车间都有线体组即可。
  const groupedByAlias = data.linesBySegcode.every((group) => typeof group.paramAlias === 'string')
  return aliasGroups.size === data.workshopsByAlias.length && aliases.size === aliasGroups.size
    && [...aliases].every((alias) => aliasGroups.has(alias))
    && lineKeys.size === data.linesBySegcode.length
    && (groupedByAlias
      ? workshopKeys.size === lineKeys.size && [...workshopKeys].every((key) => lineKeys.has(key))
      : [...workshopSegcodes].every((segcode) => lineSegcodes.has(segcode)))
}

async function loadFactoryCatalog(bigsscode: string): Promise<Kbn01FactoryFilterCatalog | null> {
  bigsscode = normalizeKbn01RoutesBigsscode(bigsscode)
  getAuthCacheNamespace()
  const owner = catalog
  const path = `/factories/${encodeURIComponent(bigsscode)}/filter-catalog`
  return loadCatalog(owner, owner.factories, normalized(bigsscode), `${KBN01_ENDPOINT}${path}`,
    (data) => data == null || (data.bigLines.length === 0 && data.workshopsByAlias.length === 0
      && data.linesBySegcode.length === 0), async () => {
    const response = await request<unknown>({ url: `${KBN01_ENDPOINT}${path}`, method: 'GET', signal: owner.controller.signal })
    // Older deployed backends have only the three legacy selectors. A real failure remains visible.
    if (!response.success && response.code === 404) return null
    if (!response.success) throw new Error(formatKbn01FilterError(response.code, response.message, path))
    if (isWarmingEnvelope(response)) throw new Error('数据准备中，请稍后重试')
    if (!isFactoryFilterCatalog(response.data)) throw new Error('KBN-01 筛选目录数据不完整')
    return response.data
  })
}

/** 测试 / 预置车间缓存（resolveKbn01Workshop 依赖 workshopsByBigLine）。 */
export function primeKbn01WorkshopCatalog(
  bigsscode: string,
  paramAlias: string,
  workshops: Kbn01WorkshopOption[],
): void {
  getAuthCacheNamespace()
  bigsscode = normalizeKbn01RoutesBigsscode(bigsscode)
  catalog.workshopsByBigLine.records.set(catalogKey(bigsscode, paramAlias), { data: workshops, fetchedAt: Date.now() })
}

async function loadBigLines(bigsscode: string): Promise<Kbn01BigLineOption[]> {
  bigsscode = normalizeKbn01RoutesBigsscode(bigsscode)
  const complete = await loadFactoryCatalog(bigsscode)
  if (complete) return complete.bigLines
  const owner = catalog
  const key = normalized(bigsscode)
  return loadCatalog(owner, owner.bigLinesByFactory, key,
    `${KBN01_ENDPOINT}/factories/${encodeURIComponent(bigsscode)}/big-lines`,
    (data) => data.length === 0,
    () => requestKbn01Json<Kbn01BigLineOption[]>(`/factories/${encodeURIComponent(bigsscode)}/big-lines`, owner.controller.signal),
  )
}

async function loadWorkshops(bigsscode: string, paramAlias: string): Promise<Kbn01WorkshopOption[]> {
  bigsscode = normalizeKbn01RoutesBigsscode(bigsscode)
  const complete = await loadFactoryCatalog(bigsscode)
  if (complete) return complete.workshopsByAlias.find((group) => group.paramAlias === paramAlias)?.options ?? []
  const owner = catalog
  const key = catalogKey(bigsscode, paramAlias)
  return loadCatalog(owner, owner.workshopsByBigLine, key,
    `${KBN01_ENDPOINT}/factories/${encodeURIComponent(bigsscode)}/big-lines/${encodeURIComponent(paramAlias)}/workshops`,
    (data) => data.length === 0,
    () => requestKbn01Json<Kbn01WorkshopOption[]>(`/factories/${encodeURIComponent(bigsscode)}/big-lines/${encodeURIComponent(paramAlias)}/workshops`, owner.controller.signal),
  )
}

async function loadLines(
  bigsscode: string,
  paramAlias: string,
  segcode: string,
): Promise<Kbn01LineOption[]> {
  bigsscode = normalizeKbn01RoutesBigsscode(bigsscode)
  const complete = await loadFactoryCatalog(bigsscode)
  if (complete) {
    // 当前后端的线体组只带 segcode（跨制造部已合并）；旧形态再按 paramAlias 区分。
    return complete.linesBySegcode.find((group) => group.segcode === segcode
      && (group.paramAlias == null || group.paramAlias === paramAlias))?.options ?? []
  }
  const owner = catalog
  const key = catalogKey(bigsscode, paramAlias, segcode)
  return loadCatalog(owner, owner.linesByWorkshop, key,
    `${KBN01_ENDPOINT}/factories/${encodeURIComponent(bigsscode)}/big-lines/${encodeURIComponent(paramAlias)}/workshops/${encodeURIComponent(segcode)}/lines`,
    (data) => data.length === 0,
    () => requestKbn01Json<Kbn01LineOption[]>(`/factories/${encodeURIComponent(bigsscode)}/big-lines/${encodeURIComponent(paramAlias)}/workshops/${encodeURIComponent(segcode)}/lines`, owner.controller.signal),
  )
}

export function resolveKbn01Workshop(
  bigsscode: string,
  majorLine: string,
  workshopLabel: string,
): Kbn01WorkshopOption | undefined {
  getAuthCacheNamespace()
  bigsscode = normalizeKbn01RoutesBigsscode(bigsscode)
  const complete = readFreshCatalog(catalog.factories, normalized(bigsscode))
  const workshops = complete?.workshopsByAlias.find((group) => group.paramAlias === majorLine)?.options
    ?? readFreshCatalog(catalog.workshopsByBigLine, catalogKey(bigsscode, majorLine)) ?? []
  const selected = normalized(workshopLabel)
  if (!selected) return undefined
  return workshops.find((workshop) => {
    const code = text(workshop.segcode)
    const desc = text(workshop.segdesc)
    const label = formatKbn01WorkshopLabel(code, desc)
    const plainDesc = resolveWorkshopDesc(code, desc)
    const legacyLabel = code && plainDesc ? `${plainDesc} (${code})` : ''
    return [label, plainDesc, desc, code, legacyLabel].some(
      (value) => normalized(value) === selected,
    )
  })
}

function resolveWorkshop(
  bigsscode: string,
  majorLine: string,
  workshopLabel: string,
): Kbn01WorkshopOption | undefined {
  return resolveKbn01Workshop(bigsscode, majorLine, workshopLabel)
}

/** 授权路由在当前组织筛选下有哪些线体（用于工段/有数据判断，不用于线体下拉全集）。 */
export function authorizedKbn01LineCodes(
  routes: readonly Kbn01RouteOption[],
  filters: Record<string, string>,
): Set<string> {
  const scoped = filterSmtRoutesByOrg(routes, {
    base: filters.base,
    department: filters.department,
    majorLine: filters.majorLine,
    workshop: filters.workshop,
  })
  return new Set(
    scoped.map((route) => normalizeKbn01RouteValue(route.sscode)).filter(Boolean),
  )
}

/** 逐级模式累积的**授权路由子集**（含 routeId），由 filter-catalog 的 lines 层级长出来。 */
export interface Kbn01PortalScopedRoutes {
  base: string
  bigsscode: string
  segcode: string
  segDesc: string
  routes: Kbn01RouteOption[]
}

export type Kbn01PortalCascadeOptions = {
  majorLines: string[]
  workshops: string[]
  lines: string[]
  /**
   * 仅 `workshop` 层级返回：该车间下带 routeId 的授权路由子集（老后端无补强字段时为 `undefined`）。
   * 调用方据此**逐级累积**路由索引，不再依赖全量清单。
   */
  scopedRoutes?: Kbn01PortalScopedRoutes
}

/**
 * filter-catalog 的 lines 层级 → 授权路由子集。
 *
 * 老后端只给 `sscode`（没有 routeId）→ 返回 `undefined`，调用方继续用全量清单兜底。
 * `processSectionCode` 只在该 code 能映射到工段时写入：写进一个映射不出来的 code 会让
 * `resolveProcessSectionForRoute` 丢掉 kanbanType 回落路径，反而把这条线体判成「无数据」。
 */
function buildScopedLineRoutes(
  lines: readonly Kbn01LineOption[],
  context: {
    base: string
    department: string
    bigsscode: string
    majorLine: string
    segcode: string
    segDesc: string
  },
): Kbn01PortalScopedRoutes | undefined {
  const seen = new Set<string>()
  const routes: Kbn01RouteOption[] = []
  for (const line of lines) {
    const routeId = text(line.routeId)
    const sscode = normalizeKbn01RouteValue(line.sscode)
    if (!routeId || !sscode) continue
    const kanbanType = normalizeKbn01RouteValue(line.kanbanType)
    const key = `${routeId}|${sscode}|${kanbanType}`
    if (seen.has(key)) continue
    seen.add(key)
    const processSectionCode = text(line.processSectionCode)
    const processSectionName = KBN01_PROCESS_SECTION_NAMES[processSectionCode]
    // 账套匹配键从 sourceSystemCode 长出来（见 accountSetCatalog.ts 文件头）。后端这里给的是
    // `{departmentLabel, bigsscode}` 权威配对，把展示名反查回 sourceSystemCode 后写进路由，
    // 选中值与逐级累积的路由就能按全量清单的同一口径匹配（不受 bigsscode 代号形态影响）。
    const sourceSystemCode = sourceSystemCodeForUnifiedAccountSetLabel(context.department)
      || (isMappedSourceSystemCode(context.bigsscode) ? context.bigsscode : '')
    routes.push({
      routeId,
      factoryCode: context.base,
      bigsscode: context.bigsscode,
      paramAlias: context.majorLine,
      segcode: context.segcode,
      segDesc: context.segDesc,
      sscode,
      kanbanType,
      esdApplicable: false,
      ...(sourceSystemCode ? { sourceSystemCode } : {}),
      ...(processSectionName
        ? { processSectionCode, processSectionName }
        : {}),
    })
  }
  if (routes.length === 0) return undefined
  return {
    base: context.base,
    bigsscode: context.bigsscode,
    segcode: context.segcode,
    segDesc: context.segDesc,
    routes,
  }
}

export interface Kbn01TblsegWorkshopOption {
  segcode: string
  paramCode: string
  processName: string
  ssCodes: string
  sourceSystemCode: string
}

/**
 * 线体看板-HMI 的车间目录，按 C# 示例客户组包/板测/SMT 看板口径取 `TBLSEG.SEGDESC`。
 *
 * 那三个 C# 页面（`XMKB/Index`、`demoCustomerBCKanBan/Index`、`XMKB/SMTIndex`）都通过
 * `GetSegData` 以 `TBLSEG.SEGDESC` 展示车间，线体来自 `TBLSS`。本函数从同一份
 * filter-catalog（`workshopsByAlias` + `linesBySegcode`）投影出相同名称和线体集合，
 * 不再使用 `zkkbsscode` 的中控 PARAMCODE 叫法。多个大线指向同一 `segcode` 时只保留一次。
 */
export async function loadKbn01TblsegWorkshops(
  bigsscode: string,
): Promise<Kbn01TblsegWorkshopOption[]> {
  const code = normalizeKbn01RoutesBigsscode(bigsscode)
  if (!code) return []
  const factory = await loadFactoryCatalog(code)
  if (!factory) return []
  // HMI 隐藏制造部层级：同一车间在多个制造部下出现时，线体取并集。
  const linesBySegcode = new Map<string, Kbn01LineOption[]>()
  for (const group of factory.linesBySegcode) {
    const existing = linesBySegcode.get(group.segcode) ?? []
    linesBySegcode.set(group.segcode, [...existing, ...group.options])
  }
  const seen = new Set<string>()
  const result: Kbn01TblsegWorkshopOption[] = []
  for (const group of factory.workshopsByAlias) {
    for (const workshop of group.options) {
      const segcode = text(workshop.segcode)
      const segdesc = text(workshop.segdesc)
      if (!segcode || !segdesc || seen.has(segcode)) continue
      const lines = linesBySegcode.get(segcode) ?? []
      const ssCodes = unique(lines.map((line) => normalizeKbn01RouteValue(line.sscode)))
      if (ssCodes.length === 0) continue
      seen.add(segcode)
      const processNames = unique(lines.map((line) =>
        text(line.processSectionName) || text(KBN01_PROCESS_SECTION_NAMES[text(line.processSectionCode)])))
      result.push({
        segcode,
        paramCode: segdesc,
        processName: processNames.length === 1 ? processNames[0] : '',
        ssCodes: ssCodes.join(','),
        sourceSystemCode: '',
      })
    }
  }
  return result
}

/**
 * 按 HMI 车间线体清单，从 filter-catalog 生成授权路由子集。
 * HMI 隐藏独立制造部层级，因此按线体反查 TBLSEG 车间；每组保留 segcode/segDesc。
 */
export async function loadKbn01HmiScopedRoutes(
  bigsscode: string,
  base: string,
  department: string,
  lineCodes: readonly string[],
): Promise<Kbn01PortalScopedRoutes[]> {
  bigsscode = normalizeKbn01RoutesBigsscode(bigsscode)
  const wanted = new Set(lineCodes.map((line) => normalizeKbn01RouteValue(line)).filter(Boolean))
  if (!text(bigsscode) || wanted.size === 0) return []
  const factory = await loadFactoryCatalog(bigsscode)
  if (!factory) return []

  const aliasBySegcode = new Map<string, string>()
  const descBySegcode = new Map<string, string>()
  for (const group of factory.workshopsByAlias) {
    for (const workshop of group.options) {
      const segcode = text(workshop.segcode)
      if (!segcode) continue
      // 当前后端的线体组不带 paramAlias，退回车间所属的制造部（同名车间取首个）。
      if (!aliasBySegcode.has(segcode)) aliasBySegcode.set(segcode, text(group.paramAlias))
      const desc = text(workshop.segdesc)
      if (desc) descBySegcode.set(segcode, desc)
    }
  }

  const scoped: Kbn01PortalScopedRoutes[] = []
  for (const group of factory.linesBySegcode) {
    const segcode = text(group.segcode)
    if (!segcode) continue
    const matching = group.options.filter(
      (line) => wanted.has(normalizeKbn01RouteValue(line.sscode)),
    )
    if (matching.length === 0) continue
    // 旧形态的线体组带自己的制造部；当前后端按车间合并分组，退回车间所属制造部。
    const routes = buildScopedLineRoutes(matching, {
      base: text(base),
      department: text(department),
      bigsscode: text(bigsscode),
      majorLine: text(group.paramAlias) || aliasBySegcode.get(segcode) || '',
      segcode,
      segDesc: descBySegcode.get(segcode) || '',
    })
    if (routes) scoped.push(routes)
  }
  return scoped
}

export type Kbn01PortalCascadeLoadOptions = {
  /** 逐级模式：`/bases/{base}/departments` 解析出的 bigsscode（优先于从授权路由反查）。 */
  bigsscode?: string
}

export async function loadKbn01PortalCascadeOptions(
  changedKey: string,
  query: Record<string, string>,
  authorizedRoutes: readonly Kbn01RouteOption[],
  options: Kbn01PortalCascadeLoadOptions = {},
): Promise<Partial<Kbn01PortalCascadeOptions>> {
  const department = text(query.department)
  // 逐级模式：账套代号由 `/bases/{base}/departments` 直接给出；没有时才从授权路由反查
  // （老后端 / 回退路径的行为不变）。
  const bigsscode = normalizeKbn01RoutesBigsscode(
    text(options.bigsscode) || resolveSmtDepartmentBigsscode(department, authorizedRoutes),
  )
  const majorLine = text(query.majorLine)
  const workshopLabel = text(query.workshop)

  if (changedKey === 'department') {
    if (!bigsscode) {
      return { majorLines: [], workshops: [], lines: [] }
    }
    const bigLines = await loadBigLines(bigsscode)
    return {
      majorLines: unique(bigLines.map((item) => item.paramAlias).filter((value): value is string => value !== null)),
      workshops: [],
      lines: [],
    }
  }

  if (changedKey === 'majorLine') {
    if (!bigsscode || !majorLine) {
      return { workshops: [], lines: [] }
    }
    const workshops = await loadWorkshops(bigsscode, majorLine)
    return {
      workshops: unique(
        workshops.map((item) => formatKbn01WorkshopLabel(item.segcode, item.segdesc)),
      ),
      lines: [],
    }
  }

  if (changedKey === 'workshop') {
    if (!bigsscode || !majorLine || !workshopLabel) {
      return { lines: [] }
    }
    await loadWorkshops(bigsscode, majorLine)
    const workshop = resolveWorkshop(bigsscode, majorLine, workshopLabel)
    if (!workshop || workshop.segcode === null) return { lines: [] }
    const lines = await loadLines(bigsscode, majorLine, workshop.segcode)
    const scopedRoutes = buildScopedLineRoutes(lines, {
      base: text(query.base),
      department,
      bigsscode,
      majorLine,
      segcode: workshop.segcode,
      segDesc: text(workshop.segdesc),
    })
    // 对齐 C# GetSSData：车间下展示 TBLSS 全部线体，不按授权路由裁剪下拉。
    return {
      lines: mapOracleLineOptions(lines),
      ...(scopedRoutes ? { scopedRoutes } : {}),
    }
  }

  return {}
}

/** Existing selections provide both parent keys; line lookup still waits for its workshop list. */
export async function loadRestoredKbn01PortalCascadeOptions(
  query: Record<string, string>,
  authorizedRoutes: readonly Kbn01RouteOption[],
  loadOptions: Kbn01PortalCascadeLoadOptions = {},
): Promise<{ options: Partial<Kbn01PortalCascadeOptions>; failures: unknown[] }> {
  const keys: string[] = []
  for (const key of ['department', 'majorLine', 'workshop']) {
    if (!text(query[key])) break
    keys.push(key)
  }
  const results = await Promise.allSettled(
    keys.map((key) => loadKbn01PortalCascadeOptions(key, query, authorizedRoutes, loadOptions)),
  )
  const options: Partial<Kbn01PortalCascadeOptions> = {}
  const failures: unknown[] = []
  // Preserve the original parent-to-child merge order, including descendant resets.
  for (const result of results) {
    if (result.status === 'fulfilled') Object.assign(options, result.value)
    else failures.push(result.reason)
  }
  return { options, failures }
}

export { resolveSmtDepartmentBigsscode }
