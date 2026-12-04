/**
 * KBN-15 板测制程段测试状态监控看板（BOARD_TEST_STATUS_MONITOR）Mock 数据。
 *
 * 板测看板的账套**不走 `/routes`**，而是 `GET /factories`（displayName 是改名前的旧短名），
 * 选项产出与 `resolveFactory` 共用 `accountSetValuesForRoute`（见 `kbn15BoardTestPortal.ts`）。
 * 因此 factory 必须带**表内** `sourceSystemCode`（不用 `*_STANDBY`），否则账套下拉为空。
 *
 * 这里只产出后端契约形状的数据（`components.stationStatus.values.rows` 等 9 个组件），
 * 映射仍走生产代码唯一的 `fetchBoardTestStatusSnapshot`，不重写一套口径。
 */

const ORG = {
  mode: { factoryCode: 'hz', displayName: '惠州' },
  factory: {
    bigsscode: 'LCT_MES3HSMT',
    routeId: 'hz',
    displayName: '惠州制造三部',
    factoryCode: 'hz',
    sourceSystemCode: 'MES_ORACLE_3H_SMT',
  },
  bigLine: { paramCode: 'MD3', paramAlias: '制造三部' },
  workshop: { segcode: 'TEST3', segdesc: '板测车间' },
  line: { sscode: '23T05', routeId: 'hz~23T05' },
} as const

/** 17 个站位资源（岗位资源），真实量级命名（23T05U1_MBT*）。 */
const STATION_RESOURCES = Array.from({ length: 17 }, (_, index) => {
  const no = String(index + 1).padStart(2, '0')
  return `23T05U1_MBT${no}`
})

/** 每个站位的工序（rft），与真实口径一致（CAL/RFT/MBT/BOX/…）。 */
const STATION_OPERATIONS = ['CAL', 'RFT', 'MBT', 'BOX', 'CAL', 'RFT', 'MBT', 'BOX', 'CAL', 'RFT', 'MBT', 'BOX', 'CAL', 'RFT', 'MBT', 'BOX', 'CAL']

function hash(value: string): number {
  return [...value].reduce((acc, char) => (acc * 31 + char.charCodeAt(0)) >>> 0, 7)
}

/**
 * 20 格最近过站状态灯（R24）：最新在最右，开班前过站不足 20 个的左侧补空（-1）。
 * `0` = 通过（绿）、`1` = NG（红）、`-1` = 空（空格）。右端是最近一条。
 */
function nearData(resource: string, seed: number): number[] {
  const produced = 6 + (seed % 15) // 开班至今过站数 6~20，不足 20 时左边补空
  const slots: number[] = Array.from({ length: 20 }, (_, index) =>
    index < 20 - produced ? -1 : (seed + index) % 9 === 0 ? 1 : 0,
  )
  return slots
}

function nearRcardData(resource: string, seed: number): string[] {
  return nearData(resource, seed).map((status, index) => {
    if (status === -1) return ''
    const sn = `${resource.slice(-2)}${String(seed + index).padStart(6, '0')}`
    return `SN:${sn} 资源:${resource} 状态:${status === 1 ? 'NG' : 'GOOD'}`
  })
}

/**
 * 生成一个站位的 stationStatus 行。
 * 射频头/顶针使用率：真实数据射频头约 7%~22%、顶针 5~40%；
 * 部分治具无射频头或顶针 → 使用率空 + 状态 '0'（前端显示 '-'）。
 */
function stationRow(resource: string, index: number) {
  const seed = hash(resource)
  const daily = 60 + ((seed + index * 7) % 1400)
  const dailyPass = Math.round(daily * (0.9 + ((seed + index) % 12) / 100))
  const dailyNg = daily - dailyPass
  const twoHour = 12 + ((seed + index * 3) % 32)
  const twoHourPass = Math.max(0, twoHour - ((seed + index) % 4))
  const twoHourNg = twoHour - twoHourPass
  // 每 4 个站位里 1 个无射频头、每 5 个里 1 个无顶针（覆盖 R23「显示为空」场景）
  const noRfHead = index % 4 === 3
  const noThimble = index % 5 === 4
  const rfHeadUseRate = noRfHead ? '' : Number((7 + ((seed + index) % 16) + ((seed + index) % 10) / 10).toFixed(1))
  const thimbleUseRate = noThimble ? '' : Number((5 + ((seed + index) % 36) + ((seed + index) % 10) / 10).toFixed(1))
  return {
    bigLine: ORG.bigLine.paramAlias,
    workshop: ORG.workshop.segdesc,
    prodLineCode: ORG.line.sscode,
    resourceCode: resource,
    operation: STATION_OPERATIONS[index] ?? 'CAL',
    station: index + 1,
    totalTestQty: daily,
    totalPassQty: dailyPass,
    totalNgQty: dailyNg,
    testQty: twoHour,
    passQty: twoHourPass,
    ngQty: twoHourNg,
    rfHeadUseRate,
    rfHeadUseStatus: noRfHead ? '0' : '1',
    thimbleUseRate,
    thimbleUseStatus: noThimble ? '0' : '1',
    nearData: nearData(resource, seed),
    nearRcardData: nearRcardData(resource, seed),
  }
}

const STATION_ROWS = STATION_RESOURCES.map(stationRow)

