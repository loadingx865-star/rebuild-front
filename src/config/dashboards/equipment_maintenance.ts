/**
 * 设备保养看板配置
 *
 * 刷新等级：A级（5分钟）
 * 看板编码：equipment_maintenance
 *
 * @module config/dashboards/equipment_maintenance
 */

import type { DashboardMeta } from '@/types/dashboard'

export const equipmentMaintenanceDashboard: DashboardMeta = {
  dashboardCode: 'equipment_maintenance',
  name: '设备保养看板',
  description: '设备保养状态监控看板',
  dataEndpoint: '/v1/dashboards/equipment_maintenance/query',
  refreshLevel: 'A',
  refreshInterval: 10_000,
  enabled: true,
  permissionKey: 'dashboard:view:equipment-maintenance',
  components: [
    {
      componentCode: 'top_info',
      componentType: 'info',
      metricCode: 'top_info',
      refreshMode: 'SSE',
      refreshInterval: 10_000,
      width: 12,
      height: 1,
      enabled: true,
      visible: true,
      sortOrder: 1,
      dataSource: 'topInfo',
      subscriptionKey: 'dashboard:equipment_maintenance:component:top_info',
      title: '顶部信息栏',
      description: '看板标题、更新时间',
      chartConfig: {
        presentation: {
          visualVersion: 'operations-v2',
          headerMode: 'legacy-tech',
          surfaceTone: 'deep-blue',
        },
        fields: [
          { key: 'title', label: '看板标题', value: '设备保养看板' },
          { key: 'updateTime', label: '更新时间' },
        ],
      },
    },
    {
      componentCode: 'filter_info',
      componentType: 'info',
      metricCode: 'filter_info',
      refreshMode: 'SSE',
      refreshInterval: 10_000,
      width: 12,
      height: 1,
      enabled: true,
      visible: true,
      sortOrder: 2,
      dataSource: 'filterInfo',
      subscriptionKey: 'dashboard:equipment_maintenance:component:filter_info',
      title: '筛选信息栏',
      description: '日点检、周点检、月季年点检切换与状态指示器；周点检使用少一条线体的独立清单',
      chartConfig: {
        presentation: {
          visualVersion: 'operations-v2',
          layout: 'filter-and-status-rail',
          emphasis: 'exception-only',
          inspectionModes: ['日点检', '周点检', '月季年点检'],
          weeklyLineScope: 'exclude-final-line',
          weeklySummarySource: 'active-line-and-device-count',
        },
        fields: [
          { key: 'dateType', label: '点检类型' },
          { key: 'statusCounts', label: '状态统计' },
        ],
      },
    },
    {
      componentCode: 'equipment_status_tree',
      componentType: 'tree',
      metricCode: 'equipment_status_tree',
      refreshMode: 'SSE',
      refreshInterval: 10_000,
      width: 12,
      height: 10,
      enabled: true,
      visible: true,
      sortOrder: 3,
      dataSource: 'equipmentStatus',
      subscriptionKey: 'dashboard:equipment_maintenance:component:equipment_status_tree',
      title: '设备点检清单与月季年计划',
      description: '日点检展示全部线体，周点检展示少一条线体的清单；月季年点检展示上年、季度、月保养计划与达成率',
      chartConfig: {
        presentation: {
          visualVersion: 'operations-v2',
          layout: 'inspection-matrix-and-periodic-plan',
          ordering: 'line-device',
          periodicPlanGroups: ['上年保养', '季度保养', '月保养'],
        },
        displayMode: 'matrix',
        statusColors: {
          pending: '#ffcc00',
          inspecting: '#ff9800',
          error: '#ff4757',
          reviewing: '#409eff',
          approved: '#4caf50',
        },
      },
    },
    {
      componentCode: 'control_info',
      componentType: 'info',
      metricCode: 'control_info',
      refreshMode: 'POLL',
      refreshInterval: 10_000,
      width: 12,
      height: 1,
      enabled: true,
      visible: true,
      sortOrder: 4,
      dataSource: 'controlInfo',
      subscriptionKey: 'dashboard:equipment_maintenance:component:control_info',
      title: '底部控制栏',
      description: '分页控制和线体选择',
      chartConfig: {
        presentation: {
          visualVersion: 'operations-v2',
          density: 'compact-controls',
        },
        fields: [
          { key: 'currentPage', label: '当前页' },
          { key: 'totalPages', label: '总页数' },
          { key: 'selectedLine', label: '选中线体' },
        ],
      },
    },
  ],
}
