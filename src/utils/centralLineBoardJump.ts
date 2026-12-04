/**
 * 中控看板到线体看板的候选生成与消歧。
 * 基地和帐套固定为来源范围；车间/制造部词表不一致时可在同帐套内回退。
 * 目录未就绪或仍有歧义时保留来源参数，由目标页继续解析，不代选其他帐套。
 */

import {
  createSmtOrgMatchContext,
  filterSmtRoutesByOrg,
  findAuthorizedSmtKbn01Route,
  formatSmtWorkshopLabel,
  type AuthorizedSmtRouteLookupResult,
} from '@/api/smtPortalFilters'
import type { Kbn01RouteOption } from '@/types/kbn01'
import { resolveLineProcessSection } from '@/api/smtRouteCascadeIndex'
import { resolveProcessSectionForLine } from '@/config/smtProduction'

/** 线体看板跳转 query。键与 `SMT_ROUTE_QUERY_FIELDS` 一致。 */
export type LineBoardJumpQuery = Record<string, string>

/** 中控和线体看板的组织字段不同：中控账套 → 线体 department，制造部 → majorLine。 */
export function buildLineBoardSourceQuery(
  source: Record<string, unknown>,
  workshopSegcode = '',
): LineBoardJumpQuery {
  const query: LineBoardJumpQuery = {}
  for (const key of [
    'base',
    'model',
    'date',
    'mode',
    'a6Variant',
    'showDeploymentPoint',
    'showEsd',
    'showEnvironment',
    'showTop3',
    'repairStyle',
  ]) {
    const value = String(source[key] ?? '').trim()
    if (value) query[key] = value
  }
  const accountSet = String(source.accountSet ?? '').trim()
  const department = accountSet || String(source.department ?? '').trim()
  const majorLine = String(source.majorLine || (accountSet ? source.department : '') || '').trim()
  const workshop = workshopSegcode.trim() || String(source.workshop ?? '').trim()
  if (department) query.department = department
  if (majorLine) query.majorLine = majorLine
  if (workshop) query.workshop = workshop
  // routeId / customer / line / processSection 属于来源中控，必须由目标重新生成。
  return query
}

/**
 * 目标线体看板「车间」筛选取值。
 *
 * 来源中控看板的 `workshop` 不一定是线体看板的车间词表：
 * 示例客户 zkkbsscode 车间的 `segcode` 是 GUID（如 `0b35ed31-…`），线体看板-HMI 用的是
 * TBLSEG 车间（`segDesc`，如「南昌组装车间」；匹配键里也接受 `segcode`）。
 * 直接把来源值带过去会让目标页「车间」显示 GUID，并把线体候选过滤为空。
 *
 * 这里用已经解析出来的 KBN-01 路由回填目标侧取值：优先 `segDesc`，缺失时退回 `segcode`。
 * 路由目录未预热或 `routeId` 为空时返回空串，调用方应删除 `workshop`，
 * 交给目标页面自行解析，不能把来源值再带进 URL。
 */
export function resolveLineBoardTargetWorkshop(
  routes: readonly Kbn01RouteOption[] | null | undefined,
  routeId: string | undefined,
): string {
  const id = String(routeId ?? '').trim()
  if (!id || !routes) return ''
  const route = routes.find((item) => item.routeId === id)
  const workshop = route
    ? formatSmtWorkshopLabel(route.segcode, route.segDesc ?? '').trim()
    : ''
  // 目标侧也不接受 UUID：宁可交给目标页面自行解析，也不让 GUID 再次显示在筛选里。
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(workshop)
    ? ''
    : workshop
}

/** 当前线体的业务台账优先于整屏车间的工段，未命中时才使用快照/车间工段。 */
export function resolveCentralLineProcessSection(line: string, fallback: string, workshop = ''): string {
  return resolveProcessSectionForLine(line, resolveLineProcessSection(line, workshop) || fallback, workshop)
}

/**
 * 组织维度的一个候选变体。
 *
 * 字段**可缺省**：缺省表示「这一档不带该维度」（比带一个错值更诚实 ——
 * 带错值会让 `matchesSmtOrgDimension` 过滤出 0 条并静默回落，看起来像「没过滤」）。
 */
export interface LineBoardOrgVariant {
  /** 仅用于日志/断言，不参与 query 生成。 */
  label: string
  base?: string
  department?: string
  majorLine?: string
  workshop?: string
}

export type LineBoardPickReason = 'resolved' | 'unresolved' | 'no-routes'

export interface LineBoardPickResult {
  query: LineBoardJumpQuery
  reason: LineBoardPickReason
  /** `unresolved` 时给出内部回落到全局匹配后的条数，用于日志（现场报错里的那个数字）。 */
  matchCount: number
  /** 命中的候选在候选序列里的下标。 */
  index: number
  /**
   * 该候选的**组织维度过滤**（未回落前）命中条数。
   * `1` 表示「基地/账套/车间真的把它缩到了唯一一条」；`0` 表示这几个维度一个也没匹配上、
   * 结果是靠全局回落拿到的 —— 两者都能让线体看板跑起来，但只有前者能证明值口径是对的。
   */
  scopedMatchCount: number
}

/**
 * 生成候选 query：**客户外层、组织变体内层**，顺序即优先级（越靠前越具体）。
 *
 * 客户放外层是为了保持与既有行为一致（`[当前客户, ...DASHBOARD_CUSTOMERS]` 的顺序由调用方给）。
 */
