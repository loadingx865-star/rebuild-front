/**
 * 账套（制造部）统一口径 —— 客户《筛选项统一.xlsx》的**唯一真值**。
 *
 * ── 规则（用户 2026-09-23 裁定，全仓库所有看板适用）──────────────────────
 *
 * 1. 后端**所有看板**的路由接口统一返回 `sourceSystemCode`（实测 16 个看板全覆盖）。
 *    前端一律由它映射出账套展示名，取客户 Excel「后端返回值-new」→「前端统称」。
 * 2. 客户表只有 12 条，**表外一律不显示**（含 `MES_ORACLE_NC_ZB` 与 `*_STANDBY` 孪生代号）。
 * 3. **级联逻辑不变**：选了上级（基地）后，仍以该看板后端返回的路由为准 ——
 *    「有数据就显示，没有就不显示」。本模块只负责**把 code 翻译成展示名**，
 *    不负责决定"有哪些账套"，那是各看板 cascade 的职责。
 * 4. **下拉顺序由客户表决定**：一律按 Excel「顺序」列（见
 *    {@link ACCOUNT_SET_SOURCE_SYSTEM_CODES_IN_ORDER}），**不沿用后端路由顺序**。
 *    只排**筛选下拉的展示顺序**，不参与匹配 / 取值（值函数里「统称在第 0 位」的语义不变）。
 *
 * ── 为什么值函数与匹配函数必须共用本模块 ──────────────────────────────────
 *
 * 各看板的账套解析都是同一个形状：`values(route, field)` 既产出下拉选项，
 * 又被 `matches(route, field, selected)` 用来把选中值匹配回路由。因此
 * **只要让值函数把统称放在第 0 位**，下拉显示与路由解析就同时正确 ——
 * 这是本项目唯一的正确改法，别再各看板各写一套。
 *
 * 历史值（旧展示名、裸代号）**必须保留为别名**：历史链接与已渲染的数据仍要能解析，
 * 删了会退化成解析失败。故调用方应写成 `unique([统称, ...legacyValues])`。
 *
 * ── 踩过的坑（务必遵守）──────────────────────────────────────────────────
 *
 * - ⚠️ **不要用 `includes` 子串匹配**判定统称：「制造一部」同时出现在 2 条统称里
 *   （【二期4楼】/【二期2&3楼】），「制造三部」同样（【二期】/【三期】）——
 *   子串匹配会一值命中两 key，唯一性判定失败后解析成 `null`（KBN-09 已实测踩坑）。
 *   必须按**整串相等**比较。
 * - ⚠️ 设备保养看板（KBN-09）**原先整看板豁免**（其「制造部」是 AMS 制造部编号对应的现场短名），
 *   **2026-09-27 起已纳入统一**：`kbn09EquipmentMaintenancePortal` 用一张
 *   AMS 编号 → `sourceSystemCode` 对照表把编号翻成统称，再走本模块收口。
 *   （该表的依据与取舍见该文件里 `EQUIPMENT_DEPARTMENT_SOURCE_SYSTEM_CODES` 的注释。）
 */

/** 后端 `sourceSystemCode` → 客户表「前端统称」。**仅含客户表内的 12 条**。 */
export const SOURCE_SYSTEM_CODE_LABELS: Readonly<Record<string, string>> = {
  MES_ORACLE_HZ_MD1: '惠州-制造-制造一部【二期4楼】',
  MES_ORACLE_HZ_MD3: '惠州-制造-制造一部【二期2&3楼】',
  MES_ORACLE_HZ_PU3L_MESZB: '惠州-制造-制造一部【三期】',
  MES_ORACLE_HZ_SMT: '惠州-制造-制造三部【二期】',
  MES_ORACLE_3H_SMT: '惠州-制造-制造三部【三期】',
  MES_ORACLE_HZ_MD5: '惠州-制造-制造五部',
  MES_ORACLE_HZ_MESAE: '惠州-制造-汽车电子【三期】',
  MES_ORACLE_NC_SMT: '南昌-制造-制造一部',
  MES_ORACLE_NC_HWPU: '南昌-制造-制造二部',
  MES_ORACLE_NC_XM: '南昌-制造-制造三部',
  MES_ORACLE_NC_RY: '南昌-制造-制造五部',
  MES_ORACLE_NC_SSX: '南昌-制造-制造六部',
}

