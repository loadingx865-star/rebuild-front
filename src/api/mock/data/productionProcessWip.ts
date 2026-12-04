/**
 * KBN-05 生产工序WIP看板（PRODUCTION_PROCESS_WIP）Mock 数据。
 *
 * 快照契约：`components.productionProcessWip.header` + `lineStationWip` + `lineWipAnalysis`
 * + `detailTable` + `operationColumns`，映射走生产代码 `fetchProductionProcessWipSnapshot`。
 *
 * 数据自洽约束（用户 2026-10-23 反馈「模拟数据是不是有问题，现在工单数怎么都是有两条一样的」）：
 *   1. **工单号全局唯一**：同一线体的多条明细必须是不同工单（改前 2 行共用一个 moCode，
 *      表里看起来就是「两条一模一样的」）。
 *   2. **项目 / 料号跟着工单走**：同一线体的不同工单对应不同项目/料号，行与行一眼能区分。
 *   3. **明细条数 = 右侧「工单数量」**：每条线体的工单条数（1~3）同时喂给
 *      `lineWipAnalysis.workOrderCount`，「线体WIP数与订单数量」那张图和下方明细表不会再对不上。
 * 这三条由 `scripts/validate-kbn05-workorder-cascade.mts` 的 D1 用例钉住。
 */
import type { Kbn05OperationDetail, Kbn05OperationDetailQuery } from '../../kbn05ProductProcessWipOperationDetail'

/** 首屏保留 PCBA_CURRENT 长工序名，便于在 Mock 模式直接检查 X 轴限宽换行。 */
const OPERATION_COLUMNS = [
  'SVI', 'MBT', 'CAL', 'FCT', 'WIFI', 'PCBA_CURRENT', 'BLMMI', 'DJ', 'BOX', 'AOI', 'SPI', 'PACK',
] as const

/** 20 条线体（覆盖 R53 线体切换 + R54 筛选）。 */
const LINES = Array.from({ length: 20 }, (_, index) => `34S${String(index + 1).padStart(2, '0')}`)
export const PRODUCTION_PROCESS_WIP_MOCK_LINE_OPTIONS = LINES.map((lineCode) => ({ lineCode }))

function hash(value: string): number {
  return [...value].reduce((acc, char) => (acc * 31 + char.charCodeAt(0)) >>> 0, 17)
}

function mockSourceUpdatedAt(): string {
  const now = new Date()
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}T${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}+08:00`
}

/** 工站WIP（默认线体 34S08 的 12 工序 WIP）。 */
const STATION_WIP_SERIES = OPERATION_COLUMNS.map((op, index) => ({
  opUnifiedName: op,
  wip: 800 + ((hash(op) * (index + 1)) % 12000),
}))

/** 每条线体的在制工单条数（1~3）：明细行数与右侧「工单数量」共用这一份，保证两处对得上。 */
const LINE_WORK_ORDER_COUNT = new Map(LINES.map((line) => [line, 1 + (hash(line) % 3)]))

/** 线体WIP分析（20 条线体的 WIP 与工单数）。 */
const LINE_WIP_ANALYSIS_SERIES = LINES.map((line) => {
  const seed = hash(line)
  return {
    sscode: line,
    wip: 2000 + (seed % 20000),
    workOrderCount: LINE_WORK_ORDER_COUNT.get(line) ?? 1,
  }
})

/**
 * 明细详情行：每条线体 1~3 个**互不相同**的工单，operationValues 覆盖 12 工序。
 *
 * 工单号形状对齐现场（如 `105THZ7L26721D01ZB`）：序号段由「线体下标 × 4 + 工单下标」算出来，
 * 因此**全局唯一** —— 点某个工单做级联时只会命中它自己的行，不会把别的线体串进来。
 */
const DETAIL_ROWS = LINES.flatMap((line, lineIndex) => {
  const count = LINE_WORK_ORDER_COUNT.get(line) ?? 1
  return Array.from({ length: count }, (_, moIndex) => {
    const moSeed = hash(`${line}#${moIndex}`)
    const operationValues: Record<string, number | null> = {}
    OPERATION_COLUMNS.forEach((op, opIndex) => {
      // 第一个工单工序齐全，后面的工单只走隔列工序（贴近现场「多工单但未全工序投产」）。
      operationValues[op] = (moIndex === 0 || opIndex % 2 === 0)
        ? 20 + ((moSeed + opIndex * 13) % 500)
        : null
    })
    const suffix = String.fromCharCode(65 + moIndex) // A / B / C
    return {
      lineCode: line,
      // 同一线体的不同工单是不同项目/料号：避免出现「两行一模一样」。
      projectName: `项目-${line}-${suffix}`,
      productCode: `PC-${line}-${suffix}`,
      moCode: `105THZ7L26721D${String(lineIndex * 4 + moIndex + 1).padStart(2, '0')}ZB`,
      moPlanQty: 100 + (moSeed % 900),
      wipSum: 100 + ((moSeed + moIndex * 31) % 2000),
      operationValues,
    }
  })
})

