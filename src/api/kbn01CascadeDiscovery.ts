/**
 * KBN-01 筛选级联的**逐级发现**端点。
 *
 *   GET /v1/kbn01/bases                     → [{ base: 'HZ', label: '惠州' }]
 *   GET /v1/kbn01/bases/{base}/departments  → [{ departmentLabel, bigsscode }]
 *
 * 背景：`GET /v1/kbn01/routes` 全量清单实测 31,824 条 ≈ 9.4MB，筛选面板一打开就拉全量太慢。
 * 基地 / 制造部两级因此改为逐级调用；大线及以下仍走已有的
 * `/factories/{bigsscode}/filter-catalog`（见 `kbn01PortalFilters.ts`）。
 *
 * 本模块只负责**取数与缓存**：端点未部署（404）时是否回落到全量清单由调用方决定 ——
 * 逐级端点与全量清单必须在同一会话里共存，回退路径不得丢。
 */
import { getAuthCacheNamespace, onAuthCacheSessionChange } from '@/security/authCacheSession'
import type { Kbn01ApiError, Kbn01ApiResult } from '@/types/kbn01'
import { formatUserFacingFilterError } from '@/utils/userFacingError'
import { isWarmingEnvelope, request } from './http'
import { toUnifiedAccountSetLabel } from './accountSetCatalog'
import { loadKbn01TblsegWorkshops } from './kbn01PortalFilters'

const KBN01_ENDPOINT = '/v1/kbn01'
/** 与 `/routes` 内存缓存、filter-catalog 同级 TTL：同一份目录在面板内不重复取。 */
const CASCADE_CACHE_TTL_MS = 120_000
const CASCADE_WARMING_BUDGET_MS = 20_000
const CASCADE_WARMING_RETRY_CAP_MS = 10_000

export interface Kbn01BaseOption {
  /** 后端基地代号（`HZ` / `NC`），逐级请求用它拼路径。 */
  base: string
  /** 界面展示名（`惠州` / `南昌`），与筛选值口径一致。 */
  label: string
}

export interface Kbn01DepartmentOption {
  /** 后端配置的制造部展示名（如「制造五部」）。 */
  departmentLabel: string
  /** 该制造部对应的 MES 账套代号，即 filter-catalog 的 bigsscode。 */
  bigsscode: string
  /** 配置的 Oracle 来源代号；前端据此映射客户表统称。 */
  sourceSystemCode?: string
}

/**
 * 线体看板-HMI 的 TBLSEG 车间目录，保持现有调用字段兼容。
 *
 * - `paramCode`：车间下拉展示名（TBLSEG.SEGDESC）；
 * - `ssCodes`：该车间的 TBLSS 线体编码（逗号分隔）；
 * - `processName`：车间内唯一工段名称，多工段时为空。
 */
export interface Kbn01HmiWorkshopOption {
  segcode: string
  paramCode: string
  processName: string
  ssCodes: string
  sourceSystemCode: string
}

type CachedList<T> = {
  data: T[]
  fetchedAt: number
}

let basesCache: CachedList<Kbn01BaseOption> | null = null
const departmentsCache = new Map<string, CachedList<Kbn01DepartmentOption>>()
const hmiWorkshopsCache = new Map<string, CachedList<Kbn01HmiWorkshopOption>>()
let basesInflight: Promise<Kbn01ApiResult<Kbn01BaseOption[]>> | null = null
const departmentsInflight = new Map<string, Promise<Kbn01ApiResult<Kbn01DepartmentOption[]>>>()
const hmiWorkshopsInflight = new Map<string, Promise<Kbn01ApiResult<Kbn01HmiWorkshopOption[]>>>()
/** One controller per active cascade path so a session change cancels in-flight requests. */
const cascadeControllers = new Map<string, AbortController>()

onAuthCacheSessionChange(clearKbn01CascadeDiscoveryCache)