/**
 * 客户《筛选项统一.xlsx》「顺序」列 —— 账套下拉的**展示顺序真值**（用户 2026-09-29 裁定）。
 *
 * Excel 的「顺序」是该表行的阅读顺序，与后端返回路由的顺序**无关**：
 * 后端按自己的目录（各看板不同）下发账套，前台不再沿用它的顺序，一律按本表排。
 *
 * 用 `sourceSystemCode` 表达顺序、展示名由 {@link SOURCE_SYSTEM_CODE_LABELS} 反查 ——
 * 这样统称只写一份，改文案不会让两条记录的顺序错位。
 */
export const ACCOUNT_SET_SOURCE_SYSTEM_CODES_IN_ORDER: readonly string[] = [
  'MES_ORACLE_HZ_MD3', // 顺序 1 —— 惠州-制造-制造一部【二期2&3楼】
  'MES_ORACLE_HZ_MD1', // 顺序 2 —— 惠州-制造-制造一部【二期4楼】
  'MES_ORACLE_HZ_PU3L_MESZB', // 顺序 3 —— 惠州-制造-制造一部【三期】
  'MES_ORACLE_HZ_SMT', // 顺序 4 —— 惠州-制造-制造三部【二期】
  'MES_ORACLE_3H_SMT', // 顺序 5 —— 惠州-制造-制造三部【三期】
  'MES_ORACLE_HZ_MD5', // 顺序 6 —— 惠州-制造-制造五部
  'MES_ORACLE_HZ_MESAE', // 顺序 7 —— 惠州-制造-汽车电子【三期】
  'MES_ORACLE_NC_SMT', // 顺序 8 —— 南昌-制造-制造一部
  'MES_ORACLE_NC_HWPU', // 顺序 9 —— 南昌-制造-制造二部
  'MES_ORACLE_NC_XM', // 顺序 10 —— 南昌-制造-制造三部
  'MES_ORACLE_NC_RY', // 顺序 11 —— 南昌-制造-制造五部
  'MES_ORACLE_NC_SSX', // 顺序 12 —— 南昌-制造-制造六部
]

/** 展示名（小写）→ 客户表「顺序」下标（0 起）。 */
const ACCOUNT_SET_ORDER_INDEX = ((): Map<string, number> => {
  const index = new Map<string, number>()
  ACCOUNT_SET_SOURCE_SYSTEM_CODES_IN_ORDER.forEach((code, position) => {
    const label = SOURCE_SYSTEM_CODE_LABELS[code]
    if (label) index.set(label.toLowerCase(), position)
  })
  return index
})()

/** 不在客户表内（旧展示名 / 裸代号 / 表外 code）的候选：排在表内 12 条之后，保持原有相对顺序。 */
const ACCOUNT_SET_UNKNOWN_ORDER = Number.MAX_SAFE_INTEGER

/**
 * 展示名在客户表「顺序」列里的下标；**不在表内返回 {@link ACCOUNT_SET_UNKNOWN_ORDER}**。
 * 按整串相等比较（不做子串匹配，原因见文件头）。
 */
export function accountSetLabelOrderIndex(value: unknown): number {
  const index = ACCOUNT_SET_ORDER_INDEX.get(labelKey(value))
  return typeof index === 'number' ? index : ACCOUNT_SET_UNKNOWN_ORDER
}

/**
 * 按客户表「顺序」列排序账套候选值（**不修改入参**）。
 *
 * 只用于**筛选下拉的展示顺序**，不参与任何匹配 / 取值逻辑：
 * 各看板值函数产出的「统称在第 0 位」等语义仍原样保留（见文件头）。
 * 表外候选排在表内之后且**相对顺序不变**（显式带原下标做次序键，不依赖 sort 的稳定性 ——
 * Chrome 70 的 Array#sort 对比较器返回 0 的稳定性不做保证）。
 */
export function sortAccountSetLabelsByUnifiedOrder<T extends string>(values: readonly T[]): T[] {
  return values
    .map((value, position) => ({ value, position, order: accountSetLabelOrderIndex(value) }))
    .sort((a, b) => (a.order === b.order ? a.position - b.position : a.order - b.order))
    .map((entry) => entry.value)
}

/**
 * 后端会返回、但**不在客户表内**的 sourceSystemCode —— 一律不下发到筛选下拉。
 *
 * - `MES_ORACLE_NC_ZB`：组包库。16 个看板里 14 个都返回它，客户表没有。
 * - `MES_ORACLE_ISCP_MIDDLE`：中间库，与 HZ_MD3 同 IP。
 * - `*_STANDBY` 后缀：客户表只有无后缀写法（由 {@link isOutOfCatalogSourceSystemCode} 覆盖）。
 *
 * ⚠️ 用户 2026-09-23 明确裁定「表外不显示」，含 `_STANDBY`。已知代价：钢网 / 吸嘴 /
 * 贴片头的**惠州侧路由全是 `_STANDBY`**，这些看板的惠州账套因此不下发（这是刻意的）。
 */
