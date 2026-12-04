/**
 * KBN-01 授权路由切片的**纯函数**口径（无 IO / 无浏览器依赖）。
 *
 * 同一份 `/v1/kbn01/routes` 目录现在可以按两种维度切片：
 * - `bigsscode`：账套（制造部）切片；
 * - `fields`：字段投影。
 *
 * 内存缓存身份 = `namespace + scope + fields`，IndexedDB 记录键也按同一口径生成。
 * 这里只做 trim / 去重 / 排序，保证同一个切片无论参数书写顺序如何都落到同一身份。
 * 空 `bigsscode` 与空 `fields` 统一记为 `*`，即**全量默认字段集**。
 */

export type Kbn01RoutesScope = {
  bigsscode?: string
  fields?: readonly string[]
}

export const KBN01_ROUTES_FULL_SCOPE = '*'
export const KBN01_ROUTES_DEFAULT_FIELDS = '*'

export function normalizeKbn01RoutesBigsscode(value: string | null | undefined): string {
  const code = typeof value === 'string' ? value.trim() : ''
  // C# DalBase.GetConn/GetDBCode: dep6 and LCT_MESSMT select the same second-phase SMT DB.
  // KBN-01 publishes that source under dep6; third-phase LCT_MES3HSMT stays a separate scope.
  return code.toUpperCase() === 'LCT_MESSMT' ? 'dep6' : code
}

export function normalizeKbn01RoutesFields(fields: readonly string[] | null | undefined): string[] {
  if (!fields || fields.length === 0) return []
  const unique = new Map<string, string>()
  for (const field of fields) {
    const trimmed = typeof field === 'string' ? field.trim() : ''
    if (!trimmed) continue
    const key = trimmed.toLowerCase()
    // 后端按大小写不敏感匹配字段名；同一字段的两种写法只保留第一次出现的拼写。
    if (!unique.has(key)) unique.set(key, trimmed)
  }
  return [...unique.values()].sort((left, right) => {
    const leftKey = left.toLowerCase()
    const rightKey = right.toLowerCase()
    if (leftKey < rightKey) return -1
    if (leftKey > rightKey) return 1
    return left < right ? -1 : left > right ? 1 : 0
  })
}

/** `bigsscode` 切片键；空/全空 → `*`（全量）。 */
export function kbn01RoutesScopeKey(bigsscode?: string | null): string {
  return normalizeKbn01RoutesBigsscode(bigsscode) || KBN01_ROUTES_FULL_SCOPE
}

/** `fields` 投影键；空集合 → `*`（默认完整字段集）。 */
export function kbn01RoutesFieldsKey(fields?: readonly string[] | null): string {
  const normalized = normalizeKbn01RoutesFields(fields)
  return normalized.length > 0 ? normalized.join(',') : KBN01_ROUTES_DEFAULT_FIELDS
}

/** 内存缓存身份：namespace + scope + fields。 */
export function buildKbn01RoutesCacheIdentity(
  namespace: string,
  bigsscode?: string | null,
  fields?: readonly string[] | null,
): string {
  return [
    namespace,
    kbn01RoutesScopeKey(bigsscode),
    kbn01RoutesFieldsKey(fields),
  ].join('\u0000')
}

/**
 * `/routes` 的查询串；全量默认字段集返回 `''`，保持既有 URL 与响应完全不变。
 * 字段名按后端约定用逗号分隔（由 `URLSearchParams` 负责编码）。
 */
export function buildKbn01RoutesQueryString(
  bigsscode?: string | null,
  fields?: readonly string[] | null,
): string {
  const params = new URLSearchParams()
  const scope = normalizeKbn01RoutesBigsscode(bigsscode)
  if (scope) params.set('bigsscode', scope)
  const normalizedFields = normalizeKbn01RoutesFields(fields)
  if (normalizedFields.length > 0) params.set('fields', normalizedFields.join(','))
  const query = params.toString()
  return query ? `?${query}` : ''
}
