import type { LocationQuery } from 'vue-router'
import { copyRecord } from '@/utils/plainRecord'

/** Portal 展示目录。入口 code 与 Dashboard 配置保持一一对应。 */
export const portalEntries = [
  { code: 'smt_production_achievement', path: '/smt-production', name: '线体看板-通用', description: '线体生产进度、投入产出与达成率监控', icon: 'line' },
  { code: 'zero_defect', path: '/zero-defect', name: '零缺陷看板', description: '节拍达成、生产质量与异常追踪', icon: 'control' },
  { code: 'central_control', path: '/central-control', name: '中控看板', description: '多线体生产目标、累计达成与质量概览', icon: 'control' },
  { code: 'hmi_line_dashboard', path: '/line-body', name: '线体看板-HMI', description: '示例客户线体生产进度、投入产出与现场状态', icon: 'line' },
  { code: 'packaging_production', path: '/packaging-production', name: '中控看板-HMI', description: '示例客户制造部与车间生产目标和累计达成', icon: 'control' },
  { code: 'production_process_wip', path: '/production-process-wip', name: '生产工序WIP看板', description: '各制程在制数量、流转与生产进度', icon: 'line' },
  { code: 'work_order_query', path: '/work-order-query', name: '在制工单查询看板', description: '工单执行、投入产出与在制明细', icon: 'control' },
  { code: 'assembly_work_order', path: '/assembly-work-order', name: '在制工单查询看板-HMI', description: '示例客户工单生产进度、在制与流转明细', icon: 'control' },
  { code: 'smt_material_deduction', path: '/smt-material-deduction', name: 'SMT扣料看板', description: '线体轨道物料扣料、使用与异常状态', icon: 'quality' },
  { code: 'board_test_status', path: '/board-test-status', name: '板测制程段测试状态监控看板', description: '测试工序状态、良率与岗位资源明细', icon: 'quality' },
  { code: 'motherboard_repair', path: '/motherboard-repair', name: 'SMT主板维修看板', description: '主板待修、修复与维修及时率', icon: 'quality' },
  { code: 'smt_repair_workorder', path: '/smt-repair-workorder', name: 'SMT维修工单看板', description: '维修工单、机型与客户维修进度', icon: 'quality' },
  { code: 'stencil_status', path: '/stencil-status', name: '钢网状态看板', description: '钢网使用、清洗与状态汇总', icon: 'equipment' },
  { code: 'paste_head_usage', path: '/paste-head-usage', name: '贴片头-吸嘴看板', description: '贴片头或吸嘴使用寿命与保养状态', icon: 'equipment' },
  // { code: 'smt_paste_head_usage', path: '/smt-paste-head-usage', name: 'SMT贴片头使用看板', description: '贴片头使用寿命、保养状态与更换预警', icon: 'equipment' },
  { code: 'equipment_maintenance', path: '/equipment-maintenance', name: '设备保养看板', description: '设备点检、保养计划与执行状态', icon: 'equipment' },
  { code: 'feeder_maintenance', path: '/feeder-maintenance', name: 'Feeder保养预警看板', description: 'Feeder保养期限、使用与超期预警', icon: 'equipment' },
  { code: 'personnel_qualification', path: '/personnel-qualification', name: '人员资质看板', description: '线体人员岗位资质与上岗状态', icon: 'personnel' },
  { code: 'key_personnel_attendance', path: '/key-personnel-attendance', name: '线体人员出勤看板', description: '关键岗位出勤与车间人员配置', icon: 'personnel' },
] as const

// 贴片头页保留独立路由与筛选配置，但不在目录中重复展示已合并的入口。
// 它仍需要参与路由恢复和顶栏操作菜单，因此单独保留为隐藏入口。
export const hiddenPortalEntries = [
  { code: 'smt_paste_head_usage', path: '/smt-paste-head-usage', name: 'SMT贴片头使用看板', description: '贴片头使用寿命、保养状态与更换预警', icon: 'equipment' },
] as const