export const SOURCE_SYSTEM_CODES_EXCLUDED: readonly string[] = [
  'MES_ORACLE_NC_ZB',
  'MES_ORACLE_ISCP_MIDDLE',
]

const EXCLUDED_KEYS = new Set(SOURCE_SYSTEM_CODES_EXCLUDED.map((code) => code.toUpperCase()))

/** 路由上可能承载 sourceSystemCode 的字段名（各看板历史写法不一，统一在此收口）。 */
const ROUTE_SOURCE_SYSTEM_CODE_KEYS: readonly string[] = [
  'sourceSystemCode',
  'source-system-code',
  'source_system_code',
  'oracleSourceSystemCode',
  'oracle-source-system-code',
  'oracle_source_system_code',
]

function rawText(value: unknown): string {
  return typeof value === 'string' || typeof value === 'number' ? String(value).trim() : ''
}

function normalizedCode(value: unknown): string {
  return rawText(value).toUpperCase()
}

/**
 * 该 code 是否在客户表之外（表外一律不显示）。
 *
 * `_STANDBY` 按表外处理：客户表没有带后缀的写法，用户裁定不显示。
 */
export function isOutOfCatalogSourceSystemCode(value: unknown): boolean {
  const code = normalizedCode(value)
  if (!code) return true
  if (EXCLUDED_KEYS.has(code)) return true
  return /_STANDBY$/.test(code)
}

/**
 * 后端 `sourceSystemCode` → 统一账套展示名；**表外返回 `''`**（调用方据此隐藏）。
 */
export function toUnifiedAccountSetLabel(sourceSystemCode: unknown): string {
  const code = normalizedCode(sourceSystemCode)
  if (!code || isOutOfCatalogSourceSystemCode(code)) return ''
  return SOURCE_SYSTEM_CODE_LABELS[code] ?? ''
}

/** 该 sourceSystemCode 是否在客户表内。 */
export function isMappedSourceSystemCode(sourceSystemCode: unknown): boolean {
  return toUnifiedAccountSetLabel(sourceSystemCode) !== ''
}

/** 从路由记录读取原始 sourceSystemCode；没有则返回 `''`。 */
export function routeSourceSystemCode(route: unknown): string {
  if (!route || typeof route !== 'object') return ''
  const record = route as Record<string, unknown>
  for (const key of ROUTE_SOURCE_SYSTEM_CODE_KEYS) {
    const value = rawText(record[key])
    if (value) return value
  }
  return ''
}

/**
 * 路由 → 统一账套展示名；表外 / 无该字段返回 `''`。
 *
 * **这是全仓库账套展示的唯一入口**：各看板的值函数把它放在返回值第 0 位即可
 * （见文件头「为什么值函数与匹配函数必须共用本模块」）。
 */
export function accountSetLabelFromRoute(route: unknown): string {
  return toUnifiedAccountSetLabel(routeSourceSystemCode(route))
}

/**
 * 该路由的账套是否**被客户表排除**：路由带了 `sourceSystemCode`，但该 code 在客户表之外
 * （`MES_ORACLE_NC_ZB` / `MES_ORACLE_ISCP_MIDDLE` / 任何 `*_STANDBY`）。
 *
 * 与「路由**没有** `sourceSystemCode`」（旧后端 / fixture）必须区分开：
 * 前者要**整条隐藏**，后者才回落到旧展示名。
 */
export function isExcludedAccountSetRoute(route: unknown): boolean {
  const raw = routeSourceSystemCode(route)
  if (!raw) return false
  return isOutOfCatalogSourceSystemCode(raw)
}

/**
 * 路由 → 该路由可用的账套候选值（**统称在第 0 位**，其后是调用方给的 legacy 别名）。
 *
 * 三种情形，调用方不要再自己判断：
 * - 表外 code（组包库 / `_STANDBY`）→ **返回 `[]`，整条不下发**。
 *   ⚠️ 这里**不能**回落旧展示名：`MES_ORACLE_NC_ZB` 在旧表里被错写成「南昌-制造-制造三部」，
 *   回落会让一个**表外且指向错误部门**的假统称出现在下拉里（KBN-02 已实测）。
 * - 无 code（旧后端）→ 原样返回 `legacyValues`，与统一前行为一致。
 * - 有 code 且在表内 → `[统称, ...legacyValues]`。
 *
 * 各看板的值函数一律写成 `return accountSetValuesForRoute(route, legacyValues)` ——
 * 该函数同时喂「产出下拉」与「匹配回路由」，一处即双向生效。
 */
