/**
 * SMT扣料看板配置
 *
 * 刷新等级：S级（2分钟）
 * 看板编码：smt_material_deduction
 *
 * @module config/dashboards/smt_material_deduction
 */

import type { DashboardMeta } from '@/types/dashboard'

export const smtMaterialDeductionDashboard: DashboardMeta = {
  dashboardCode: 'smt_material_deduction',
  name: 'SMT扣料看板',
  description: 'SMT扣料信息监控看板',
  dataEndpoint: '/v1/dashboards/smt_material_deduction/query',
  refreshLevel: 'S',
  refreshInterval: 10_000,
  enabled: true,
  permissionKey: 'dashboard:view:smt-material-deduction',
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
      subscriptionKey: 'dashboard:smt_material_deduction:component:top_info',
      title: '顶部信息栏',
      description: '看板标题、更新时间',
      chartConfig: {
        presentation: {
          visualVersion: 'operations-v2',
          headerMode: 'legacy-tech-header',
          surfaceTone: 'deep-blue',
        },
        fields: [
          { key: 'title', label: '看板标题', value: 'SMT扣料看板' },
          { key: 'updateTime', label: '更新时间' },
        ],
      },
    },
    {
      componentCode: 'manufacturing_info',
      componentType: 'info',
      metricCode: 'manufacturing_info',
      refreshMode: 'SSE',
      refreshInterval: 10_000,
      width: 12,
      height: 1,
      enabled: true,
      visible: true,
      sortOrder: 2,
      dataSource: 'manufacturingInfo',
      subscriptionKey: 'dashboard:smt_material_deduction:component:manufacturing_info',
      title: '制造信息',
      description: '账套、产线代号、工单号、轨道信息',
      chartConfig: {
        presentation: {
          layout: 'compact-overview-rail',
          emphasis: 'low-saturation',
        },
        fields: [
          { key: 'manufacturingDept', label: '账套', value: '惠州-SMT' },
          { key: 'lineCode', label: '产线代号', value: '23S03' },
          { key: 'workOrderNo', label: '工单号', value: '105THZ3L26510001ZB' },
          { key: 'track', label: '轨道', value: '轨道A' },
        ],
      },
    },
    {
      componentCode: 'review_notice',
      componentType: 'info',
      metricCode: 'review_notice',
      refreshMode: 'SSE',
      refreshInterval: 10_000,
      width: 12,
      height: 2,
      enabled: true,
      visible: true,
      sortOrder: 3,
      dataSource: 'reviewNotice',
      subscriptionKey: 'dashboard:smt_material_deduction:component:review_notice',
      title: '待复核提示',
      description: '动态展示待复核站位及超过十分钟未复核的料卷信息',
      chartConfig: {
        presentation: {
          layout: 'full-width-dynamic-text',
          palette: 'semantic-danger-text',
        },
        fields: [
          { key: 'reviewStationRange', label: '待复核的站位' },
          { key: 'reviewNoticeContent', label: '未复核料卷提示' },
        ],
      },
    },
    {
      componentCode: 'material_deduction',
      componentType: 'table',
      metricCode: 'material_deduction',
      refreshMode: 'SSE',
      refreshInterval: 10_000,
      width: 12,
      height: 9,
      enabled: true,
      visible: true,
      sortOrder: 4,
      dataSource: 'materialDeduction',
      subscriptionKey: 'dashboard:smt_material_deduction:component:material_deduction',
      title: '',
      description: '扣料信息表格，按剩余时间排序',
      chartConfig: {
        presentation: {
          abnormalPriority: 'remaining-time-ascending',
          statusEmphasis: 'text-and-dot',
          layout: 'full-width-fixed-table',
          readability: {
            headerFontSize: 26,
            bodyFontSize: 20,
            identifierFontSize: 22,
            rowHeight: 58,
            dataAlignment: 'left',
            primaryContent: 'material-deduction-table',
          },
        },
        columns: [
          { key: 'station', label: '站位', width: '10%' },
          { key: 'reelNo', label: '料卷编号', width: '30%' },
          { key: 'remainingCount', label: '料卷剩余数量', width: '12%', highlight: 'warning' },
          { key: 'nextReelCount', label: '下一料卷数量', width: '10%', emptyValue: '—' },
          { key: 'remainingTime', label: '剩余时间', width: '8%', highlight: 'time' },
          { key: 'nextReelNo', label: '下一料卷编号', width: '30%', emptyValue: '未配置' },
        ],
        sortable: true,
        sortBy: 'remainingTime',
        sortOrder: 'asc',
      },
    },
  ],
}
