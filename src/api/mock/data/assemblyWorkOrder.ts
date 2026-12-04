/**
 * KBN-13 HMI 在制工单看板（HMI_WORK_ORDER_WIP / assembly_work_order）Mock 数据。
 *
 * 快照契约：`components.hmiWorkOrder.header` + `workOrderTable` + `timelyRate`，
 * 映射走生产代码唯一的 `mapHmiWorkOrderViewModel` / `mapHmiTimelyRate`，不重写口径。
 *
 * 惠州组装线（kind=assembly）：正常工单 + 返工工单两条支路，覆盖 R14/R15/R16
 * （明细补空白行、正常卡 5 行、返工卡 7 行）。
 */
import type { HmiWorkOrderWipDetail } from '../../kbn13HmiWorkOrderWipDetail'

const ORG = {
  routeId: 'KBN13_LCT_MES01_ASSEMBLY',
  factoryCode: 'LCT_MES01',
  processVariant: 'ASSEMBLY',
  segDisplayName: '组装车间',
} as const

type AssemblyRow = {
  projectCode: string
  moCode: string
  sscode: string
  moPlanQty: number
  inputQty: number
  moWipQty: number
  workOrderHours: number
  cosmetic1Qty: number
  assemblyWipQty: number
  cosmetic2Qty: number
  productionType?: string
}

function hash(value: string): number {
  return [...value].reduce((acc, char) => (acc * 31 + char.charCodeAt(0)) >>> 0, 11)
}

/** 正常工单：9 个独立项目，超过正常卡的 5 行可视区，用于查看滚动效果。 */
const NORMAL_ROWS: AssemblyRow[] = [
  { projectCode: 'REDMI-N13', moCode: '105THZ3L26511004ZB', sscode: '23F06', moPlanQty: 585, inputQty: 545, moWipQty: 40, workOrderHours: 6, cosmetic1Qty: 520, assemblyWipQty: 18, cosmetic2Qty: 4 },
  { projectCode: 'REDMI-N13', moCode: '105THZ3L26511005ZB', sscode: '23F06', moPlanQty: 585, inputQty: 585, moWipQty: 0, workOrderHours: 12, cosmetic1Qty: 585, assemblyWipQty: 0, cosmetic2Qty: 0 },
  { projectCode: 'POCO-X6', moCode: '105THZ3L26512001ZB', sscode: '23F06', moPlanQty: 13, inputQty: 13, moWipQty: 0, workOrderHours: 3, cosmetic1Qty: 13, assemblyWipQty: 0, cosmetic2Qty: 0 },
  { projectCode: 'MI-14C', moCode: '105THZ3L26512002ZB', sscode: '23F06', moPlanQty: 13, inputQty: 13, moWipQty: 0, workOrderHours: 2, cosmetic1Qty: 13, assemblyWipQty: 0, cosmetic2Qty: 0 },
  { projectCode: 'MI-14C', moCode: '105THZ3L26511008ZB', sscode: '23F06', moPlanQty: 8000, inputQty: 4, moWipQty: 7996, workOrderHours: 1, cosmetic1Qty: 4, assemblyWipQty: 7996, cosmetic2Qty: 0 },
  { projectCode: 'demoCustomer-15', moCode: '105THZ3L26513001ZB', sscode: '23F06', moPlanQty: 1200, inputQty: 860, moWipQty: 340, workOrderHours: 5, cosmetic1Qty: 820, assemblyWipQty: 34, cosmetic2Qty: 6 },
  { projectCode: 'POCO-F6', moCode: '105THZ3L26513008ZB', sscode: '23F06', moPlanQty: 2400, inputQty: 1910, moWipQty: 490, workOrderHours: 7, cosmetic1Qty: 1880, assemblyWipQty: 48, cosmetic2Qty: 12 },
  { projectCode: 'REDMI-K70', moCode: '105THZ3L26513015ZB', sscode: '23F06', moPlanQty: 960, inputQty: 720, moWipQty: 240, workOrderHours: 4, cosmetic1Qty: 700, assemblyWipQty: 24, cosmetic2Qty: 8 },
  { projectCode: 'MI-13', moCode: '105THZ3L26513022ZB', sscode: '23F06', moPlanQty: 1800, inputQty: 1440, moWipQty: 360, workOrderHours: 6, cosmetic1Qty: 1400, assemblyWipQty: 36, cosmetic2Qty: 10 },
  { projectCode: 'POCO-M6', moCode: '105THZ3L26513029ZB', sscode: '23F06', moPlanQty: 680, inputQty: 510, moWipQty: 170, workOrderHours: 3, cosmetic1Qty: 500, assemblyWipQty: 17, cosmetic2Qty: 5 },
  { projectCode: 'REDMI-12', moCode: '105THZ3L26513036ZB', sscode: '23F06', moPlanQty: 3200, inputQty: 2750, moWipQty: 450, workOrderHours: 8, cosmetic1Qty: 2700, assemblyWipQty: 45, cosmetic2Qty: 14 },
]