export function buildLineBoardCandidates(options: {
  customers: readonly string[]
  processSection: string
  lineCode: string
  orgVariants: readonly LineBoardOrgVariant[]
}): LineBoardJumpQuery[] {
  const out: LineBoardJumpQuery[] = []
  const seen = new Set<string>()
  for (const customer of options.customers) {
    for (const variant of options.orgVariants) {
      const query: LineBoardJumpQuery = {
        processSection: options.processSection,
        line: options.lineCode,
      }
      // 通用中控没有固定客户。省略 customer 后，线体看板按“工段 + 线体”
      // 解析对应客户，避免把通用入口错误地带到示例客户布局。
      if (customer) query.customer = customer
      if (variant.base) query.base = variant.base
      if (variant.department) query.department = variant.department
      if (variant.majorLine) query.majorLine = variant.majorLine
      if (variant.workshop) query.workshop = variant.workshop
      const key = JSON.stringify(query)
      if (seen.has(key)) continue
      seen.add(key)
      out.push(query)
    }
  }
  return out
}

/** 用**真实**KBN-01 路由目录跑一次消歧（与线体看板页面用的是同一个函数，口径不会漂）。 */
export function lookupLineBoardQuery(
  routes: readonly Kbn01RouteOption[],
  query: LineBoardJumpQuery,
): AuthorizedSmtRouteLookupResult {
  return findAuthorizedSmtKbn01Route(routes, {
    processSection: query.processSection ?? '',
    line: query.line ?? '',
    base: query.base ?? '',
    department: query.department ?? '',
    majorLine: query.majorLine ?? '',
    workshop: query.workshop ?? '',
  })
}

/** 组织维度、制程段和线体精确过滤后的条数。 */
export function scopedLineBoardMatchCount(
  routes: readonly Kbn01RouteOption[],
  query: LineBoardJumpQuery,
): number {
  return filterSmtRoutesByOrg(
    routes,
    {
      base: query.base ?? '',
      department: query.department ?? '',
      majorLine: query.majorLine ?? '',
      workshop: query.workshop ?? '',
      processSection: query.processSection ?? '',
      line: query.line ?? '',
    },
    createSmtOrgMatchContext(routes),
  ).length
}

/** 优先选择组织精确命中的路由，其次尝试同帐套的旧车间词表兼容。 */
export function pickResolvedLineBoardQuery(
  routes: readonly Kbn01RouteOption[] | null | undefined,
  candidates: readonly LineBoardJumpQuery[],
): LineBoardPickResult | null {
  if (candidates.length === 0) return null
  if (!routes || routes.length === 0) {
    return { query: candidates[0], reason: 'no-routes', matchCount: 0, index: 0, scopedMatchCount: 0 }
  }

  // 一次性把每档的「组织维度命中数」与「能否整体解析」都算出来，避免重复跑过滤。
  const sourceBase = candidates.find((query) => query.base?.trim())?.base
  const sourceDepartment = candidates.find((query) => query.department?.trim())?.department
  const evaluated = candidates.map((candidate) => {
    // Candidate fallbacks may relax a child vocabulary, but must never silently choose a
    // different account merely because its line code happens to match.
    const query = candidate.base === sourceBase && candidate.department === sourceDepartment ? candidate : {
      ...candidate,
      ...(sourceBase ? { base: sourceBase } : {}),
      ...(sourceDepartment ? { department: sourceDepartment } : {}),
    }
    const scopedMatchCount = scopedLineBoardMatchCount(routes, query)
    const hit = lookupLineBoardQuery(routes, query)
    return { query, scopedMatchCount, routeId: hit.route?.routeId, matchCount: hit.matchCount }
  })
  const maxMatchCount = evaluated.reduce((max, item) => Math.max(max, item.matchCount ?? 0), 0)

  // ① 组织维度真的缩到了唯一一条 —— 最理想。
  const uniqueIndex = evaluated.findIndex((item) => item.scopedMatchCount === 1 && !!item.routeId)
  if (uniqueIndex >= 0) {
    return {
      query: { ...evaluated[uniqueIndex].query, routeId: evaluated[uniqueIndex].routeId! },
      reason: 'resolved',
      matchCount: 1,
      index: uniqueIndex,
      scopedMatchCount: 1,
    }
  }

  // ② 车间词表不同时，仍只在来源基地和帐套内解析。
  const resolvedIndex = evaluated.findIndex((item) => !!item.routeId)
  if (resolvedIndex >= 0) {
    return {
      query: { ...evaluated[resolvedIndex].query, routeId: evaluated[resolvedIndex].routeId! },
      reason: 'resolved',
      matchCount: 1,
      index: resolvedIndex,
      scopedMatchCount: evaluated[resolvedIndex].scopedMatchCount,
    }
  }

  // ③ 仍未解析：保留第一个有匹配的具体范围，全部未匹配则保留来源候选。
  const scopedIndexes = evaluated
    .map((item, index) => (item.scopedMatchCount > 0 ? index : -1))
    .filter((index) => index >= 0)
  const fallbackIndex = scopedIndexes.length > 0 ? scopedIndexes[0] : 0
  return {
    query: evaluated[fallbackIndex].query,
    reason: 'unresolved',
    matchCount: maxMatchCount,
    index: fallbackIndex,
    scopedMatchCount: evaluated[fallbackIndex].scopedMatchCount,
  }
}