const WORK_ORDER_ROWS = [
  { workOrderCode: '105THZ3L26511004ZB', openedQty: 585, inputQty: 545, outputQty: 256, completedQty: 0, remainingQty: 585 },
  { workOrderCode: '105THZ3L26511005ZB', openedQty: 585, inputQty: 545, outputQty: 545, completedQty: 0, remainingQty: 585 },
  { workOrderCode: '105THZ3L26512001ZB', openedQty: 13, inputQty: 13, outputQty: 0, completedQty: 0, remainingQty: 13 },
  { workOrderCode: '105THZ3L26512002ZB', openedQty: 13, inputQty: 13, outputQty: 13, completedQty: 0, remainingQty: 13 },
  { workOrderCode: '105THZ3L26511008ZB', openedQty: 8000, inputQty: 4, outputQty: 4, completedQty: 0, remainingQty: 8000 },
]

const PERSONNEL_ROW = {
  prodLineCode: ORG.line.sscode,
  leaderName: '演示组长',
  leaderPhone: '',
  meName: '演示人员A',
  mePhone: '',
  ipqcName: '演示人员B',
  ipqcPhone: '',
  peName: '演示人员C',
  pePhone: '',
}

const DETAIL_ROWS = Array.from({ length: 20 }, (_, index) => {
  const resource = STATION_RESOURCES[index % STATION_RESOURCES.length]
  const pass = (hash(`${resource}:${index}`) + index) % 7 !== 0
  const sn = `${resource.slice(-2)}${String(100000 + index).padStart(6, '0')}`
  return {
    prodLineCode: ORG.line.sscode,
    resourceCode: resource,
    operation: STATION_OPERATIONS[index % STATION_OPERATIONS.length],
    sn,
    rn: 20 - index,
    actionResult: pass ? 0 : 1,
    statusText: `SN:${sn} 资源:${resource} 状态:${pass ? 'GOOD' : 'NG'}`,
  }
})

function mockSourceUpdatedAt(): string {
  const now = new Date()
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}T${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}+08:00`
}

/** `/modes` 返回的基地（factoryCode + 展示名）。 */
export const BOARD_TEST_MOCK_MODES = [
  { factoryCode: 'hz', displayName: '惠州' },
]

/** `/factories?factoryCode=hz` 返回的账套列表。 */
export const BOARD_TEST_MOCK_FACTORIES = [ORG.factory]

/** `/factories/{bigsscode}/big-lines` 大线列表。 */
export const BOARD_TEST_MOCK_BIG_LINES = [ORG.bigLine]

/** `/factories/{bigsscode}/big-lines/{paramAlias}/workshops` 车间列表。 */
export const BOARD_TEST_MOCK_WORKSHOPS = [ORG.workshop]

/** `/.../workshops/{segcode}/lines` 线体列表。 */
export const BOARD_TEST_MOCK_LINES = [ORG.line]

/** `/factories/{bigsscode}/lines/{sscode}/station-filters` 站位筛选。 */
export const BOARD_TEST_MOCK_STATION_FILTERS = STATION_RESOURCES.map((resCode, index) => ({
  resCode,
  opCode: STATION_OPERATIONS[index] ?? 'CAL',
}))

/** `/v1/dashboards/BOARD_TEST_STATUS_MONITOR/routes` 路由目录（Portal 预加载用）。 */
export const BOARD_TEST_MOCK_ROUTES = [
  {
    routeId: ORG.line.routeId,
    factoryCode: ORG.factory.factoryCode,
    bigsscode: ORG.factory.bigsscode,
    paramAlias: ORG.bigLine.paramAlias,
    segcode: ORG.workshop.segcode,
    sscode: ORG.line.sscode,
    sourceSystemCode: ORG.factory.sourceSystemCode,
  },
]

/**
 * 构造 BOARD_TEST_STATUS_MONITOR 快照（9 组件契约）。
 * 映射/过滤（trusted route line 过滤、usage rate 空值、20 格历史）都在生产代码里。
 */
export function buildBoardTestMockSnapshot(): Record<string, unknown> {
  const now = mockSourceUpdatedAt()
  const day = now.slice(0, 10).replace(/-/g, '')
  return {
    sourceUpdatedAt: now,
    components: {
      productionSummary: {
        values: {
          rows: [{
            lineId: ORG.line.sscode,
            inputQtyPerHour: 128,
            outputQtyPerHour: 121,
            outputTargetPerHour: 132,
            targetHour: 1056,
            differenceValue: -11,
            totalPlanHours: 8,
            avgInputQty: 16,
            avgOutputQty: 15,
          }],
        },
      },
      yieldRate: {
        values: {
          rows: [{
            firstPassYieldLabel: '一次良率',
            finalYieldLabel: '最终良率',
            baseName: '惠州',
            departmentName: ORG.bigLine.paramAlias,
            workshop: ORG.workshop.segdesc,
            processSection: '板测',
            lineCode: ORG.line.sscode,
            siteName: '板测',
            projectCode: 'REDMI-N13',
            customerModel: 'REDMI-N13',
            workingDate: Number(day),
            shiftDescription: '白班',
            shiftType: 'D',
            fpyActual: 0.982,
            fpyTarget: 0.985,
            pyActual: 0.991,
            pyTarget: 0.99,
          }],
        },
      },
      workOrderStatus: {
        values: {
          rows: WORK_ORDER_ROWS.map((row) => ({
            baseName: '惠州',
            mfgDeptName: ORG.bigLine.paramAlias,
            shopFloorName: ORG.workshop.segdesc,
            processSectionName: '板测',
            prodLineCode: ORG.line.sscode,
            model: 'REDMI-N13',
            workingDay: Number(day),
            shiftDescription: '白班',
            shiftType: 'D',
            ...row,
          })),
        },
      },
      personnel: {
        values: {
          rows: [PERSONNEL_ROW],
        },
      },
      stationStatus: {
        values: {
          rows: STATION_ROWS,
        },
      },
      details: {
        values: {
          rows: DETAIL_ROWS,
        },
      },
    },
  }
}
