/**
 * 线体看板-WIP门户配置。
 *
 * 复用标准线体看板的筛选条件、区域 9/10 母版和数据契约，
 * 仅通过 a6Variant=WIP 切换区域 6 的展示表格。
 */
import type { DashboardMeta } from '@/types/dashboard'
import { smtProductionAchievementDashboard } from './smt_production_achievement'

export const lineBodyWipDashboard: DashboardMeta = {
  ...smtProductionAchievementDashboard,
  dashboardCode: 'line_body_wip',
  name: '线体看板-WIP',
  description: '线体生产达成看板 WIP 版本；仅切换区域 6 为 WIP 表格。',
  // WIP 已并入标准线体看板的区域 6 展示选项；保留直连路由兼容旧链接，但不再在 Portal 重复展示。
  portalVisible: false,
  components: smtProductionAchievementDashboard.components.map((component) => ({
    ...component,
    componentCode: `wip_${component.componentCode}`,
    chartConfig: component.chartConfig
      ? { ...component.chartConfig, lineBoardVariant: 'WIP' }
      : { lineBoardVariant: 'WIP' },
  })),
}
