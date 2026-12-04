/** KBN-06 零缺陷看板 mock。 */
const UPDATED_AT = '2026-09-29T14:30:00+08:00'
const BUCKETS = Array.from({ length: 12 }, (_, index) => ({
  // 与真实接口一致，startTime 使用 HHmm；保持原生 10 分钟时段。
  startTime: (8 + Math.floor(index / 6)) * 100 + (index * 10) % 60,
  displayColumn: `${String(8 + Math.floor(index / 6)).padStart(2, '0')}:${String((index * 10) % 60).padStart(2, '0')}`,
}))
// 覆盖三位数低值错位、两位数常规柱顶、99/100 边界及相等值。
const INPUT_OUTPUT_SAMPLES = [
  [258, 267],
  [248, 242],
  [234, 269],
  [242, 244],
  [237, 235],
  [239, 250],
  [60, 95],
  [98, 99],
  [99, 100],
  [100, 99],
  [180, 180],
  [7, 9],
] as const
type Quantity = number | null

// 按 08:00–09:50 顺序覆盖：低于下限、等于下限、区间内、等于上限、
// 高于上限、单个 0、全零列、空值列、维护=1、维护=2、边界、最新时段全零。
// 节拍阈值为 20 / 35；不良阈值为 2 / 5 / 10。
const beatSamples: Array<{ opcode: string; values: Quantity[] }> = [
  { opcode: '贴片机01', values: [19, 20, 28, 35, 36, 0, 0, null, 28, 19, 35, 0] },
  { opcode: 'AOI01', values: [36, 35, 20, 19, 28, 28, 0, 0, 0, 36, 20, 0] },
  // 整行良品合计=0：普通时段深灰；整列全零时段灰色；维护时段透明。
  { opcode: 'SPI01', values: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { opcode: '回流炉01', values: [28, 19, 36, 20, 35, 36, 0, 0, 35, 28, 19, 0] },
]
const dtSamples = [2, 0, -1, null, 4, 0, 2, 0, 3, 1, 0, 2] as const
const defectSamples = [1, 0, 3, null, 8, 2, 1, 0, 4, 1, 5, 11] as const

const cells = (values: readonly Quantity[]) => BUCKETS.map((bucket, index) => ({
  displayColumn: bucket.displayColumn,
  passNum: values[index],
  goodQty: values[index],
  // 维护标记仅等于 1 时透明；2 必须继续正常判色。
  maintainTime: index === 8 ? 1 : index === 9 ? 2 : 0,
}))
export const ZERO_DEFECT_MOCK_ROUTES = [{ routeId: 'MOCK_ZERO_DEFECT_HZ_24S04_DAY', factoryCode: 'LCT_MESSMT', bigsscode: 'LCT_MESSMT', department: '惠州-制造-制造三部【二期】', segcode: 'SMT', sscode: '24S04', shiftCode: 'DAY' }]
export function buildZeroDefectMockSnapshot(): Record<string, unknown> {
  return { sourceUpdatedAt: UPDATED_AT, components: { summary: {
    overview: { project: '演示项目A', itemCode: 'ITEM-DEMO-001', mocode: 'MOCK-WO-001', sscode: '24S04', totalInput: 860, totalOutput: 520, mustInput: 900, mustOutput: 560, achievementRatePercent: 96, standCycleTime: 12, lineUph: 320, upphValue: 300, workHours: 8, manCountDirect: 18, stdOutput: 350, sourceUpdatedAt: UPDATED_AT },
    hourlyChart: BUCKETS.map((bucket, index) => ({ bucket: bucket.displayColumn, inputQty: INPUT_OUTPUT_SAMPLES[index][0], outputQty: INPUT_OUTPUT_SAMPLES[index][1] })),
    ttMetrics: { timeBuckets: BUCKETS, thresholds: { upph: 30, min: 20, max: 35, large: 45, maxcount: 1 }, summary: { avge: '96%', sumFty: '98%', ngqty: 4, sumok: 860, lxok: 820, dtmax: '2%', cqy: '1%', sumdt: 1 }, moList: [{ mocode: 'MOCK-WO-001', project: '演示项目A', itemCode: 'ITEM-DEMO-001' }], ttProcesses: beatSamples.map(({ opcode, values }) => ({ opcode, cells: cells(values) })),
      dtProcesses: [
        { opcode: '贴片机01', monitorDevice: '设备演示01', cells: cells(dtSamples), lossQty: dtSamples.reduce<number>((sum, value) => sum + (value ?? 0), 0), dtPercent: '2%' },
      ],
      fpyProcesses: [
        { opcode: 'AOI01', cells: cells(defectSamples), defectQty: defectSamples.reduce<number>((sum, value) => sum + (value ?? 0), 0), ftyPercent: '98%' },
        { opcode: 'AOI02', cells: cells([2, 5, 10, 0, 1, 3, 8, null, 0, 11, 10, 0]), defectQty: 50, ftyPercent: '97%' },
      ], },
  } } }
}
