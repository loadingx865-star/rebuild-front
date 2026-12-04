/**
 * KBN-02「在制工单查询看板」状态口径回归门禁。
 *
 * 背景（0929 → 0930 用户三次报障「数据对不上」）：环形图中心「正常 N」、三张卡片、
 * 明细表徽标、右上柱状图四者曾经各算各的。现在：
 *   第一张「在制工单数」卡 = 当前筛选下全部工单数 + 全部投入合计；
 *   预警/超期卡 = 对应徽标行的子集；
 *   环形图仍按三档互补（正常 + 预警 + 超期 = 行数）。
 *
 * ⚠️ 惠州/南昌的判定式不同（预警区间、标准未维护的边界），且**不要**改回旧①那种
 *    「在制 = 已执行 <= 标准（含预警行）」的重叠口径 —— 那会让三档之和大于行数。
 *
 * 运行：npm run test:kbn02-status-matrix
 */
import assert from 'node:assert/strict'
import {
  buildWorkOrderStatusMatrix,
  resolveRowStatusFlags,
  resolveWorkOrderStatusFlags,
  workOrderDisplayStatus,
} from '../src/api/kbn02WorkOrderStatusFlags.ts'

/**
 * 惠州 fixture 12 行，逐字取自 `scripts/acceptance/r65-visual-fixture.mjs` 的 woRows
 * （field: mocode, plan, input, mesComplete, elapsedHours, standardTime）。
 * 刻意覆盖 生产中 / 预警(48~60h) / 超期(>标准) 三档，且含 3 行「既是预警又是在制」。
 */
const fixture: Array<[string, number, number, number, number, number]> = [
  ['MO-2026-1001', 3000, 2500, 2300, 30, 48],
  ['MO-2026-1002', 3000, 2400, 2180, 52, 60],
  ['MO-2026-1003', 1800, 1760, 1600, 64, 60],
  ['MO-2026-1004', 2600, 2320, 2100, 40, 72],
  ['MO-2026-1005', 3000, 2820, 2620, 58, 72],
  ['MO-2026-1006', 3200, 3120, 2984, 46, 72],
  ['MO-2026-1007', 3200, 3300, 3200, 78, 72],
  ['MO-2026-1008', 3600, 3700, 3300, 82, 72],
  ['MO-2026-1009', 3600, 3400, 3200, 36, 60],
  ['MO-2026-1010', 3600, 3520, 3300, 54, 60],
  ['MO-2026-1011', 4200, 4100, 3900, 68, 60],
  ['MO-2026-1012', 4200, 2600, 2400, 22, 72],
]

/** 惠州 C# 口径：投入数=MOINPUTQTY、未投入=MOPLANQTY-MOINPUTQTY、WIP=投入-OUTPUT_QTY。 */
const rows = fixture.map(([orderNo, planQty, sourceInput, outputQty, elapsedHours, standardHours]) => {
  const inputQty = sourceInput
  const flags = resolveWorkOrderStatusFlags({ elapsedHours, standardHours, earlyWarningHours: 48, nanchang: false })
  return {
    orderNo,
    status: workOrderDisplayStatus(flags, '生产中'),
    ...flags,
    planQty,
    inputQty,
    notInputQty: planQty - inputQty,
    wip: inputQty - outputQty,
  }
})

/* ① 环形图口径（与 legacyDashboardSnapshots.ts summary → kpiData 完全同源） */
const kpi = {
  inProgressCount: rows.filter((row) => row.inProgress).length,
  warningCount: rows.filter((row) => row.warning).length,
  overdueCount: rows.filter((row) => row.overdue).length,
}
assert.equal(kpi.inProgressCount, 5, `环形图正常数应为 5，实际 ${kpi.inProgressCount}`)
assert.equal(kpi.warningCount, 3)
assert.equal(kpi.overdueCount, 4)
/* 三档互补：合计 = 行数（这是用户 0930 #3「数据不一致」的根因所在） */
assert.equal(
  kpi.inProgressCount + kpi.warningCount + kpi.overdueCount,
  rows.length,
  '在制+预警+超期必须等于工单行数',
)
for (const row of rows) {
  assert.equal(
    [row.inProgress, row.warning, row.overdue].filter(Boolean).length,
    1,
    `每一行必须且只能属于一档：${row.orderNo} ${row.executedHours}/${row.standardHours}`,
  )
}

/* ② 第一张卡展示全部工单；预警/超期卡仍与环形图逐档相等 */
const matrix = buildWorkOrderStatusMatrix(rows)
const groupOf = (key: 'normal' | 'warning' | 'overdue') => {
  const group = matrix.find((item) => item.key === key)
  assert.ok(group, `缺少分组 ${key}`)
  return group
}
assert.equal(matrix.length, 3)
assert.deepEqual(
  [groupOf('normal').count, groupOf('warning').count, groupOf('overdue').count],
  [rows.length, kpi.warningCount, kpi.overdueCount],
  '在制工单数卡 = 全部工单；预警/超期卡 = 环形图对应分段',
)

/* ③ 卡片度量 = 对应档位的逐行求和（与明细表同口径） */
const metricOf = (key: 'normal' | 'warning' | 'overdue', label: string) => {
  const metric = groupOf(key).metrics.find((item) => item.label === label)
  assert.ok(metric, `缺少指标 ${key}/${label}`)
  return metric.value
}
const sumIf = (predicate: (row: (typeof rows)[number]) => boolean, pick: (row: (typeof rows)[number]) => number) =>
  rows.reduce((total, row) => total + (predicate(row) ? pick(row) : 0), 0)
