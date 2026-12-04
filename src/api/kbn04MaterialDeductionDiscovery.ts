/**
 * KBN-04（SMT 扣料）逐级筛选发现。
 *
 *   GET /v1/dashboards/SMT_MATERIAL_DEDUCTION/factories
 *     → [{ bigsscode, routeId, displayName, sourceSystemCode }]
 *   GET /v1/dashboards/SMT_MATERIAL_DEDUCTION/factories/{bigsscode}/lines?q=
 *     → [{ bigsscode, sscode, routeId, sourceSystemCode }]
 *
 * 背景：此前「基地 → 账套 → 线体」三级全部由 `/routes` 全量清单在浏览器侧汇总，
 * 面板打开即拉全量。这两个端点让每一级只取上一级选中值对应的下一级
 * （见《SMT扣料看板-前端联调接口文档》的推荐流程）。轨道（track）**没有**逐级端点，
 * 仍从 `/routes` 的 `paramAlias` 派生（见 `kbn04PortalFilters.ts`）。
 *
 * 展示口径沿用既有唯一入口：`sourceSystemCode` → `toUnifiedAccountSetLabel` → 客户表统称，
 * 且只放行四帐套白名单（`SMT_MATERIAL_DEDUCTION_LEGACY_ACCOUNT_SETS`）内的项 ——
 * 与全量清单路径（`cascadeSmtMaterialDeductionOptions` → `filterCanonicalAccountSetLabels`）同口径。
 */
import { getAuthCacheNamespace, onAuthCacheSessionChange } from '@/security/authCacheSession'
import { toUnifiedAccountSetLabel, isCanonicalAccountSetLabel } from './accountSetCatalog'
import { SMT_MATERIAL_DEDUCTION_LEGACY_ACCOUNT_SETS } from './kbn04PortalFilters'
import { requestFilterOptionList } from './filterOptionRequest'

const DASHBOARD_CODE = 'SMT_MATERIAL_DEDUCTION'

export type Kbn04FactoryOption = {
  bigsscode: string
  routeId: string
  displayName: string
  sourceSystemCode: string
}

export type Kbn04LineOption = {
  bigsscode: string
  sscode: string
  routeId: string
  sourceSystemCode: string
}

/** 逐级端点取回的下一级展示值（与全量清单路径同口径）。 */
export type Kbn04StepwiseOptions = {
  base: string[]
  department: string[]
  /** 基地 → 该基地下的账套；面板必须按当前选中基地取用，防止跨基地账套串档。 */
  departmentsByBase: Record<string, string[]>
  lineCode: string[]
}

let factoriesCache: Kbn04FactoryOption[] | null = null
let factoriesInflight: Promise<Kbn04FactoryOption[]> | null = null
const linesCache = new Map<string, Kbn04LineOption[]>()
const linesInflight = new Map<string, Promise<Kbn04LineOption[]>>()
/** 账套展示值（统称 / 代号）→ bigsscode；由 `/factories` 的权威配对填充。 */
const departmentToBigsscode = new Map<string, string>()

onAuthCacheSessionChange(clearKbn04MaterialDeductionDiscoveryCache)