/** 会话切换 / 退出时清空；调用方无需等待。 */
export function clearKbn01CascadeDiscoveryCache(): void {
  for (const controller of cascadeControllers.values()) controller.abort()
  cascadeControllers.clear()
  basesCache = null
  basesInflight = null
  departmentsCache.clear()
  departmentsInflight.clear()
  hmiWorkshopsCache.clear()
  hmiWorkshopsInflight.clear()
}

function text(value: unknown): string {
  return typeof value === 'string' || typeof value === 'number' ? String(value).trim() : ''
}

function normalized(value: unknown): string {
  return text(value).toLowerCase()
}

function sessionChangedResult<T>(): Kbn01ApiResult<T> {
  return { status: 0, data: null, error: { code: 'LOAD_CANCELLED', message: '请求所属会话已变更' } }
}

/** Let one caller stop waiting on a shared request without cancelling other callers. */
function awaitCascade<T>(
  promise: Promise<Kbn01ApiResult<T[]>>,
  signal?: AbortSignal,
): Promise<Kbn01ApiResult<T[]>> {
  if (!signal) return promise
  if (signal.aborted) return Promise.resolve(sessionChangedResult())
  return new Promise((resolve, reject) => {
    const aborted = (): void => resolve(sessionChangedResult())
    signal.addEventListener('abort', aborted, { once: true })
    promise.then(
      (value) => { signal.removeEventListener('abort', aborted); resolve(value) },
      (error: unknown) => { signal.removeEventListener('abort', aborted); reject(error) },
    )
  })
}

function cascadeError(status: number, detail: string, path: string): Kbn01ApiError {
  // 界面文案只由 formatUserFacingFilterError 决定；接口路径 / 后端原文只进控制台。
  const code = status === 401
    ? 'AUTHENTICATION_REQUIRED'
    : status === 403
      ? 'FORBIDDEN'
      : status === 404
        ? 'NOT_DEPLOYED'
        : 'REQUEST_FAILED'
  return {
    code,
    message: formatUserFacingFilterError({
      source: 'kbn01-cascade',
      status,
      detail: [detail, path].filter((item) => Boolean(item)).join(' | '),
    }),
  }
}

function warmingRetryDelayMs(retryAfterMillis?: number | null): number {
  return Math.min(Math.max(retryAfterMillis ?? 2000, 1000), CASCADE_WARMING_RETRY_CAP_MS)
}

/**
 * 逐级列表端点：202 预热按 Retry-After 有界轮询（预算 20s），其余失败返回带 HTTP 码的
 * 结果对象 —— 调用方按 `status === 404` 判断「端点未部署」并回落全量清单。
 */
async function loadKbn01CascadeList<T>(
  path: string,
  normalizeRow: (row: unknown) => T | null,
): Promise<Kbn01ApiResult<T[]>> {
  const namespace = getAuthCacheNamespace()
  const warmingStartedAt = Date.now()
  const controller = new AbortController()
  cascadeControllers.set(path, controller)
  try {
    for (;;) {
      const response = await request<unknown>({
        url: `${KBN01_ENDPOINT}${path}`,
        method: 'GET',
        signal: controller.signal,
      })
      if (getAuthCacheNamespace() !== namespace || controller.signal.aborted) return sessionChangedResult()
      if (isWarmingEnvelope(response) && Date.now() - warmingStartedAt < CASCADE_WARMING_BUDGET_MS) {
        await new Promise((resolve) => window.setTimeout(resolve, warmingRetryDelayMs(response.retryAfterMillis)))
        if (getAuthCacheNamespace() !== namespace || controller.signal.aborted) return sessionChangedResult()
        continue
      }
      if (!response.success) {
        const status = response.code > 0 ? response.code : -1
        return { status, data: null, error: cascadeError(status, response.message, path) }
      }
      if (isWarmingEnvelope(response)) {
        return { status: 202, data: null, error: { code: 'DATA_WARMING_UP', message: '数据准备中，请稍后重试' } }
      }
      if (!Array.isArray(response.data)) {
        return { status: response.code, data: null, error: cascadeError(0, 'KBN-01 逐级筛选接口未返回列表数据', path) }
      }
      const rows = response.data
        .map(normalizeRow)
        .filter((row): row is T => row !== null)
      return { status: 200, data: rows, error: null }
    }
  } finally {
    if (cascadeControllers.get(path) === controller) cascadeControllers.delete(path)
  }
}