assert.equal(metricOf('normal', '投入'), sumIf(() => true, (row) => row.inputQty))
assert.equal(metricOf('warning', '投入'), sumIf((row) => row.warning, (row) => row.inputQty))
assert.equal(metricOf('warning', '计划'), sumIf((row) => row.warning, (row) => row.planQty))
assert.equal(metricOf('warning', '未投入'), sumIf((row) => row.warning, (row) => row.notInputQty))
assert.equal(metricOf('warning', 'WIP'), sumIf((row) => row.warning, (row) => row.wip))
assert.equal(metricOf('overdue', '投入'), sumIf((row) => row.overdue, (row) => row.inputQty))
assert.equal(metricOf('overdue', '计划'), sumIf((row) => row.overdue, (row) => row.planQty))
assert.deepEqual(groupOf('normal').metrics.map((metric) => metric.label), ['投入'], '在制卡只展示投入（对齐原型）')

/* ④ 徽标（明细表工单状态）与卡片必须逐行一致 */
const badgeCounts = rows.reduce<Record<string, number>>((acc, row) => {
  acc[row.status] = (acc[row.status] ?? 0) + 1
  return acc
}, {})
assert.equal(badgeCounts['预警'] ?? 0, kpi.warningCount, '明细表「预警」徽标行数 = 预警卡计数')
assert.equal(badgeCounts['超期'] ?? 0, kpi.overdueCount, '明细表「超期」徽标行数 = 超期卡计数')
assert.equal(badgeCounts['生产中'] ?? 0, kpi.inProgressCount, '明细表「生产中」徽标行数 = 环形图正常数')
assert.equal(groupOf('normal').count, rows.length, '在制工单数卡 = 全部工单数')

/* ⑤ 单工单场景：52h / 标准 60h → 只属于「预警」一档 */
const single = rows.find((row) => row.orderNo === 'MO-2026-1002')
assert.ok(single)
assert.deepEqual(
  [single.inProgress, single.warning, single.overdue],
  [false, true, false],
  '未超期且落在 48~60h 的工单属于「预警」单档',
)
assert.equal(single.status, '预警')
const singleMatrix = buildWorkOrderStatusMatrix([single])
assert.equal(singleMatrix.find((item) => item.key === 'warning')?.count, 1)
assert.equal(singleMatrix.find((item) => item.key === 'warning')?.metrics[1].value, 2400, '预警 投入必须等于该工单投入数')
assert.equal(singleMatrix.find((item) => item.key === 'normal')?.count, 1, '在制工单数卡包含全部工单')
assert.equal(singleMatrix.find((item) => item.key === 'normal')?.metrics[0].value, 2400, '在制工单数卡投入 = 全部工单投入')

/* ⑥ 边界：标准执行时长未维护（0）→ 在制，且不算超期 */
const unmaintained = resolveWorkOrderStatusFlags({ elapsedHours: 70, standardHours: 0, nanchang: false })
assert.deepEqual(unmaintained, { inProgress: true, warning: false, overdue: false })

/* ⑦ 南昌口径（旧④：预警 = earlyWarningHours ~ 标准；在制 = 低于预警时间） */
assert.deepEqual(
  resolveWorkOrderStatusFlags({ elapsedHours: 50, standardHours: 72, earlyWarningHours: 48, nanchang: true }),
  { inProgress: false, warning: true, overdue: false },
)
assert.deepEqual(
  resolveWorkOrderStatusFlags({ elapsedHours: 30, standardHours: 72, earlyWarningHours: 48, nanchang: true }),
  { inProgress: true, warning: false, overdue: false },
)
assert.deepEqual(
  resolveWorkOrderStatusFlags({ elapsedHours: 80, standardHours: 72, earlyWarningHours: 48, nanchang: true }),
  { inProgress: false, warning: false, overdue: true },
)

/* ⑨ 同一工单出现两行（南昌 UNION ALL 重叠支）时，卡片只计一次 */
const duplicated = buildWorkOrderStatusMatrix([
  { orderNo: 'MO-DUP', status: '超期', planQty: 1000, inputQty: 900, notInputQty: 100, wip: 100 },
  { orderNo: 'MO-DUP', status: '超期', planQty: 1000, inputQty: 900, notInputQty: 100, wip: 100 },
])
assert.deepEqual(
  duplicated.map((item) => `${item.count}|${item.metrics.map((metric) => metric.value).join('/')}`),
  ['1|900', '0|0/0/0/0', '1|1000/900/100/100'],
  '同一工单重复行只计一次（在制卡 1 单 / 投入 900；超期 1 单）',
)

/* ⑧ 旧负载（只有排他 status，无标记）回退行为与修复前一致 */
assert.deepEqual(resolveRowStatusFlags({ status: '生产中' }), { inProgress: true, warning: false, overdue: false })
assert.deepEqual(resolveRowStatusFlags({ status: '预警' }), { inProgress: false, warning: true, overdue: false })
assert.deepEqual(resolveRowStatusFlags({ status: '超期' }), { inProgress: false, warning: false, overdue: true })
assert.deepEqual(
  buildWorkOrderStatusMatrix([{ status: '生产中' }, { status: '预警' }, { status: '超期' }]).map((item) => item.count),
  [3, 1, 1],
  '在制卡 = 全部工单，预警/超期仍按徽标统计',
)

console.log('✓ KBN-02 在制工单状态口径（全部工单卡 / 预警超期子集 / 投入合计）回归通过')
