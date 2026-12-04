/**
 * SMT主板维修看板配置
 *
 * 刷新等级：A级（5分钟）
 * 看板编码：motherboard_repair
 *
 * @module config/dashboards/motherboard_repair
 */

import type { DashboardMeta } from '@/types/dashboard'

export const motherboardRepairDashboard: DashboardMeta = {
  dashboardCode: 'motherboard_repair',
  name: 'SMT主板维修看板',
  description: '主板维修实时监控看板',
  dataEndpoint: '/v1/dashboards/SMT_MAINBOARD_REPAIR/snapshot',
  refreshLevel: 'A',
  refreshInterval: 10_000,
  enabled: true,
  permissionKey: 'dashboard:view:motherboard-repair',
  components: [
    {
      componentCode: 'header_info',
      componentType: 'kpi',
      metricCode: 'header_info',
      refreshMode: 'POLL',
      refreshInterval: 10_000,
      width: 12,
      height: 1,
      enabled: true,
      visible: true,
      sortOrder: 1,
      dataSource: 'headerInfo',
      title: '基本信息',
      chartConfig: {
        presentation: {
          visualVersion: 'operations-v2',
          headerMode: 'legacy-tech-header',
          layout: 'compact-overview-rail',
        },
        fields: ['workshopCode', 'attendance', 'avgRepairCount', 'totalRepairCount', 'projectCode'],
      },
    },
    {
      componentCode: 'daily_repair_trend',
      componentType: 'bar',
      metricCode: 'daily_repair_trend',
      refreshMode: 'POLL',
      refreshInterval: 10_000,
      width: 6,
      height: 4,
      enabled: true,
      visible: true,
      sortOrder: 2,
      dataSource: 'dailyRepairTrend',
      title: '每日维修进出数趋势图',
      description: '进板数、出板数、待修数与修复率日趋势',
      chartConfig: {
        presentation: {
          palette: 'soft-blue-cyan',
          areaStyle: 'fade-to-transparent',
        },
        xField: 'date',
        yField: 'value',
        option: {
          tooltip: {
            trigger: 'axis',
          },
          legend: {
            data: ['进板数', '出板数', '待修数', '修复率'],
          },
          xAxis: {
            type: 'category',
            name: '日期',
          },
          yAxis: {
            type: 'value',
            name: '数量',
          },
          series: [
            { name: '进板数', type: 'bar' },
            { name: '出板数', type: 'bar' },
            { name: '待修数', type: 'bar' },
            { name: '修复率', type: 'line', yAxisIndex: 1 },
          ],
        },
      },
    },
    {
      componentCode: 'kpi_monitor_table',
      componentType: 'table',
      metricCode: 'kpi_monitor',
      refreshMode: 'POLL',
      refreshInterval: 10_000,
      width: 6,
      height: 4,
      enabled: true,
      visible: true,
      sortOrder: 3,
      dataSource: 'kpiMonitorData',
      title: 'KPI数据监控',
      description: '工号、维修员、进板数、出板数、工站MIP、返修数、返修率等',
      chartConfig: {
        presentation: {
          abnormalPriority: 'repair-rate',
          surfaceTone: 'deep-blue',
        },
        columns: [
          { field: 'employeeId', title: '工号', width: 80 },
          { field: 'repairer', title: '维修员', width: 120 },
          { field: 'inputCount', title: '进板数', width: 80 },
          { field: 'outputCount', title: '出板数', width: 80 },
          { field: 'stationMip', title: '工站MIP', width: 90 },
          { field: 'repairCount', title: '返修数', width: 80 },
          { field: 'repairRate', title: '返修率', width: 80 },
        ],
      },
    },
    {
      componentCode: 'hourly_repair_rate',
      componentType: 'bar',
      metricCode: 'hourly_repair_rate',
      refreshMode: 'POLL',
      refreshInterval: 10_000,
      width: 6,
      height: 4,
      enabled: true,
      visible: true,
      sortOrder: 4,
      dataSource: 'hourlyRepairRate',
      title: '24H主板及时维修率',
      description: '进板数、维修数与修复率趋势',
      chartConfig: {
        presentation: {
          palette: 'soft-cyan',
          targetLine: 'warning-only',
        },
          xField: 'date',
          yField: 'repairRate',
        option: {
          tooltip: {
            trigger: 'axis',
            formatter: '{b}<br/>{a}: {c}%',
          },
          xAxis: {
            type: 'category',
            name: '时间',
          },
          yAxis: {
            type: 'value',
            name: '及时维修率 (%)',
            max: 100,
          },
          series: [
            { name: '进板数', type: 'bar' },
            { name: '维修数', type: 'bar' },
            { name: '修复率', type: 'line', yAxisIndex: 1 },
          ],
        },
      },
    },
    {
      componentCode: 'time_project_distribution',
      componentType: 'table',
      metricCode: 'time_project_distribution',
      refreshMode: 'POLL',
      refreshInterval: 10_000,
      width: 6,
      height: 4,
      enabled: true,
      visible: true,
      sortOrder: 5,
      dataSource: 'timeProjectDistribution',
      title: 'BY项目WIP分布',
      description: '按项目与WIP时效区间展示维修在制数量',
      chartConfig: {
        presentation: {
          layout: 'dense-time-distribution-table',
          surfaceTone: 'deep-blue',
        },
        columns: [
          { field: 'projectName', title: '项目', width: 100 },
          { field: 'totalCount', title: '总数量', width: 90 },
          { field: 'time0_12h', title: '0-12H', width: 80 },
          { field: 'time12_24h', title: '12-24H', width: 80 },
          { field: 'time1_3d', title: '1-3天', width: 80 },
          { field: 'time3_7d', title: '3-7天', width: 80 },
          { field: 'time7dPlus', title: '7天以上', width: 90 },
        ],
      },
    },
  ],
}