const smtPaths = ['/smt-production', '/smt-patch', '/board-test', '/pre-assembly', '/assembly', '/assembly-repair', '/final-test', '/packaging']

export function isPortalEntry(code: string): boolean {
  return [...portalEntries, ...hiddenPortalEntries].some((entry) => entry.code === code)
}

export function portalEntryForPath(path: string) {
  if (smtPaths.includes(path)) return portalEntries[0]
  // 贴片头直达页不在目录重复展示，但仍需要自己的筛选弹窗和顶栏操作。
  if (path === '/smt-paste-head-usage') return hiddenPortalEntries[0]
  if (path === '/smt-production-wip') return portalEntries[0]
  if (path === '/timely-exit-rate' || path === '/timely-repair-rate') return portalEntries.find((entry) => entry.code === 'assembly_work_order')
  return portalEntries.find((entry) => entry.path === path)
}

const requiredQueryByCode: Record<string, readonly string[]> = {
  // 线体看板可以在进入页面后根据制程段 + 线体从 KBN-01 目录解析 routeId。
  // 中控图表点击发生在同步用户手势中，路由目录尚未预热时不能等待异步请求再打开新页；
  // 因此 routeId 是优化项，不应成为直达路由的硬性门槛。
  smt_production_achievement: ['processSection', 'line'],
  hmi_line_dashboard: ['processSection', 'line'],
  zero_defect: ['routeId', 'base', 'department', 'workshop', 'process', 'line'],
  personnel_qualification: ['routeId', 'base', 'department', 'workshop', 'process', 'line'],
  central_control: ['routeId', 'base', 'accountSet', 'workshop'],
  packaging_production: ['routeId', 'base', 'accountSet', /* 'department', */ 'workshop'],
  production_process_wip: ['routeId', 'base', 'department', 'workshop', 'processSection'],
  work_order_query: ['routeId', 'base', 'department'],
  assembly_work_order: ['routeId', 'base', 'department', 'workshop', 'processSection'],
  smt_material_deduction: ['routeId', 'base', 'department', 'lineCode'],
  board_test_status: ['routeId', 'base', 'department', 'majorLine', 'workshop', 'line'],
  motherboard_repair: ['routeId', 'base', 'department', 'workshop', 'customerType'],
  smt_repair_workorder: ['routeId', 'base', 'department', 'workshop'],
  equipment_maintenance: ['routeId', 'base', 'department'],
  feeder_maintenance: ['routeId', 'base', 'department', 'workshop'],
  key_personnel_attendance: ['routeId', 'base', 'accountSet'],
}

export function portalDashboardNeedsRouteId(code: string): boolean {
  return code !== 'stencil_status' && code !== 'paste_head_usage' && code !== 'smt_paste_head_usage'
}

export function buildPortalEditLocation(path: string, query: LocationQuery) {
  const entry = portalEntryForPath(path)
  if (!entry) return { path: '/dashboards' }
  return {
    // Keep the current dashboard URL. The route itself owns the query modal;
    // `/portal` is retained only as a legacy redirect to `/dashboards`.
    path,
    query: {
      ...copyRecord(query),
      ...(entry.code === 'paste_head_usage' && !query.dashboardType
        ? { dashboardType: path === '/smt-paste-head-usage' ? '贴片头看板' : '吸嘴看板' }
        : {}),
      editDashboard: entry.code,
    },
  }
}

export function hasPortalDashboardQuery(path: string, query: Record<string, unknown>): boolean {
  const entry = portalEntryForPath(path)
  if (!entry || entry.code === 'paste_head_usage' || entry.code === 'smt_paste_head_usage') return true
  return (requiredQueryByCode[entry.code] ?? ['routeId']).every((key) => typeof query[key] === 'string' && String(query[key]).trim() !== '')
}
