import { hiddenPortalEntries, portalEntries } from './portalEntries'

// The backend catalog uses uppercase identifiers, while compiled routes use local codes.
export const backendCodes: Record<string, string> = {
  smt_production_achievement: 'LINE_DASHBOARD_GENERAL',
  zero_defect: 'ZERO_DEFECT',
  central_control: 'CONTROL_CENTER_GENERAL',
  hmi_line_dashboard: 'HMI_LINE_DASHBOARD',
  // ADR 0014：HMI 中控在发布/授权/数据范围上是独立 code，路由与刷新仍归 CONTROL_CENTER_GENERAL。
  packaging_production: 'CONTROL_CENTER_HMI',
  production_process_wip: 'PRODUCTION_PROCESS_WIP',
  work_order_query: 'WORK_ORDER_WIP_GENERAL',
  assembly_work_order: 'HMI_WORK_ORDER_WIP',
  smt_material_deduction: 'SMT_MATERIAL_DEDUCTION',
  board_test_status: 'BOARD_TEST_STATUS_MONITOR',
  motherboard_repair: 'SMT_MAINBOARD_REPAIR',
  smt_repair_workorder: 'SMT_REPAIR_WORK_ORDER',
  stencil_status: 'STENCIL_STATUS',
  paste_head_usage: 'SMT_SUCTION_NOZZLE_USAGE',
  equipment_maintenance: 'EQUIPMENT_MAINTENANCE',
  feeder_maintenance: 'FEEDER_MAINTENANCE_WARNING',
  personnel_qualification: 'ZERO_DEFECT_STAFF_QUALIFICATION',
  key_personnel_attendance: 'KEY_POSITION_ATTENDANCE',
}

/**
 * 管理后台仪表盘官方名称覆盖表（键为后端 dashboard_code）。
 *
 * 镜像后端元库 `dashboard_definition.display_name`（权威名称，见后端 migration
 * `V009__smt_paste_head_usage_dashboard.sql` / `V010__smt_suction_nozzle_usage_dashboard.sql`）。
 *
 * 为什么需要覆盖而不是只靠门户条目反查：
 * 1. KBN-10 的贴片头与吸嘴在后端是**两个独立看板**，门户目录把二者合并成了单个入口
 *    （`paste_head_usage`，名称 `贴片头-吸嘴看板`），所以反查到的合并名不是后端官方名；
 * 2. 贴片头的独立条目 `smt_paste_head_usage` 只是隐藏路由入口（见 `hiddenPortalEntries`），
 *    它不在 `backendCodes` 里，单靠反查会落到 `${code}（前端未映射）`。
 *
 * 该表**只影响管理后台的名称回退展示**（目录管理 / 权限矩阵），不改门户目录、不改路由、不改样式。
 */
const adminDashboardOfficialNames: Record<string, string> = {
  SMT_PASTE_HEAD_USAGE: 'SMT贴片头使用看板',
  SMT_SUCTION_NOZZLE_USAGE: 'SMT吸嘴使用看板',
}

export function adminDashboardName(code: string): string {
  const official = adminDashboardOfficialNames[code]
  if (official) return official
  // 门户可见条目 + 隐藏路由入口一起参与反查，避免隐藏条目对应的后端 code 被视为未映射。
  return [...portalEntries, ...hiddenPortalEntries].find((entry) => backendCodes[entry.code] === code)?.name
    ?? `${code}（前端未映射）`
}

/**
 * 「贴片头-吸嘴看板」的合并规则**唯一真源**（与 ADR 0013 同规则）。
 *
 * 门户里它是**一个入口**（内含必填的「看板类型」：贴片头 / 吸嘴），后端却是两个独立看板 code。
 * 任何一处需要判断/渲染这个合并入口（目录管理、权限管理）都必须复用这里的定义，
 * 避免各页各自维护一份常量后规则漂移。
 *
 * - 锚点 = 吸嘴（`SMT_SUCTION_NOZZLE_USAGE`）：门户入口的数据来源，合并行渲染在它所在的目录/位置；
 * - 分叉容错：两个 code 都在列表里才视为「合并」，只剩一个时按普通看板展示，绝不隐藏。
 */
export const MERGED_PORTAL_BOARD_CODES = ['SMT_PASTE_HEAD_USAGE', 'SMT_SUCTION_NOZZLE_USAGE'] as const
export const MERGED_PORTAL_BOARD_ANCHOR = 'SMT_SUCTION_NOZZLE_USAGE'
export const MERGED_PORTAL_BOARD_NAME = '贴片头-吸嘴看板'
/** 两个 code 同时在列表里才返回这一对；否则 null（绝不隐藏唯一存在的那个）。 */
export function mergedPortalBoardPair<T extends { dashboardCode: string }>(
  items: readonly T[],
): { anchor: T; sibling: T } | null {
  const anchor = items.find((item) => item.dashboardCode === MERGED_PORTAL_BOARD_ANCHOR)
  const siblingCode = MERGED_PORTAL_BOARD_CODES.find((code) => code !== MERGED_PORTAL_BOARD_ANCHOR)
  const sibling = items.find((item) => item.dashboardCode === siblingCode)
  return anchor && sibling ? { anchor, sibling } : null
}