function isFresh<T>(cache: CachedList<T> | null | undefined): cache is CachedList<T> {
  return Boolean(cache && Date.now() - cache.fetchedAt < CASCADE_CACHE_TTL_MS)
}

function normalizeBaseOption(row: unknown): Kbn01BaseOption | null {
  if (!row || typeof row !== 'object') return null
  const record = row as Record<string, unknown>
  const base = text(record.base ?? record.baseCode)
  const label = text(record.label ?? record.baseLabel ?? record.displayName) || base
  return base ? { base, label } : null
}

function normalizeDepartmentOption(row: unknown): Kbn01DepartmentOption | null {
  if (!row || typeof row !== 'object') return null
  const record = row as Record<string, unknown>
  const departmentLabel = text(record.departmentLabel ?? record.department ?? record.label ?? record.displayName)
  const bigsscode = text(record.bigsscode ?? record.bigssCode ?? record.factoryCode)
  const sourceSystemCode = text(record.sourceSystemCode) || undefined
  return departmentLabel && bigsscode ? { departmentLabel, bigsscode, sourceSystemCode } : null
}

/** GET /v1/kbn01/bases（基地清单，逐级级联的第一级）。 */
export function fetchKbn01Bases(
  options: { signal?: AbortSignal } = {},
): Promise<Kbn01ApiResult<Kbn01BaseOption[]>> {
  getAuthCacheNamespace()
  if (options.signal?.aborted) return Promise.resolve(sessionChangedResult())
  if (isFresh(basesCache)) {
    return Promise.resolve({ status: 200, data: basesCache.data, error: null })
  }
  if (basesInflight) return awaitCascade(basesInflight, options.signal)
  const task = loadKbn01CascadeList('/bases', normalizeBaseOption)
    .then((result) => {
      if (result.data) basesCache = { data: result.data, fetchedAt: Date.now() }
      return result
    })
    .finally(() => {
      if (basesInflight === task) basesInflight = null
    })
  basesInflight = task
  return awaitCascade(task, options.signal)
}

/** GET /v1/kbn01/bases/{base}/departments（该基地下的制造部 + bigsscode）。 */
export function fetchKbn01Departments(
  base: string,
  options: { signal?: AbortSignal } = {},
): Promise<Kbn01ApiResult<Kbn01DepartmentOption[]>> {
  getAuthCacheNamespace()
  if (options.signal?.aborted) return Promise.resolve(sessionChangedResult())
  const baseCode = text(base)
  if (!baseCode) return Promise.resolve({ status: 200, data: [], error: null })
  const key = normalized(baseCode)
  const cached = departmentsCache.get(key)
  if (isFresh(cached)) {
    return Promise.resolve({ status: 200, data: cached.data, error: null })
  }
  const inflight = departmentsInflight.get(key)
  if (inflight) return awaitCascade(inflight, options.signal)
  const task = loadKbn01CascadeList(
    `/bases/${encodeURIComponent(baseCode)}/departments`,
    normalizeDepartmentOption,
  )
    .then((result) => {
      if (result.data) departmentsCache.set(key, { data: result.data, fetchedAt: Date.now() })
      return result
    })
    .finally(() => {
      if (departmentsInflight.get(key) === task) departmentsInflight.delete(key)
    })
  departmentsInflight.set(key, task)
  return awaitCascade(task, options.signal)
}

