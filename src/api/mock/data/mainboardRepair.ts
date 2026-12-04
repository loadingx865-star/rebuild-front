/**
 * KBN-16 SMT主板维修看板（SMT_MAINBOARD_REPAIR）Mock 数据。
 *
 * 快照契约：`components.mainboardRepair`（dailyTrend/trend24h/kpi/wip/...），
 * 映射走生产代码 `mapMainboardRepairSnapshot`。
 */

const ORG = {
  routeId: 'KBN16_HZ_MD3_TS',
  segcode: 'TS',
} as const

// DEMO-MOCK 2026-11-05：为「数值标签压字」修复准备的演示数据（验收后还原）。
// 每日趋势刻意覆盖 4 类极端：高柱、全零日、小柱+低修复率、右边缘小值。
const DAY_LABELS = ['10/29', '10/30', '10/31', '11/01', '11/02', '11/03', '11/04', '11/05']
const DAY_IN = [979, 631, 0, 251, 1736, 250, 1508, 707]
const DAY_OUT = [988, 647, 0, 263, 1738, 8, 1537, 83]
const DAY_WAIT = [87, 71, 7, 69, 57, 2, 59, 21]

// 24H 趋势：12:00 / 17:00 / 19:00 修复率掉到 5.6% / 6.6% / 0%，其余 90%±。
const HOUR_LABELS = ['08:00', '09:00', '10:00', '11:00', '12:00', '13:00', '14:00', '15:00', '16:00', '17:00', '18:00', '19:00']
const HOUR_IN = [42, 88, 130, 96, 54, 60, 142, 118, 90, 76, 64, 30]
const HOUR_REPAIR = [38, 80, 121, 90, 3, 56, 133, 110, 84, 5, 60, 0]

function mockSourceUpdatedAt(): string {
  const now = new Date()
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}T${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}+08:00`
}

export const MAINBOARD_REPAIR_MOCK_ROUTES = [
  { routeId: ORG.routeId, factoryCode: 'LCT_MESSMT', bigsscode: 'LCT_MESSMT', segcode: ORG.segcode, customType: 'NORMAL' },
  { routeId: `${ORG.routeId}_HMI`, factoryCode: 'LCT_MESSMT', bigsscode: 'LCT_MESSMT', segcode: ORG.segcode, customType: 'HMI' },
  { routeId: `${ORG.routeId}_HMIWIP`, factoryCode: 'LCT_MESSMT', bigsscode: 'LCT_MESSMT', segcode: ORG.segcode, customType: 'HMIWIP' },
]

export function buildMainboardRepairMockSnapshot(): Record<string, unknown> {
  return {
    sourceUpdatedAt: mockSourceUpdatedAt(),
    components: {
      mainboardRepair: {
        sourceUpdatedAt: mockSourceUpdatedAt(),
        segcode: ORG.segcode,
        headerContext: { segcode: ORG.segcode },
        attendance: { attendanceQty: 18 },
        perCapita: { repairQtyPerPerson: 112, repairQtyWill: 101 },
        projectOptions: { selectedProjectCode: 'ALL', options: ['ALL', 'REDMI-N13', 'POCO-X6'] },
        dailyTrend: {
          labels: DAY_LABELS,
          inQty: DAY_IN,
          outQty: DAY_OUT,
          repairingQty: DAY_WAIT,
          repairRatePct: [101.9, 102.5, 0.3, 104.8, 100.1, 3.2, 102.0, 11.7],
          legendLabels: ['进板数', '出板数', '待修数', '修复率'],
          axis: { countMax: 600, pctMax: 300 },
        },
        trend24h: {
          labels: HOUR_LABELS,
          inQty: HOUR_IN,
          timelyRepairQty: HOUR_REPAIR,
          timelyRatePct: [90.5, 90.9, 93.1, 93.8, 5.6, 93.3, 93.7, 93.2, 93.3, 6.6, 93.8, 0],
          legendLabels: ['进板数', '维修数', '修复率'],
          axis: { countMax: 170, pctMax: 300 },
        },
        trend8h: {
          labels: HOUR_LABELS.slice(0, 8),
          inQty: HOUR_IN.slice(0, 8),
          timelyRepairQty: HOUR_REPAIR.slice(0, 8),
          timelyRatePct: [90, 91, 93, 94, 93, 94, 94, 93],
          legendLabels: ['进板数', '维修数', '修复率'],
          axis: { countMax: 170, pctMax: 300 },
        },
        kpi: {
          rows: [
            { userName: '演示操作员1', inputQty: 2302, outputQty: 2217, wip: 112, rerepairQty: 101, rerepairRate: 5, kpi: 100 },
            { userName: '演示操作员2', inputQty: 1860, outputQty: 1790, wip: 86, rerepairQty: 74, rerepairRate: 4, kpi: 98 },
          ],
        },
        wip: {
          rows: [
            { projectCode: 'REDMI-N13', totalWip: 420, wip0T12: 180, wip12T24: 140, wip24T36: 60, wip36Plus: 40 },
            { projectCode: 'POCO-X6', totalWip: 260, wip0T12: 120, wip12T24: 80, wip24T36: 40, wip36Plus: 20 },
          ],
        },
      },
    },
  }
}