/** 选中工序 WIP 弹窗的按需明细：由快照中的工序 WIP 数值确定条数，保证两处口径一致。 */
export function buildProductionProcessWipOperationDetail(
  routeId: string,
  query: Kbn05OperationDetailQuery,
): Kbn05OperationDetail | null {
  const source = DETAIL_ROWS.find((row) =>
    row.lineCode === query.lineCode && row.moCode === query.moCode && row.productCode === query.productCode)
  const operationIndex = OPERATION_COLUMNS.findIndex((operation) => operation === query.operation)
  if (!source || operationIndex < 0 || (query.opSeq != null && query.opSeq !== operationIndex + 1)) return null
  const wip = source.operationValues[query.operation] ?? 0
  const totalRows = typeof wip === 'number' && wip > 0 ? wip : 0
  const pageSize = query.export ? Math.max(1, totalRows) : Math.max(1, Math.min(Math.floor(query.size ?? 20), 100))
  const page = query.export ? 1 : Math.max(1, Math.floor(query.page ?? 1))
  const totalPages = Math.max(1, Math.ceil(totalRows / pageSize))
  const start = (page - 1) * pageSize
  const reportDate = new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Shanghai' })
  const colNum = operationIndex + 1
  const opCode = `OP${String(colNum).padStart(2, '0')}`
  const rows = Array.from({ length: Math.max(0, Math.min(pageSize, totalRows - start)) }, (_, index) => {
    const rowNumber = start + index + 1
    const minutes = 8 * 60 + Math.floor((totalRows - rowNumber) / 2)
    return {
      rowNumber,
      rcard: `MOCK-${query.moCode}-${String(rowNumber).padStart(4, '0')}`,
      dateTime: `${reportDate} ${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}:00`,
      lineCode: query.lineCode,
      itemCode: query.productCode,
      opCode,
      ssCode: query.lineCode,
      moCode: query.moCode,
      status: rowNumber % 11 === 0 ? 'FAIL' : 'PASS',
      colNum,
      shiftCode: '白班',
      repairMemo: rowNumber % 11 === 0 ? '模拟送修备注' : '',
      intervalMinutes: rowNumber === 1 ? null : 3 + (rowNumber % 9),
    }
  })
  return {
    routeId,
    lineCode: query.lineCode,
    moCode: query.moCode,
    productCode: query.productCode,
    operation: query.operation,
    opSeq: colNum,
    colNum,
    opCodes: [opCode],
    reportDate,
    shiftCode: '白班',
    page,
    pageSize,
    totalRows,
    totalPages,
    truncated: false,
    rows,
  }
}

export const PRODUCTION_PROCESS_WIP_MOCK_ROUTES = [
  { routeId: 'kbn05-LCT_MESSMT~SMT2~%E8%B4%B4%E7%89%87', factoryCode: 'LCT_MESSMT', workshopName: 'SMT2', processSection: '贴片', lineCode: '34S08' },
]

export function buildProductionProcessWipMockSnapshot(): Record<string, unknown> {
  return {
    sourceUpdatedAt: mockSourceUpdatedAt(),
    components: {
      productionProcessWip: {
        header: {
          factory: { displayName: '惠州制造三部' },
          sourceUpdatedAt: mockSourceUpdatedAt(),
        },
        operationColumns: OPERATION_COLUMNS.map((op, index) => ({
          opUnifiedName: op,
          opCode: `OP${String(index + 1).padStart(2, '0')}`,
          sortNo: index + 1,
          colNum: index + 1,
        })),
        lineStationWip: {
          titleTemplate: '{lineCode}线（{moCode}）工站WIP',
          defaultSelection: { lineCode: '34S08', moCode: '105THZ7L26721001ZB' },
          series: STATION_WIP_SERIES,
        },
        lineWipAnalysis: {
          series: LINE_WIP_ANALYSIS_SERIES,
        },
        detailTable: {
          rows: DETAIL_ROWS,
        },
      },
    },
  }
}
