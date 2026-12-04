/**
 * 钢网状态看板配置
 *
 * 刷新等级：A级（5分钟）
 * 看板编码：stencil_status
 *
 * @module config/dashboards/stencil_status
 */

import type { DashboardMeta } from '@/types/dashboard'

export const stencilStatusDashboard: DashboardMeta = {
  dashboardCode: 'stencil_status',
  name: '钢网状态看板',
  description: '钢网状态监控看板',
  dataEndpoint: '/v1/dashboards/stencil_status/query',
  refreshLevel: 'A',
  refreshInterval: 10_000,
  enabled: true,
  permissionKey: 'dashboard:view:stencil-status',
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
      subscriptionKey: 'dashboard:stencil_status:component:top_info',
      title: '顶部信息栏',
      description: '看板标题、更新时间',
      chartConfig: {
        presentation: {
          visualVersion: 'operations-v2',
          headerMode: 'legacy-tech',
          surfaceTone: 'deep-blue',
        },
        fields: [
          { key: 'title', label: '看板标题', value: '钢网状态看板' },
          { key: 'updateTime', label: '更新时间' },
        ],
      },
    },
    {
      componentCode: 'stencil_status_table',
      componentType: 'table',
      metricCode: 'stencil_status',
      refreshMode: 'SSE',
      refreshInterval: 10_000,
      width: 12,
      height: 11,
      enabled: true,
      visible: true,
      sortOrder: 2,
      dataSource: 'stencilData',
      subscriptionKey: 'dashboard:stencil_status:component:stencil_status_table',
      title: '钢网状态',
      description: '钢网状态明细，支持状态、张力、张力差和使用次数排序',
      chartConfig: {
        presentation: {
          visualVersion: 'operations-v2',
          ordering: 'status-then-usage',
          density: 'filled-register',
          mockRowTarget: 20,
        },
        columns: [
          { key: 'model', label: '机型', width: '6%' },
          { key: 'stencilNo', label: '钢网编号', width: '6%' },
          { key: 'area', label: '区域', width: '5%' },
          { key: 'status', label: '状态', width: '5%', highlight: 'status' },
          { key: 'date', label: '日期', width: '5%' },
          { key: 'time', label: '时间', width: '5%' },
          { key: 'operationStatus', label: '操作状态', width: '6%' },
          { key: 'workOrderCode', label: '工单代码', width: '8%' },
          { key: 'usedCount', label: '已使用次数', width: '6%', highlight: 'usage' },
          { key: 'maxUsage', label: '最大使用次数', width: '6%' },
          { key: 'version', label: '钢网版本', width: '5%' },
          { key: 'table', label: 'Table', width: '4%' },
          { key: 'tensionA', label: '张力A', width: '4%' },
          { key: 'tensionB', label: '张力B', width: '4%' },
          { key: 'tensionC', label: '张力C', width: '4%' },
          { key: 'tensionD', label: '张力D', width: '4%' },
          { key: 'tensionE', label: '张力E', width: '4%' },
          { key: 'tensionF', label: '张力F', width: '4%' },
          { key: 'cornerTensionDiff', label: '四角张力差', width: '6%' },
          { key: 'tensionDiffE', label: '张力差E', width: '5%' },
          { key: 'tensionDiffF', label: '张力差F', width: '5%' },
          { key: 'maintainer', label: '维护人', width: '5%' },
        ],
        sortable: true,
        sortBy: 'status',
        sortOrder: 'asc',
      },
    },
  ],
}
