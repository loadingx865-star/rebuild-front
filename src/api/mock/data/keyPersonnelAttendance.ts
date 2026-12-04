/**
 * KBN-08 关键岗位人员看板（KEY_POSITION_ATTENDANCE / key_personnel_attendance）Mock 数据。
 *
 * 快照契约：`components.lineAttendance.lines[]`（lineCode/requiredHeadcount/actualHeadcount/
 * headcountGap/attendanceRate/processSection）+ `scope`，映射走生产代码
 * `fetchKeyPersonnelAttendanceSnapshot` / `mapKeyPersonnelAttendanceLines`。
 *
 * 20 条线体（>16 触发 R33 dataZoom），12 满勤 + 7 缺勤 + 1 富余，覆盖 R31/R32。
 */

const ORG = {
  routeId: 'KBN08_HZ_SMT',
  factoryCode: 'LCT_MESSMT',
  mfgDeptName: '制造三部',
  sourceSystemCode: 'MES_ORACLE_HZ_SMT',
} as const

/** 20 条线体：前 12 满勤（差 0）、中 7 缺勤（差 -1..-3）、末 1 富余（差 +1）。 */
const LINE_CODES = Array.from({ length: 20 }, (_, index) => `23F${String(index + 1).padStart(2, '0')}`)

const LINES = LINE_CODES.map((lineName, index) => {
  const required = 12 + (index % 4) // 12~15
  let difference = 0
  if (index >= 12 && index < 19) difference = -(1 + (index % 3)) // 缺勤 1~3
  if (index === 19) difference = 1 // 富余
  const actual = required + difference
  const attendanceRate = required > 0 ? Number(((actual / required) * 100).toFixed(1)) : 0
  return {
    lineCode: lineName,
    requiredHeadcount: required,
    actualHeadcount: actual,
    headcountGap: difference,
    attendanceRate,
    processSection: '关键岗位',
  }
})

function mockSourceUpdatedAt(): string {
  const now = new Date()
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}T${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}+08:00`
}

/** `/v1/dashboards/KEY_POSITION_ATTENDANCE/routes` 路由目录。 */
export const KEY_PERSONNEL_MOCK_ROUTES = [
  { routeId: ORG.routeId, factoryCode: ORG.factoryCode, mfgDeptName: ORG.mfgDeptName, sourceSystemCode: ORG.sourceSystemCode, businessDateInt: 20260926 },
]

/** 构造 KEY_POSITION_ATTENDANCE 快照。 */
export function buildKeyPersonnelMockSnapshot(): Record<string, unknown> {
  return {
    sourceUpdatedAt: mockSourceUpdatedAt(),
    components: {
      lineAttendance: {
        scope: { mfgDeptName: ORG.mfgDeptName, bigsscode: ORG.factoryCode },
        lines: LINES,
      },
    },
  }
}