/** 返工工单：12 个独立项目，超过返工卡的 7 行可视区，用于查看滚动效果。 */
const REWORK_ROWS: AssemblyRow[] = Array.from({ length: 12 }, (_, index) => {
  const project = `返工-${String.fromCharCode(65 + index)}${String(index + 1).padStart(2, '0')}`
  const seed = hash(project)
  const plan = 20 + (seed % 80)
  const input = Math.round(plan * 0.6)
  return {
    projectCode: project,
    moCode: `105THZ3L26${String(12000 + index * 7).padStart(5, '0')}ZB`,
    sscode: '23F06',
    moPlanQty: plan,
    inputQty: input,
    moWipQty: plan - input,
    workOrderHours: 2 + (seed % 8),
    cosmetic1Qty: input,
    assemblyWipQty: plan - input,
    cosmetic2Qty: 0,
    productionType: 'rework',
  }
})

const ALL_ROWS: AssemblyRow[] = [...NORMAL_ROWS, ...REWORK_ROWS]

/** 及时退机率（R17）：month 是唯一真值，前端据此推导 30 列；dayRatePct 只给到 22 日。 */
function dayRates(seed: number): Array<number | null> {
  return Array.from({ length: 22 }, (_, index) => {
    if (index < 3) return null // 开班初期无数据 → NA
    return Number((88 + ((seed + index * 3) % 11) + ((seed + index) % 10) / 10).toFixed(1))
  })
}

const TIMELY_RATE = {
  month: '2026-09',
  returnByLine: {
    rows: [
      { key: '23F06', dayRatePct: dayRates(3), monthRatePct: 95.4 },
      { key: '23F05', dayRatePct: dayRates(7), monthRatePct: 93.1 },
    ],
  },
  repairByProject: {
    rows: [
      { key: 'REDMI-N13', dayRatePct: dayRates(11), monthRatePct: 98.2 },
      { key: 'POCO-X6', dayRatePct: dayRates(17), monthRatePct: 96.8 },
    ],
    total: { key: '合计', dayRatePct: dayRates(23), monthRatePct: 97.5 },
  },
}

function mockSourceUpdatedAt(): string {
  const now = new Date()
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}T${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}+08:00`
}

/** `/v1/dashboards/HMI_WORK_ORDER_WIP/routes` 路由目录。 */
export const ASSEMBLY_WORK_ORDER_MOCK_ROUTES = [
  {
    routeId: ORG.routeId,
    factoryCode: ORG.factoryCode,
    processVariant: ORG.processVariant,
    segcode: ORG.processVariant,
  },
]

/** `/routes/{routeId}/discovery` 车间发现（Portal 级联用）。 */
export const ASSEMBLY_WORK_ORDER_MOCK_DISCOVERY = [
  { paramCode: 'FA6', paramAlias: '23F06', segName: ORG.segDisplayName, processName: '组装' },
]

/**
 * 构造 HMI_WORK_ORDER_WIP 快照。
 * `workOrderTable.kind = assembly` → 走 `mapAssemblyRow`；summary 由 rows 派生。
 */
export function buildAssemblyWorkOrderMockSnapshot(): Record<string, unknown> {
  return {
    sourceUpdatedAt: mockSourceUpdatedAt(),
    components: {
      hmiWorkOrder: {
        header: {
          segDisplayName: ORG.segDisplayName,
          processVariant: ORG.processVariant,
          sourceUpdatedAt: mockSourceUpdatedAt(),
          sscodeSet: ['23F06', '23F05'],
        },
        workOrderTable: {
          kind: 'assembly',
          rows: ALL_ROWS.map((row) => ({ ...row })),
        },
        timelyRate: TIMELY_RATE,
      },
    },
  }
}

/** 工单 WIP 下钻明细：正常和返工工单均与组装表中的 moWipQty 保持一致，零 WIP 返回空明细。 */
export function buildAssemblyWorkOrderWipDetail(moCode: string): HmiWorkOrderWipDetail | null {
  const source = ALL_ROWS.find((row) => row.moCode === moCode)
  if (!source) return null
  const count = Math.max(0, source.moWipQty)
  const mdate = Number(new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Shanghai' }).replace(/-/g, ''))
  return {
    moCode,
    cosmetic2Opcode: 'COSMETIC2',
    rows: Array.from({ length: count }, (_, index) => ({
      moCode,
      rcard: `MOCK-${moCode}-${String(index + 1).padStart(4, '0')}`,
      opcode: index % 3 === 0 ? 'ASSY-010' : index % 3 === 1 ? 'ASSY-020' : 'ASSY-030',
      actionResult: index % 8 === 0 ? 'FAIL' : 'PASS',
      sscode: source.sscode,
      resCode: `ASSY-RES-${String((index % 6) + 1).padStart(2, '0')}`,
      mdate,
      mtime: 80000 + (index % 12) * 100,
    })),
  }
}
