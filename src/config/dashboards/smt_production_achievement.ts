/**
 * 贴片生产达成看板后端对接配置。
 * 统一入口对应 7 个前端页面；制程段 + 线体决定页面、客户和区域变体。
 */
import type { ComponentType, DashboardMeta } from '@/types/dashboard'
import { SMT_PRODUCTION_SCHEMA_VERSION, type SmtRegionCode } from '@/types/smtProduction'
import {
  SMT_PRODUCTION_DASHBOARD_CODE,
  SMT_PRODUCTION_QUERY_ENDPOINT,
  SMT_PRODUCTION_QUERY_FIELDS,
  SMT_PRODUCTION_REFRESH_INTERVAL,
  SMT_PRODUCTION_REGION_CONFIG,
} from '@/config/smtProduction'

const regionComponentTypes: Record<SmtRegionCode, ComponentType> = {
  a1: 'kpi',
  a2: 'info',
  a3: 'table',
  a4: 'info',
  a5: 'kpi',
  a6: 'table',
  a7: 'bar',
  a8: 'bar',
  a9: 'pie',
  a10: 'gridHeatmap',
}

const regionEntries = Object.entries(SMT_PRODUCTION_REGION_CONFIG) as Array<
  [SmtRegionCode, (typeof SMT_PRODUCTION_REGION_CONFIG)[SmtRegionCode]]
>

export type SmtLineBoardStaticTables = {
  stationQualityColumns: readonly string[]
  stationQualityRows: readonly {
    label: string
    cells: readonly { value: string; tone?: 'bad' }[]
  }[]
}

/** 线体看板指定的固定工单与工序良率展示内容。 */
export const smtLineBoardStaticTables: SmtLineBoardStaticTables = {
  stationQualityColumns: ['AOI1_A', 'AOI1_B', 'AOI2_A', 'AOI2_B', 'SPI_A', 'SPI_B'],
  stationQualityRows: [
    {
      label: 'FPY目标',
      cells: [
        { value: '97.00%' },
        { value: '97.00%' },
        { value: '98.00%' },
        { value: '98.00%' },
        { value: '97.00%' },
        { value: '97.00%' },
      ],
    },
    {
      label: 'FPY',
      cells: [
        { value: '99.69%' },
        { value: '93.42%', tone: 'bad' },
        { value: '100.00%' },
        { value: '98.10%' },
        { value: '100.00%' },
        { value: '98.39%' },
      ],
    },
    {
      label: 'PY目标',
      cells: [
        { value: '98.00%' },
        { value: '98.00%' },
        { value: '99.70%' },
        { value: '99.70%' },
        { value: '99.50%' },
        { value: '99.50%' },
      ],
    },
    {
      label: 'PY',
      cells: [
        { value: '100.00%' },
        { value: '98.63%' },
        { value: '100.00%' },
        { value: '98.10%', tone: 'bad' },
        { value: '100.00%' },
        { value: '99.19%', tone: 'bad' },
      ],
    },
  ],
}

const lineBoardStaticPresentation: Partial<Record<SmtRegionCode, Record<string, unknown>>> = {
  a3: {
    layout: 'standard-work-order-table',
    columns: ['工单', '开立', '投入', '产出', '完工'],
  },
  a8: {
    layout: 'fixed-station-quality-matrix',
    columns: smtLineBoardStaticTables.stationQualityColumns,
    rows: ['FPY目标', 'FPY', 'PY目标', 'PY'],
  },
}

/** 后端和联调人员可直接读取的稳定契约摘要。 */
export const smtProductionIntegrationConfig = {
  schemaVersion: SMT_PRODUCTION_SCHEMA_VERSION,
  endpoint: SMT_PRODUCTION_QUERY_ENDPOINT,
  method: 'GET',
  queryFields: SMT_PRODUCTION_QUERY_FIELDS,
  derivedFields: ['profile'] as const,
  contextUniqueKey: ['customer', 'processSection', 'line'] as const,
  responseDataSources: regionEntries.map(([, config]) => config.dataSource),
  subscriptionKeyTemplate: 'dashboard:smt-production:{customer}:{processSection}:{line}',
  snapshotVersionField: 'snapshotVersion',
  eventSequenceField: 'eventSequence',
} as const

export const smtProductionAchievementDashboard: DashboardMeta = {
  dashboardCode: SMT_PRODUCTION_DASHBOARD_CODE,
  name: '贴片生产达成看板',
  description: '统一承载 SMT、TEST、预组段、组装、维修、二测、包装七个实时看板',
  dataEndpoint: SMT_PRODUCTION_QUERY_ENDPOINT,
  refreshLevel: 'S',
  refreshInterval: SMT_PRODUCTION_REFRESH_INTERVAL,
  enabled: true,
  permissionKey: 'dashboard:view:smt-production',
  scopeDimensions: ['factory', 'workshop', 'line', 'shift'],
  components: regionEntries.map(([regionCode, region], index) => ({
    componentCode: `region_${regionCode}`,
    componentType: regionComponentTypes[regionCode],
    metricCode: region.metricCode,
    refreshMode: 'SSE',
    refreshInterval: SMT_PRODUCTION_REFRESH_INTERVAL,
    width: regionCode === 'a7' || regionCode === 'a8' ? 6 : 3,
    height: regionCode === 'a7' || regionCode === 'a8' ? 4 : 2,
    enabled: true,
    visible: true,
    sortOrder: index + 1,
    dataSource: region.dataSource,
    subscriptionKey: 'dashboard:smt-production:{customer}:{processSection}:{line}',
    title: region.title,
    chartConfig: {
      region: regionCode,
      variants: region.variants ?? [],
      renderer: region.renderer,
      schemaVersion: SMT_PRODUCTION_SCHEMA_VERSION,
      ...(lineBoardStaticPresentation[regionCode] ? { presentation: lineBoardStaticPresentation[regionCode] } : {}),
    },
  })),
}
