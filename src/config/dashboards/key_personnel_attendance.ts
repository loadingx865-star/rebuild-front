/**
 * 关键岗位人员看板配置
 *
 * 刷新等级：A级（5分钟）
 * 看板编码：key_personnel_attendance
 *
 * @module config/dashboards/key_personnel_attendance
 */

import type { DashboardMeta } from '@/types/dashboard'

export const keyPersonnelAttendanceDashboard: DashboardMeta = {
  dashboardCode: 'key_personnel_attendance',
  name: '线体人员出勤看板',
  description: '组装关键岗位线体人力与出勤指标看板',
  dataEndpoint: '/v1/dashboards/KEY_POSITION_ATTENDANCE/routes/{routeId}/snapshot',
  refreshLevel: 'A',
  refreshInterval: 10_000,
  enabled: true,
  permissionKey: 'dashboard:view:key-personnel-attendance',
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
      subscriptionKey: 'dashboard:key_personnel_attendance:component:top_info',
      title: '顶部信息栏',
      description: '看板标题、制造部、更新时间',
      chartConfig: {
        visual: {
          dashboardVisual: 'operations-v2',
          headerStyle: 'plain-operations',
          hierarchy: ['制造部', '看板标题与业务说明', '更新时间'],
        },
        fields: [
          { key: 'title', label: '看板标题', value: '关键岗位人员看板' },
          { key: 'manufacturingDept', label: '制造部', value: '制造三部' },
          { key: 'updateTime', label: '更新时间' },
        ],
      },
    },
    {
      componentCode: 'line_attendance_grid',
      componentType: 'info',
      metricCode: 'line_attendance',
      refreshMode: 'SSE',
      refreshInterval: 10_000,
      width: 12,
      height: 11,
      enabled: true,
      visible: true,
      sortOrder: 2,
      dataSource: 'lineAttendanceData',
      subscriptionKey: 'dashboard:key_personnel_attendance:component:line_attendance_grid',
      title: '线体人员出勤看板',
      description: '顶部总览、状态分布、人力堆叠分析及20条线体实时明细',
      chartConfig: {
        layout: 'attendance-analysis',
        gridConfig: {
          columns: 3,
          rows: 1,
          panels: ['statusDistribution', 'workforceStack', 'lineDetail'],
          detailRows: 20,
          itemKey: 'lineName',
          displayFields: ['lineName', 'required', 'actual', 'difference', 'attendanceRate'],
        },
        metrics: [
          { key: 'lineName', label: '线体' },
          { key: 'required', label: '人力需求' },
          { key: 'actual', label: '实际出勤人力' },
          { key: 'difference', label: '人力差异' },
          { key: 'attendanceRate', label: '出勤率' },
        ],
      },
    },
  ],
}