export function accountSetValuesForRoute(
  route: unknown,
  legacyValues: readonly string[] = [],
): string[] {
  const raw = routeSourceSystemCode(route)
  if (raw && isOutOfCatalogSourceSystemCode(raw)) return []
  const label = toUnifiedAccountSetLabel(raw)
  return label ? uniqueStrings([label, ...legacyValues]) : uniqueStrings(legacyValues)
}

function uniqueStrings(values: readonly unknown[]): string[] {
  const seen = new Set<string>()
  const result: string[] = []
  for (const value of values) {
    const trimmed = rawText(value)
    if (!trimmed || seen.has(trimmed)) continue
    seen.add(trimmed)
    result.push(trimmed)
  }
  return result
}

/** 一组路由 → 去重后的账套统称（保持首次出现顺序）。 */
export function accountSetLabelsFromRoutes(routes: readonly unknown[]): string[] {
  const seen = new Set<string>()
  const labels: string[] = []
  for (const route of routes) {
    const label = accountSetLabelFromRoute(route)
    if (!label || seen.has(label)) continue
    seen.add(label)
    labels.push(label)
  }
  return labels
}

/**
 * 客户表 12 条统称（去重后的展示名全集），**顺序即客户表「顺序」列**。
 * 表内条数恒等于 {@link SOURCE_SYSTEM_CODE_LABELS} 的条数；万一有人往映射表里加了条目却忘了
 * 加进「顺序」列，它会追加在末尾而不是被漏掉（`sort` 对未知顺序取 MAX）。
 */
export const CANONICAL_ACCOUNT_SET_LABELS: readonly string[] = sortAccountSetLabelsByUnifiedOrder(
  [...new Set(Object.values(SOURCE_SYSTEM_CODE_LABELS))],
)

const CANONICAL_KEYS = new Set(CANONICAL_ACCOUNT_SET_LABELS.map((label) => label.toLowerCase()))

function labelKey(value: unknown): string {
  return rawText(value).toLowerCase()
}

/**
 * 展示名是否属于客户表 12 个制造部 —— 决定它能否出现在**筛选下拉**里。
 * 按整串相等比较，不做子串匹配（原因见文件头）。
 */
export function isCanonicalAccountSetLabel(value: unknown): boolean {
  return CANONICAL_KEYS.has(labelKey(value))
}

/**
 * 客户表统称 → 后端 `sourceSystemCode`（{@link toUnifiedAccountSetLabel} 的反查）；表外返回 `''`。
 *
 * 用途：逐级筛选里后端直接给出 `{departmentLabel, bigsscode}` 的**权威配对**，
 * 而 KBN-01 的账套匹配键是从 `sourceSystemCode` 长出来的（见文件头）。把展示名反查回
 * sourceSystemCode 后写进逐级累积的路由，选中值与路由的匹配就与全量清单口径一致，
 * 不受后端 bigsscode 代号形态（`LCT_*` / `oracle-*` / MES 码）影响。
 */
export function sourceSystemCodeForUnifiedAccountSetLabel(label: unknown): string {
  const key = labelKey(label)
  if (!key) return ''
  for (const code of ACCOUNT_SET_SOURCE_SYSTEM_CODES_IN_ORDER) {
    if (labelKey(SOURCE_SYSTEM_CODE_LABELS[code]) === key) return code
  }
  return ''
}

/** 把候选展示名过滤到客户表 12 个，保持输入顺序并去重。 */
export function filterCanonicalAccountSetLabels<T extends string>(values: readonly T[]): T[] {
  const seen = new Set<string>()
  const result: T[] = []
  for (const value of values) {
    const key = labelKey(value)
    if (!CANONICAL_KEYS.has(key) || seen.has(key)) continue
    seen.add(key)
    result.push(value)
  }
  return result
}

/** 两个字符串数组是否逐项相等（用于判断排序 / 过滤是否真的改变了选项，避免无谓重建对象）。 */
export function sameStringSequence(left: readonly string[], right: readonly string[]): boolean {
  if (left.length !== right.length) return false
  for (let i = 0; i < left.length; i += 1) {
    if (left[i] !== right[i]) return false
  }
  return true
}

/**
 * 选中值是否命中该路由的账套。
 *
 * 与 {@link accountSetLabelFromRoute} 配对使用：调用方在自己的 `matches` 里
 * 先试本函数，未命中再走各自的 legacy 别名表 —— 这样新统称与历史值都能解析。
 */
export function routeMatchesAccountSetLabel(route: unknown, selected: unknown): boolean {
  const label = accountSetLabelFromRoute(route)
  if (!label) return false
  return labelKey(label) === labelKey(selected)
}
