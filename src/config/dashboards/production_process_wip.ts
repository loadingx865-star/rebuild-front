/**
 * 生产工序WIP看板（HMI）配置
 *
 * 刷新等级：A级（5分钟）
 * 看板编码：production_process_wip
 *
 * @module config/dashboards/production_process_wip
 */

import type { DashboardMeta } from '@/types/dashboard'
import { lineChartPalette } from '@/config/chartColors'

export const productionProcessWIPDashboard: DashboardMeta = {
  dashboardCode: 'production_process_wip',
  name: '生产工序WIP看板（HMI）',
  description: '生产工序WIP实时监控看板',
  dataEndpoint: '/v1/dashboards/production_process_wip/query',
  refreshLevel: 'A',
  refreshInterval: 10_000,
  enabled: true,
  permissionKey: 'dashboard:view:production-process-wip',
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
      subscriptionKey: 'dashboard:production_process_wip:component:top_info',
      title: '顶部信息栏',
      description: '看板标题、更新时间',
      chartConfig: {
        presentation: {
          visual: 'operations-v2',
          header: 'legacy-tech-header',
        },
        fields: [
          { key: 'title', label: '看板标题', value: '生产工序WIP看板（HMI）' },
          { key: 'updateTime', label: '更新时间' },
        ],
      },
    },
    {
      componentCode: 'line_wip',
      componentType: 'bar',
      metricCode: 'line_wip',
      refreshMode: 'SSE',
      refreshInterval: 10_000,
      width: 4,
      height: 4,
      enabled: true,
      visible: true,
      sortOrder: 2,
      dataSource: 'lineWIP',
      subscriptionKey: 'dashboard:production_process_wip:component:line_wip',
      title: '线体工位WIP',
      description: '线体工位 WIP 柱状图',
      chartConfig: {
        presentation: {
          visual: 'operations-v2',
          chart: 'vertical-bar',
          surface: 'analysis',
          palette: 'deep-blue-soft-cyan-gradient',
        },
        legend: ['WIP'],
        colors: {
          wip: lineChartPalette.primary,
        },
        fields: { category: 'station', value: 'wip' },
        grid: {
          left: 50,
          right: 20,
          bottom: 30,
          top: 50,
          containLabel: true,
        },
      },
    },
    {
      componentCode: 'station_wip_analysis',
      componentType: 'bar',
      metricCode: 'station_wip_analysis',
      refreshMode: 'SSE',
      refreshInterval: 10_000,
      width: 8,
      height: 4,
      enabled: true,
      visible: true,
      sortOrder: 3,
      dataSource: 'stationWIP',
      subscriptionKey: 'dashboard:production_process_wip:component:station_wip_analysis',
      title: '线体WIP数与订单数量分析',
      description: '各线体 WIP 数与工单数量对比',
      chartConfig: {
        presentation: {
          visual: 'operations-v2',
          chart: 'grouped-vertical-bar',
          surface: 'analysis',
          palette: 'deep-blue-soft-cyan-gradient',
        },
        legend: ['WIP', '订单数量'],
        colors: {
          wip: lineChartPalette.primary,
          orderCount: lineChartPalette.accent,
        },
        fields: { category: 'line', wip: 'wip', orderCount: 'orderCount' },
        grid: {
          left: 50,
          right: 20,
          bottom: 30,
          top: 45,
          containLabel: true,
        },
      },
    },
    {
      componentCode: 'project_info',
      componentType: 'table',
      metricCode: 'project_info',
      refreshMode: 'SSE',
      refreshInterval: 10_000,
      width: 12,
      height: 8,
      enabled: true,
      visible: true,
      sortOrder: 4,
      dataSource: 'projectInfo',
      subscriptionKey: 'dashboard:production_process_wip:component:project_info',
      title: '明细详情',
      description: '项目、料号、工单及工序 WIP 明细',
      chartConfig: {
        presentation: {
          visual: 'operations-v2',
          surface: 'table',
          density: 'compact',
        },
        columns: [
          { key: 'project', label: '项目', width: '8%' },
          { key: 'partNumber', label: '料号', width: '12%' },
          { key: 'workOrder', label: '工单', width: '13%' },
          { key: 'plannedQuantity', label: '工单计划数', width: '8%' },
          { key: 'line', label: '线体', width: '6%' },
          { key: 'svi', label: 'SVI', width: '6%' },
          { key: 'mbt', label: 'MBT', width: '5%' },
          { key: 'cal', label: 'CAL', width: '5%' },
          { key: 'fct', label: 'FCT', width: '5%' },
          { key: 'wifi', label: 'WIFI', width: '5%' },
          { key: 'pcbaCurrent', label: 'PCBA_CURRENT', width: '8%' },
          { key: 'blmmi', label: 'BLMMI', width: '6%' },
          { key: 'dj', label: 'DJ', width: '5%' },
          { key: 'box', label: 'BOX', width: '5%' },
          { key: 'wip', label: 'WIP', width: '6%' },
        ],
      },
    },
  ],
}
