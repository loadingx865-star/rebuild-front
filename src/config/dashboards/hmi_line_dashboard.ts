import type { DashboardMeta } from '@/types/dashboard'
import { SMT_PRODUCTION_QUERY_ENDPOINT, SMT_PRODUCTION_REFRESH_INTERVAL } from '@/config/smtProduction'

export const hmiLineDashboard: DashboardMeta = {
  dashboardCode: 'hmi_line_dashboard',
  // 2026-09-27 用户裁定：显示名统一为「线体看板-HMI」（与左侧目录名 `18.HMI-线体看板` 的展示名一致，
  // 即「看板名-HMI」口径；筛选面板标题与 Portal 顶部标题同源为此值）。
  name: '线体看板-HMI',
  description: 'HMI 线体看板，固定示例客户客户，筛选与数据均走 KBN-01D 后端路由与快照',
  dataEndpoint: SMT_PRODUCTION_QUERY_ENDPOINT,
  refreshLevel: 'S',
  refreshInterval: SMT_PRODUCTION_REFRESH_INTERVAL,
  enabled: true,
  permissionKey: 'dashboard:view:hmi-line-dashboard',
  components: [
    {
      componentCode: 'hmi_lineboard',
      componentType: 'info',
      metricCode: 'smt_production_achievement',
      refreshMode: 'POLL',
      refreshInterval: SMT_PRODUCTION_REFRESH_INTERVAL,
      width: 12,
      height: 10,
      enabled: true,
      visible: true,
      sortOrder: 1,
      dataSource: 'smtProduction',
      subscriptionKey: 'dashboard:hmi-line:{processSection}:{line}',
      title: '线体看板-HMI',
    },
  ],
}