export function clearKbn04MaterialDeductionDiscoveryCache(): void {
  factoriesCache = null
  factoriesInflight = null
  linesCache.clear()
  linesInflight.clear()
  departmentToBigsscode.clear()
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

function accountSetForSourceSystemCode(sourceSystemCode: string) {
  const code = normalized(sourceSystemCode)
  if (!code) return undefined
  return SMT_MATERIAL_DEDUCTION_LEGACY_ACCOUNT_SETS.find(
    (entry) => normalized(entry.sourceSystemCode) === code,
  )
}

function normalizeFactoryOption(row: unknown): Kbn04FactoryOption | null {
  if (!row || typeof row !== 'object') return null
  const record = row as Record<string, unknown>
  const bigsscode = text(record.bigsscode ?? record.bigssCode ?? record.factoryCode)
  if (!bigsscode) return null
  return {
    bigsscode,
    routeId: text(record.routeId),
    displayName: text(record.displayName ?? record.factoryName ?? record.label),
    sourceSystemCode: text(record.sourceSystemCode ?? record.oracleSourceSystemCode),
  }
}

function normalizeLineOption(row: unknown): Kbn04LineOption | null {
  if (!row || typeof row !== 'object') return null
  const record = row as Record<string, unknown>
  const sscode = text(record.sscode ?? record.lineCode ?? record.line)
  if (!sscode) return null
  return {
    bigsscode: text(record.bigsscode ?? record.bigssCode),
    sscode,
    routeId: text(record.routeId),
    sourceSystemCode: text(record.sourceSystemCode ?? record.oracleSourceSystemCode),
  }
}

/** 账套代号 → 基地展示名；白名单外的帐套返回 `''`（与全量清单路径同样整条挡下）。 */
function baseLabelForFactory(option: Kbn04FactoryOption): string {
  const entry = accountSetForSourceSystemCode(option.sourceSystemCode)
  const legacy = SMT_MATERIAL_DEDUCTION_LEGACY_ACCOUNT_SETS.find(
    (item) => normalized(item.bigsscode) === normalized(option.bigsscode),
  )
  return (entry ?? legacy)?.base ?? ''
}

/** 账套代号 → 客户表统称；表外/白名单外返回 `''`。 */
function departmentLabelForFactory(option: Kbn04FactoryOption): string {
  const entry = accountSetForSourceSystemCode(option.sourceSystemCode)
  const legacy = SMT_MATERIAL_DEDUCTION_LEGACY_ACCOUNT_SETS.find(
    (item) => normalized(item.bigsscode) === normalized(option.bigsscode),
  )
  const allowed = entry ?? legacy
  if (!allowed) return ''
  const fromSourceSystem = toUnifiedAccountSetLabel(option.sourceSystemCode || allowed.sourceSystemCode)
  const label = fromSourceSystem || allowed.label
  return isCanonicalAccountSetLabel(label) ? label : ''
}

/** 一级：基地 + 账套（同一个 `/factories` 响应即可覆盖，避免多打一次请求）。 */
export async function fetchKbn04StepwiseFactories(): Promise<Kbn04StepwiseOptions> {
  const factories = await loadFactories()
  const bases: string[] = []
  const departments: string[] = []
  const departmentsByBase: Record<string, string[]> = {}
  for (const option of factories) {
    const base = baseLabelForFactory(option)
    const department = departmentLabelForFactory(option)
    if (!base || !department) continue
    bases.push(base)
    departments.push(department)
    if (!departmentsByBase[base]) departmentsByBase[base] = []
    departmentsByBase[base].push(department)
  }
  for (const [base, values] of Object.entries(departmentsByBase)) {
    departmentsByBase[base] = unique(values)
  }
  return { base: unique(bases), department: unique(departments), departmentsByBase, lineCode: [] }
}

async function loadFactories(): Promise<Kbn04FactoryOption[]> {
  getAuthCacheNamespace()
  if (factoriesCache) return factoriesCache
  if (factoriesInflight) return factoriesInflight
  const task = requestFilterOptionList<Record<string, unknown>>(
    { url: `/v1/dashboards/${DASHBOARD_CODE}/factories`, method: 'GET' },
    '获取账套失败',
  )
    .then((rows) => {
      const options = rows.map(normalizeFactoryOption).filter((row): row is Kbn04FactoryOption => row !== null)
      factoriesCache = options
      for (const option of options) {
        const department = departmentLabelForFactory(option)
        if (!department) continue
        departmentToBigsscode.set(normalized(department), option.bigsscode)
        departmentToBigsscode.set(normalized(option.bigsscode), option.bigsscode)
      }
      return options
    })
    .finally(() => {
      if (factoriesInflight === task) factoriesInflight = null
    })
  factoriesInflight = task
  return task
}

/** 二级：账套（bigsscode）下的线体。 */
export async function fetchKbn04StepwiseLines(
  bigsscode: string,
  queryPrefix = '',
): Promise<string[]> {
  const factory = text(bigsscode)
  if (!factory) return []
  const options = await loadLines(factory, queryPrefix)
  return unique(options.map((option) => option.sscode))
}

async function loadLines(bigsscode: string, queryPrefix: string): Promise<Kbn04LineOption[]> {
  getAuthCacheNamespace()
  const cacheKey = `${normalized(bigsscode)}|${text(queryPrefix)}`
  const cached = linesCache.get(cacheKey)
  if (cached) return cached
  const existing = linesInflight.get(cacheKey)
  if (existing) return existing
  const prefix = text(queryPrefix)
  const task = requestFilterOptionList<Record<string, unknown>>(
    {
      url: `/v1/dashboards/${DASHBOARD_CODE}/factories/${encodeURIComponent(bigsscode)}/lines`,
      method: 'GET',
      params: prefix ? { q: prefix } : undefined,
    },
    '获取线体失败',
  )
    .then((rows) => {
      const options = rows.map(normalizeLineOption).filter((row): row is Kbn04LineOption => row !== null)
      // 搜索前缀命中的子集不得覆盖该帐套的完整线体清单。
      if (!prefix) linesCache.set(cacheKey, options)
      return options
    })
    .finally(() => {
      if (linesInflight.get(cacheKey) === task) linesInflight.delete(cacheKey)
    })
  if (!prefix) linesInflight.set(cacheKey, task)
  return task
}

/**
 * 选中的账套展示值 / 代号 → 逐级请求用的 bigsscode。
 * `/factories` 尚未加载或该值不在白名单内时返回 `''`，调用方保持路由目录兜底。
 */
export function resolveKbn04BigsscodeForDepartment(department: string): string {
  const key = normalized(department)
  if (!key) return ''
  return departmentToBigsscode.get(key) ?? ''
}
