/**
 * 生产达成看板（包装）配置
 *
 * 刷新等级：A级（3分钟，后端 refresh_seconds=180）
 * 看板编码：packaging_production
 *
 * @module config/dashboards/packaging_production
 */

import type { DashboardMeta } from '@/types/dashboard'

export const packagingProductionDashboard: DashboardMeta = {
  dashboardCode: 'packaging_production',
  name: '中控看板-HMI',
  description: '2号楼四楼（贴片）生产达成看板（客户固定版式）',
  dataEndpoint: '/v1/dashboards/packaging_production/query',
  refreshLevel: 'A',
  refreshInterval: 10_000,
  enabled: true,
  permissionKey: 'dashboard:view:packaging-production',
  components: [
    {
      componentCode: 'workshop_summary',
      componentType: 'bar',
      metricCode: 'workshop_summary',
      refreshMode: 'SSE',
      refreshInterval: 10_000,
      width: 6,
      height: 4,
      enabled: true,
      visible: true,
      sortOrder: 1,
      dataSource: 'workshopSummary',
      subscriptionKey: 'dashboard:packaging_production:component:workshop_summary',
      title: '当前车间汇总情况',
      description: '当前开班累计目标与累计实际对比',
      chartConfig: {
        presentation: {
          visual: 'operations-v2',
          chart: 'target-actual-bullet',
          surface: 'analysis',
          palette: 'deep-blue-soft-cyan-gradient',
        },
        yAxis: { min: 0, max: 80000 },
        legend: ['累计目标', '累计实际'],
        colors: {
          target: '#73c7e3',
          actual: '#70d2ad',
        },
      },
    },
    {
      componentCode: 'line_achievement',
      componentType: 'bar',
      metricCode: 'line_achievement',
      refreshMode: 'SSE',
      refreshInterval: 10_000,
      width: 6,
      height: 4,
      enabled: true,
      visible: true,
      sortOrder: 2,
      dataSource: 'lineAchievement',
      subscriptionKey: 'dashboard:packaging_production:component:line_achievement',
      title: '各线体累计实时达成情况',
      description: '上半区线体累计目标与实际达成对比',
      chartConfig: {
        presentation: {
          visual: 'operations-v2',
          chart: 'target-actual-bullet',
          surface: 'analysis',
          palette: 'deep-blue-soft-cyan-status-tail',
        },
        yAxis: { min: 0, max: 12000 },
        legend: ['累计目标', '实际达成'],
        colorRules: {
          green: { min: 100, description: '实际≥100%' },
          yellow: { min: 90, max: 100, description: '90%-100%' },
          red: { max: 90, description: '实际≤90%' },
        },
        showTargetMarker: true,
        showTitle: false,
      },
    },
    {
      componentCode: 'project_params',
      componentType: 'table',
      metricCode: 'project_params',
      refreshMode: 'SSE',
      refreshInterval: 10_000,
      width: 6,
      height: 4,
      enabled: true,
      visible: true,
      sortOrder: 3,
      dataSource: 'projectParams',
      subscriptionKey: 'dashboard:packaging_production:component:project_params',
      title: '项目参数信息',
      description: '客户固定项目、线体数与UPH信息表',
      chartConfig: {
        presentation: {
          visual: 'operations-v2',
          surface: 'table',
          density: 'comfortable',
        },
        columns: [
          { key: 'project', label: '项目', width: '33%' },
          { key: 'lineCount', label: '线体数', width: '33%' },
          { key: 'uph', label: 'UPH', width: '34%' },
        ],
      },
    },
    {
      componentCode: 'line_status',
      componentType: 'bar',
      metricCode: 'line_status',
      refreshMode: 'SSE',
      refreshInterval: 10_000,
      width: 6,
      height: 4,
      enabled: true,
      visible: true,
      sortOrder: 4,
      dataSource: 'lineStatus',
      subscriptionKey: 'dashboard:packaging_production:component:line_status',
      title: '各线体累计实时达成情况（下半区）',
      description: '下半区线体累计目标与实际达成对比',
      chartConfig: {
        presentation: {
          visual: 'operations-v2',
          chart: 'target-actual-bullet',
          surface: 'analysis',
          palette: 'deep-blue-soft-cyan-status-tail',
        },
        yAxis: { min: 0, max: 25000 },
        legend: ['目标', '实际'],
        colorRules: {
          green: { min: 100, description: '实际≥100%' },
          red: { max: 90, description: '实际≤90%' },
        },
        showTargetMarker: true,
        showTitle: false,
      },
    },
  ],
}
