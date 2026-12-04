/**
 * 组装在制工单查询看板配置
 *
 * 刷新等级：A级（5分钟）
 * 看板编码：assembly_work_order
 *
 * @module config/dashboards/assembly_work_order
 */

import type { DashboardMeta } from '@/types/dashboard'

export const assemblyWorkOrderDashboard: DashboardMeta = {
  dashboardCode: 'assembly_work_order',
  // 2026-09-27 用户裁定：**固定**为「在制工单查询看板-HMI」。
  // 历史：#33/#34 曾做成「{制程段}在制工单查询看板-HMI」并由 Portal 拼前缀 → 已推翻，
  // Portal 的 #2 面板标题与 #3 顶部标题均不再随制程段变化（见 `Portal.vue` 的 `currentDashboardTitle`）。
  // 仅**看板内部**标题（`AssemblyWorkOrderQueryDashboard.vue` 的 h1）仍保留制程段前缀。
  name: '在制工单查询看板-HMI',
  description: '在制工单查询看板-HMI',
  dataEndpoint: '/v1/dashboards/HMI_WORK_ORDER_WIP/routes',
  refreshLevel: 'A',
  refreshInterval: 10_000,
  enabled: true,
  permissionKey: 'dashboard:view:assembly-work-order',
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
      subscriptionKey: 'dashboard:assembly_work_order:component:top_info',
      title: '顶部信息栏',
      description: '看板标题、导出、切换模板',
      chartConfig: {
        presentation: {
          visual: 'operations-v2',
          header: 'legacy-tech-header',
          preserveActions: true,
        },
        fields: [
          { key: 'title', label: '看板标题', value: '在制工单查询看板-HMI' },
        ],
        actions: [
          { key: 'export', label: '导出', type: 'button' },
          { key: 'switchTemplate', label: '切换模板', type: 'button' },
        ],
      },
    },
    {
      componentCode: 'normal_summary',
      componentType: 'table',
      metricCode: 'normalWorkOrderSummary',
      refreshMode: 'SSE',
      refreshInterval: 10_000,
      width: 4,
      height: 6,
      enabled: true,
      visible: true,
      sortOrder: 2,
      dataSource: 'normalSummaryData',
      subscriptionKey: 'dashboard:assembly_work_order:component:normal_summary',
      title: '正常工单汇总信息',
      description: '正常工单汇总信息表格',
      chartConfig: {
        presentation: {
          visual: 'operations-v2',
          surface: 'table',
          density: 'compact',
        },
        columns: [
          { key: 'project', label: '项目', width: '20%' },
          { key: 'defect', label: '不良', width: '16%', highlight: 'danger' },
          { key: 'orderCount', label: '工单数量', width: '20%' },
          { key: 'completedCount', label: '完工数量', width: '22%' },
          { key: 'unfinishedCount', label: '未完工数', width: '22%' },
        ],
      },
    },
    {
      componentCode: 'rework_summary',
      componentType: 'table',
      metricCode: 'reworkWorkOrderSummary',
      refreshMode: 'SSE',
      refreshInterval: 10_000,
      width: 4,
      height: 6,
      enabled: true,
      visible: true,
      sortOrder: 3,
      dataSource: 'reworkSummaryData',
      subscriptionKey: 'dashboard:assembly_work_order:component:rework_summary',
      title: '返工工单汇总信息',
      description: '返工工单汇总信息表格',
      chartConfig: {
        presentation: {
          visual: 'operations-v2',
          surface: 'table',
          density: 'compact',
        },
        columns: [
          { key: 'project', label: '项目', width: '25%' },
          { key: 'orderCount', label: '工单数量', width: '25%' },
          { key: 'completedCount', label: '完工数量', width: '25%' },
          { key: 'unfinishedCount', label: '未完工数', width: '25%' },
        ],
      },
    },
    {
      componentCode: 'in_process_work_order',
      componentType: 'table',
      metricCode: 'inProcessWorkOrder',
      refreshMode: 'SSE',
      refreshInterval: 10_000,
      width: 8,
      height: 12,
      enabled: true,
      visible: true,
      sortOrder: 4,
      dataSource: 'inProcessWorkOrderData',
      subscriptionKey: 'dashboard:assembly_work_order:component:in_process_work_order',
      title: '在制工单信息',
      description: '在制工单详细信息表格',
      chartConfig: {
        presentation: {
          visual: 'operations-v2',
          surface: 'table',
          density: 'compact',
          anomalyEmphasis: 'text-and-border',
        },
        columns: [
          { key: 'project', label: '项目', width: '6%' },
          { key: 'workOrderNo', label: '工单号', width: '15%' },
          { key: 'materialNo', label: '料号', width: '14%' },
          { key: 'line', label: '线体', width: '8%' },
          { key: 'orderQty', label: '工单数量', width: '7%' },
          { key: 'completedQty', label: '已完工数量', width: '8%' },
          { key: 'remainingQty', label: '工单未完工数', width: '9%' },
          { key: 'notInputQty', label: '未投入数量', width: '8%' },
          { key: 'scrapQty', label: '报废数量', width: '7%' },
          { key: 'disassemblyQty', label: '拆解数量', width: '7%' },
          { key: 'executionHours', label: '工单执行时间(H)', width: '11%', highlight: 'time' },
        ],
        sortable: true,
        sortBy: 'executionTime',
        sortOrder: 'desc',
      },
    },
  ],
}
