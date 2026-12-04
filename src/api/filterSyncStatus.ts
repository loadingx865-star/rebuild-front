import { reactive } from 'vue'
import { getAuthCacheNamespace, onAuthCacheSessionChange } from '@/security/authCacheSession'

/**
 * 筛选目录同步状态（后端 `X-Kanban-Filter-State` / `X-Kanban-Filter-Synced-At`）。
 *
 * 后端已把筛选目录改为本地元数据 + 后台同步：请求返回 200，空列表表示该 scope
 * 还没同步（`SYNCING`），不再是 202 预热。前端据此：
 * - 不再把空列表当失败或回退到旧 discovery；
 * - SYNCING 的空结果不进入 30s 目录缓存，demand 同步完成后下一次请求即可拿到数据；
 * - 状态按「认证会话 + 完整查询范围」保存，同一路径的不同参数组不会互相覆盖。
 */
export type KanbanFilterState = 'FRESH' | 'STALE' | 'SYNCING'

export interface FilterSyncStatus {
  state: KanbanFilterState
  syncedAt: string | null
  updatedAt: number
  /** canonical key（会话 + 路径 + 归一化查询），便于诊断。 */
  scope: string
}

const STATE_HEADER = 'x-kanban-filter-state'
const SYNCED_AT_HEADER = 'x-kanban-filter-synced-at'
const DASHBOARD_PATH = /^\/?(?:api\/)?v1\/dashboards\/([^/]+)/i
const KBN01_PATH = /^\/?(?:api\/)?v1\/kbn01(?:\/|$)/i

const statuses = reactive(new Map<string, FilterSyncStatus>())

// 会话切换后，旧身份的同步状态不能继续影响新身份的下拉缓存决策。
onAuthCacheSessionChange(() => statuses.clear())

function readHeader(headers: unknown, name: string): string {
  if (!headers || typeof headers !== 'object') return ''
  const record = headers as Record<string, unknown>
  const getter = record.get
  if (typeof getter === 'function') {
    const value = (getter as (this: unknown, header: string) => unknown).call(headers, name)
    return typeof value === 'string' ? value.trim() : ''
  }
  for (const key of Object.keys(record)) {
    if (key.toLowerCase() === name) {
      const value = record[key]
      return typeof value === 'string' ? value.trim() : ''
    }
  }
  return ''
}

function rawUrl(url: string): string {
  return String(url ?? '').trim()
}

/** 只保留影响目录内容的查询参数；参数顺序归一化，空值参数不影响键。 */
function canonicalQuery(raw: string): string {
  let search = ''
  try {
    if (/^[a-z][a-z0-9+.-]*:\/\//i.test(raw)) {
      search = new URL(raw).search
    }
  } catch {
    search = ''
  }
  if (!search) {
    const index = raw.indexOf('?')
    search = index < 0 ? '' : raw.slice(index)
  }
  const hashIndex = search.indexOf('#')
  if (hashIndex >= 0) search = search.slice(0, hashIndex)
  if (!search || search === '?') return ''
  const params = new URLSearchParams(search)
  const entries = [...params.entries()]
    .filter(([key, value]) => Boolean(key) && value !== '')
    .sort(([leftKey, leftValue], [rightKey, rightValue]) => (
      leftKey === rightKey
        ? (leftValue < rightValue ? -1 : leftValue > rightValue ? 1 : 0)
        : (leftKey < rightKey ? -1 : 1)
    ))
  const normalized = new URLSearchParams()
  for (const [key, value] of entries) normalized.append(key, value)
  return normalized.toString()
}

/** Path only, used for dashboard-code extraction and short diagnostics. */
export function filterStatusPath(url: string): string {
  const raw = rawUrl(url)
  if (!raw) return ''
  let path = raw
  try {
    if (/^[a-z][a-z0-9+.-]*:\/\//i.test(raw)) path = new URL(raw).pathname
  } catch {
    // Keep the raw value; a malformed URL must not break request handling.
  }
  path = path.split('?')[0].split('#')[0]
  if (!path.startsWith('/')) path = '/' + path
  return path.replace(/\/{2,}/g, '/')
}

/**
 * Canonical scope key for one directory read: path plus the query parameters that can change
 * the result. Different parameter groups (factory, department, paramGroupCode, …) and different
 * authentication sessions must never share one state entry.
 */
export function normalizeFilterStatusUrl(url: string): string {
  const path = filterStatusPath(url)
  if (!path) return ''
  const query = canonicalQuery(rawUrl(url))
  return query ? `${path}?${query}` : path
}

export function dashboardCodeForFilterUrl(url: string): string {
  const path = filterStatusPath(url)
  if (KBN01_PATH.test(path)) return 'LINE_DASHBOARD_GENERAL'
  const match = DASHBOARD_PATH.exec(path)
  return match ? decodeURIComponent(match[1]).toUpperCase() : ''
}

function statusKey(url: string): string {
  const scope = normalizeFilterStatusUrl(url)
  if (!scope) return ''
  return `${getAuthCacheNamespace()}|${scope}`
}

export function readFilterSyncStatus(
  headers: unknown,
  now = Date.now(),
): Pick<FilterSyncStatus, 'state' | 'syncedAt' | 'updatedAt'> | null {
  const rawState = readHeader(headers, STATE_HEADER).toUpperCase()
  if (rawState !== 'FRESH' && rawState !== 'STALE' && rawState !== 'SYNCING') return null
  const syncedAt = readHeader(headers, SYNCED_AT_HEADER)
  return {
    state: rawState,
    syncedAt: syncedAt || null,
    updatedAt: now,
  }
}

/** Record one response's state for its own complete request scope. */
export function recordFilterSyncStatus(
  url: string,
  headers: unknown,
  now = Date.now(),
): FilterSyncStatus | null {
  const status = readFilterSyncStatus(headers, now)
  if (!status) return null
  const key = statusKey(url)
  if (!key) return null
  const entry: FilterSyncStatus = { ...status, scope: key }
  statuses.set(key, entry)
  return entry
}

export function getFilterSyncStatus(url: string): FilterSyncStatus | null {
  const key = statusKey(url)
  return key ? statuses.get(key) ?? null : null
}

export function isFilterSyncing(url: string): boolean {
  return getFilterSyncStatus(url)?.state === 'SYNCING'
}

/**
 * Cache decision for a filter list. The caller must pass the state observed on the response
 * that produced `resultLength`; reading another request's last status here is what let a
 * different parameter group mark this scope as FRESH.
 */
export function shouldCacheFilterResult(
  url: string,
  resultLength: number,
  observedState: KanbanFilterState | null | undefined = getFilterSyncStatus(url)?.state,
): boolean {
  return resultLength > 0 || observedState !== 'SYNCING'
}

export function clearFilterSyncStatus(): void {
  statuses.clear()
}

/** Test/debug snapshot; never used for request decisions. */
export function filterSyncStatusSnapshot(): Record<string, FilterSyncStatus> {
  const snapshot: Record<string, FilterSyncStatus> = {}
  for (const [key, value] of statuses.entries()) snapshot[key] = value
  return snapshot
}
