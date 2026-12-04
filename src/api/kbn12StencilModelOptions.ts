/**
 * KBN-12 钢网状态看板「机型」候选派生。
 *
 * 后端联调接口只有 base / accountSet / workshop / line 级联与 route 快照，
 * 没有机型发现接口；而机型在快照明细行里已经存在（model / longcheerModel / bpcode），
 * 且 StencilStatusDashboard 也只对机型做行级过滤（机型不参与 route 解析）。
 *
 * 因此机型候选值必须从「当前上游筛选范围（基地 → 账套 → 制造部 → 线体）」对应的
 * 快照明细里去重派生：上游范围变化 → 候选随之变化，选中机型后仍能展示其它机型候选。
 */

import {
  fetchStencilStatusSnapshot,
  type StencilStatusViewModel,
} from './legacyDashboardSnapshots'
import { parseStencilLineValues } from './kbn12StencilPortal'
import { getAuthCacheNamespace, onAuthCacheSessionChange } from '@/security/authCacheSession'

type StencilModelRow = StencilStatusViewModel['stencilData'][number]

function text(value: unknown): string {
  return typeof value === 'string' || typeof value === 'number' ? String(value).trim() : ''
}

/** 与 StencilStatusDashboard 的行过滤一致：下拉值按 CSV 展开后精确匹配行字段。 */
function matchesQueryValue(actual: unknown, expected: unknown): boolean {
  const target = text(actual)
  const expectedValues = text(expected).split(',').map((value) => value.trim()).filter(Boolean)
  if (expectedValues.length === 0) return true
  return expectedValues.includes(target)
}

/** 机型候选归属：基地 | 账套 | 制造部 | 线体（线体按字典序规范化，避免多选顺序抖动）。 */
export function buildStencilModelScopeKey(values: Record<string, unknown> = {}): string {
  const lines = parseStencilLineValues(values)
    .slice()
    .sort((left, right) => left.localeCompare(right))
  return [
    text(values.base),
    text(values.accountSet),
    text(values.workshop ?? values.workshopName),
    lines.join(','),
  ].join('|')
}

/**
 * 从快照明细派生机型候选：先按当前上游条件收敛行，再对 model 去重排序。
 * @param rows 快照明细（StencilStatusViewModel.stencilData）
 * @param values 当前上游筛选值：base / accountSet / workshop / line
 */
export function collectStencilModels(
  rows: readonly StencilModelRow[],
  values: Record<string, unknown> = {},
): string[] {
  const models = new Set<string>()
  for (const row of rows || []) {
    if (!matchesQueryValue(row.base, values.base)) continue
    if (!matchesQueryValue(row.accountSet, values.accountSet)) continue
    const workshop = text(values.workshop) || text(values.workshopName)
    if (workshop && !matchesQueryValue(row.workshopName, workshop)) continue
    if (!matchesQueryValue(row.line, values.line ?? values.lineCode ?? values.sscode)) continue
    const model = text(row.model)
    if (model) models.add(model)
  }
  return [...models].sort((left, right) => left.localeCompare(right, 'zh-CN'))
}

const inflightModelLoads = new Map<string, Promise<string[]>>()
const MODEL_WARMING_BUDGET_MS = 20_000
const MODEL_WARMING_RETRY_CAP_MS = 10_000

onAuthCacheSessionChange(() => inflightModelLoads.clear())

async function fetchStencilModels(values: Record<string, unknown>): Promise<string[]> {
  const accountSet = text(values.accountSet)
  if (!accountSet) return []
  // 机型本身不参与快照查询：带上已选机型会把候选收敛成 1 条，无法再切换其它机型。
  const query: Record<string, unknown> = { accountSet }
  const base = text(values.base)
  if (base) query.base = base
  const workshop = text(values.workshop) || text(values.workshopName)
  if (workshop) query.workshop = workshop
  const line = text(values.line ?? values.lineCode ?? values.sscode)
  if (line) query.line = line

  const warmingStartedAt = Date.now()
  for (;;) {
    const result = await fetchStencilStatusSnapshot(query)
    if (result.data) return collectStencilModels(result.data.stencilData || [], values)
    const warming = result.status === 202 || result.error?.code === 'DATA_WARMING_UP'
    if (!warming) {
      if (result.error?.code === 'LOAD_CANCELLED') {
        throw Object.assign(new Error('请求已取消'), { code: 'LOAD_CANCELLED' })
      }
      // 403/500/timeout and a missing payload are failures, not a successful empty model list.
      throw new Error(result.error?.message || '获取钢网状态快照失败')
    }
    if (Date.now() - warmingStartedAt >= MODEL_WARMING_BUDGET_MS) {
      throw Object.assign(new Error('数据准备中，请稍后重试'), {
        code: 'DATA_WARMING_UP',
        state: 'SYNCING',
      })
    }
    const delayMs = Math.min(
      Math.max(result.error?.retryAfterMs ?? 2000, 1000), MODEL_WARMING_RETRY_CAP_MS)
    await new Promise<void>((resolve) => { window.setTimeout(resolve, delayMs) })
  }
}

/**
 * 加载当前上游范围的机型候选；同一会话、同一范围并发请求只发一次快照。
 * 快照层已有 routeId + ETag 缓存，这里只做 API 去重，不跨会话长期缓存候选。
 */
export function loadStencilStatusModelCascadeOptions(
  values: Record<string, unknown> = {},
): Promise<string[]> {
  const key = `${getAuthCacheNamespace()}|${buildStencilModelScopeKey(values)}`
  const existing = inflightModelLoads.get(key)
  if (existing) return existing
  const task = fetchStencilModels(values)
  const tracked = task.finally(() => {
    if (inflightModelLoads.get(key) === tracked) inflightModelLoads.delete(key)
  })
  inflightModelLoads.set(key, tracked)
  return tracked
}