/**
 * 线体看板-HMI 的车间目录。
 *
 * C# 示例客户组包/板测/SMT 看板的登录页都用 `TBLSEG.SEGDESC` 展示车间（见 XMKB_Index.js、
 * KanBan_BCIndex.js、XMKB_SMTIndex.js 的 `GetSegData`）。这里从同一份
 * filter-catalog 投影 TBLSEG 车间；目录不可用或为空时由调用方回退标准级联，
 * 不回退中控 `zkkbsscode` 目录，以免混入另一套车间名称。
 */
export function fetchKbn01HmiWorkshops(
  bigsscode: string,
): Promise<Kbn01ApiResult<Kbn01HmiWorkshopOption[]>> {
  const code = text(bigsscode)
  if (!code) return Promise.resolve({ status: 200, data: [], error: null })
  const key = normalized(code)
  const cached = hmiWorkshopsCache.get(key)
  if (isFresh(cached)) {
    return Promise.resolve({ status: 200, data: cached.data, error: null })
  }
  const inflight = hmiWorkshopsInflight.get(key)
  if (inflight) return inflight
  const load = async (): Promise<Kbn01ApiResult<Kbn01HmiWorkshopOption[]>> => {
    try {
      return { status: 200, data: await loadKbn01TblsegWorkshops(code), error: null }
    } catch (error) {
      // 目录不可用时由调用方回退标准级联，但不能把失败伪装成「成功空目录」：
      // 返回独立的 error，且不写入 HMI 车间缓存，下一次打开仍会重试。
      // 不得回退 zkkbsscode 中控叫法，否则同一帐套又会混入另一套车间名称。
      const detail = error as { status?: number; code?: string; message?: string }
      console.warn('[KBN-18] TBLSEG 车间目录不可用', error)
      return {
        status: detail.status ?? -1,
        data: null,
        error: {
          code: detail.code || 'KBN01_TBLSEG_DIRECTORY_UNAVAILABLE',
          message: detail.message || 'TBLSEG 车间目录不可用',
        },
      }
    }
  }
  const task = load()
    .then((result) => {
      if (result.data) {
        hmiWorkshopsCache.set(key, { data: result.data, fetchedAt: Date.now() })
      }
      return result
    })
    .finally(() => {
      if (hmiWorkshopsInflight.get(key) === task) hmiWorkshopsInflight.delete(key)
    })
  hmiWorkshopsInflight.set(key, task)
  return task
}

/** 已加载的基地清单（未加载过 → []）。 */
export function kbn01CascadeBases(): Kbn01BaseOption[] {
  return basesCache?.data ?? []
}

/** 已加载的某基地制造部清单（未加载过 → []）。 */
export function kbn01CascadeDepartments(selectedBase: string): Kbn01DepartmentOption[] {
  const key = normalized(resolveKbn01BaseCode(selectedBase))
  return (key ? departmentsCache.get(key)?.data : undefined) ?? []
}

/**
 * 选中的基地值（展示名或代号，历史链接两套都出现过）→ 后端基地代号。
 * 基地清单还没加载 / 查不到时原样返回，避免把历史值挡在门外。
 */
export function resolveKbn01BaseCode(selected: string): string {
  const key = normalized(selected)
  if (!key) return ''
  const matched = (basesCache?.data ?? []).find(
    (option) => normalized(option.label) === key || normalized(option.base) === key,
  )
  return matched ? matched.base : text(selected)
}

/**
 * 制造部展示名 / 账套代号 → MES bigsscode，**取自 `/bases/{base}/departments` 的结果**
 * （不再从全量授权路由反查）。端点未加载 / 查不到时返回 `''`，调用方再走路由兜底。
 */
export function resolveKbn01CascadeDepartmentBigsscode(
  selectedBase: string,
  departmentLabel: string,
): string {
  const selected = normalized(departmentLabel)
  if (!selected) return ''
  const matched = kbn01CascadeDepartments(selectedBase).find(
    (option) => normalized(option.departmentLabel) === selected
      || normalized(option.bigsscode) === selected
      || normalized(toUnifiedAccountSetLabel(option.sourceSystemCode)) === selected,
  )
  return matched ? matched.bigsscode : ''
}
