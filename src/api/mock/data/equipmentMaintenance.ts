/**
 * KBN-09 设备保养看板（EQUIPMENT_MAINTENANCE）Mock 数据。
 *
 * 快照契约：`components.dayWeekStatus.lines[].processes[]`（日/周）或
 * `components.mqyStatus.lines[].processes[]`（月季年），映射走生产代码
 * `mapEquipmentMaintenanceLineRows`。
 */

const ORG = {
  routeId: 'KBN09_HZ_MD3-day',
} as const

const LINE_CODES = Array.from({ length: 22 }, (_, index) => `23S${String(index + 3).padStart(2, '0')}`)

const EQUIPMENT_NAMES = [
  '贴片机01', '贴片机02', '贴片机03', '回流炉01', 'AOI01', 'SPI01', '印刷机01',
  '贴片机04', '贴片机05', '回流炉02', 'AOI02', 'SPI02', '印刷机02', '贴片机06', '贴片机07',
]

/** 40 台设备，确保单元格铺满整行（验证靠右悬浮框夹取）。 */
const EQUIPMENT_GRID = Array.from({ length: 40 }, (_, index) => {
  const base = EQUIPMENT_NAMES[index % EQUIPMENT_NAMES.length]
  const round = Math.floor(index / EQUIPMENT_NAMES.length)
  return round === 0 ? base : `${base.replace(/\d+$/, (m) => m)}-${round + 1}`
})

const STATUSES = ['pending', 'inspectionOk', 'inspectionNg', 'auditOk', 'auditNg']

function hash(value: string): number {
  return [...value].reduce((acc, char) => (acc * 31 + char.charCodeAt(0)) >>> 0, 23)
}

function mockSourceUpdatedAt(): string {
  const now = new Date()
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}T${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}+08:00`
}

export const EQUIPMENT_MAINTENANCE_MOCK_ROUTES = [
  { routeId: 'KBN09_HZ_MD3-day', factoryCode: 'HZ', bigsscode: '6', displayName: '惠州SMT', departmentName: '惠州SMT' },
  { routeId: 'KBN09_HZ_MD3-week', factoryCode: 'HZ', bigsscode: '6', displayName: '惠州SMT', departmentName: '惠州SMT' },
  { routeId: 'KBN09_HZ_MD3-mqy', factoryCode: 'HZ', bigsscode: '6', displayName: '惠州SMT', departmentName: '惠州SMT' },
]

/** 构造 EQUIPMENT_MAINTENANCE 快照（day/week 走 dayWeekStatus）。 */
export function buildEquipmentMaintenanceMockSnapshot(): Record<string, unknown> {
  const lines = LINE_CODES.map((lineCode) => ({
    sscode: lineCode,
    processes: EQUIPMENT_GRID.map((name, index) => {
      const seed = hash(`${lineCode}:${name}`)
      return {
        processIndex: index + 1,
        processName: `${name}（型号M${100 + (seed % 900)}/编号EQ-${seed % 10000}）`,
        status: STATUSES[seed % STATUSES.length],
      }
    }),
  }))
  return {
    sourceUpdatedAt: mockSourceUpdatedAt(),
    components: {
      dayWeekStatus: {
        lines,
        sourceUpdatedAt: mockSourceUpdatedAt(),
      },
      mqyStatus: { lines: [] },
    },
  }
}
