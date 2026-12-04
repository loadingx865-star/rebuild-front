/**
 * KBN-04 SMT扣料看板（SMT_MATERIAL_DEDUCTION）Mock 数据。
 *
 * 快照契约：`components.materialDeduction`（items/warningMessages/stopLineWarnings），
 * 映射走生产代码 `mapMaterialDeduction`。
 */

const ORGANIZATIONS = [{
  base: '惠州',
  routeId: 'KBN04_HZ_SMT_23S03_A',
  factoryCode: 'LCT_MESSMT',
  manufacturingDept: '制造三部',
  lineCode: '23S03',
  workOrderNo: '105THZ3L26510001ZB',
  track: '轨道A',
}, {
  base: '南昌',
  routeId: 'KBN04_NC_SMT_N4SMT12_A',
  factoryCode: 'LCT_MESNCSMT',
  manufacturingDept: '南昌-SMT',
  lineCode: 'N4SMT12',
  workOrderNo: 'MO-NC-SMT-001',
  track: '轨道A',
}] as const

function hash(value: string): number {
  return [...value].reduce((acc, char) => (acc * 31 + char.charCodeAt(0)) >>> 0, 19)
}

/** 保留原有 20 个站位，另加 4 条长编号样例；按剩余时间排序后均在首屏。 */
const ITEMS = [...Array.from({ length: 20 }, (_, index) => {
  const station = `${String(1 + Math.floor(index / 2)).padStart(2, '0')}-${String(1 + (index % 2) * 8).padStart(2, '0')}`
  const seed = hash(station)
  const remaining = 50 + (seed % 900)
  const remainingTime = index === 0 ? 12 : index === 1 ? 15 : 20 + (seed % 200)
  return {
    machinestationcode: station,
    reelno: `REEL-${String(100000 + seed % 90000)}`,
    reelnoLeftCount: remaining,
    nextReelnoCount: 500 + (seed % 2000),
    timeRemaining: remainingTime,
    nextreelno: `REEL-${String(200000 + seed % 90000)}`,
    rowColor: remaining <= 100 ? 'RED' : remaining <= 300 ? 'YELLOW' : null,
  }
}), ...[32, 33, 40, 48].map((length, index) => ({
  machinestationcode: `${11 + Math.floor(index / 2)}-${index % 2 === 0 ? '01' : '09'}`,
  // 两列分别覆盖刚好 32 位及超过 32 位；用字符串保留下一料卷编号的前导零。
  reelno: '1234567890'.repeat(5).slice(0, length),
  reelnoLeftCount: 800 + index * 100,
  nextReelnoCount: 1600 + index * 100,
  timeRemaining: 16 + index,
  nextreelno: '0987654321'.repeat(5).slice(0, length),
  rowColor: null,
}))]

function mockSourceUpdatedAt(): string {
  const now = new Date()
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}T${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}+08:00`
}

export const MATERIAL_DEDUCTION_MOCK_ROUTES = ORGANIZATIONS.map((org) => ({
  routeId: org.routeId,
  factoryCode: org.base,
  bigsscode: org.factoryCode,
  sscode: org.lineCode,
  lineCode: org.lineCode,
  track: org.track,
  paramAlias: 'TRACK_A_WARN90',
}))

/** 构造 SMT_MATERIAL_DEDUCTION 快照。 */
export function buildMaterialDeductionMockSnapshot(routeId?: string): Record<string, unknown> {
  const org = ORGANIZATIONS.find((item) => item.routeId === routeId) ?? ORGANIZATIONS[0]
  return {
    sourceUpdatedAt: mockSourceUpdatedAt(),
    components: {
      materialDeduction: {
        manufacturingDept: org.manufacturingDept,
        moCode: org.workOrderNo,
        track: org.track,
        reviewStationRange: '01-01 至 12-09',
        items: ITEMS,
        // 一般告警（主列表）
        warningMessages: [
          { message: '请测试回流炉炉温', level: 'YELLOW' },
          { message: '以下站位料卷十分钟内未进行复核 01-01,01-09', level: 'YELLOW' },
          { message: '以下站位料卷十分钟内未进行复核 01-01,01-09', level: 'YELLOW' },
          { message: '以下站位料卷十分钟内未进行复核 01-01,01-09', level: 'YELLOW' },
          { message: '以下站位料卷十分钟内未进行复核 01-01,01-09', level: 'YELLOW' },
          { message: '以下站位料卷十分钟内未进行复核 01-01,01-09', level: 'YELLOW' },
          { message: '待复核的站位：01-01', level: 'RED' },
        ],
        // #2：停线预警（独立区域）
        stopLineWarnings: [
          { message: '停线原因：01-01 料卷余量不足，请立即换料', level: 'RED' },
          { message: '停线原因：轨道A 缺料待补充', level: 'RED' },
        ],
      },
    },
  }
}
