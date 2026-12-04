/**
 * 线体看板-HMI 配置。
 *
 * 该入口固定为示例客户单一 HMI 线体看板，统一复用贴片生产达成看板的数据契约和 2560×1440 渲染结构；
 * 制程段决定布局，线体选择具体数据。
 */
import type { DashboardMeta } from '@/types/dashboard'
import { SMT_PRODUCTION_QUERY_ENDPOINT, SMT_PRODUCTION_REFRESH_INTERVAL } from '@/config/smtProduction'

export const lineBodyDashboard: DashboardMeta = {
  dashboardCode: 'line_body',
  name: '线体看板-HMI',
  description: '示例客户客户线体生产达成看板',
  dataEndpoint: SMT_PRODUCTION_QUERY_ENDPOINT,
  refreshLevel: 'S',
  refreshInterval: SMT_PRODUCTION_REFRESH_INTERVAL,
  enabled: true,
  portalVisible: false,
  permissionKey: 'dashboard:view:line-body',
  scopeDimensions: ['factory', 'workshop', 'line', 'shift'],
  components: [
    {
      componentCode: 'demoCustomer_lineboard',
      componentType: 'info',
      metricCode: 'smt_production_achievement',
      refreshMode: 'SSE',
      refreshInterval: SMT_PRODUCTION_REFRESH_INTERVAL,
      width: 12,
      height: 10,
      enabled: true,
      visible: true,
      sortOrder: 1,
      dataSource: 'smtProduction',
      subscriptionKey: 'dashboard:smt-production:{customer}:{processSection}:{line}',
      title: '贴片生产达成看板',
      description: '固定示例客户客户的单一 HMI 看板，制程段决定布局，线体仅用于选择具体数据。',
      chartConfig: {
        renderer: 'SmtProductionPage',
        customer: '示例客户',
        presentation: {
          esdViewport: 'equal-height-device-rows',
        },
      },
    },
  ],
}
