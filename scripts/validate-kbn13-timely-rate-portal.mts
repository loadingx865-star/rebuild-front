import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import {
  formatHmiTimelyRate,
  mapHmiTimelyRate,
  timelyRateDayColumns,
} from '../src/api/kbn13HmiTimelyRateMapping.ts'

const board = readFileSync(
  fileURLToPath(new URL('../src/components/dashboard/TimelyRateBoard.vue', import.meta.url)),
  'utf8',
)
const referenceBoard = readFileSync(
  fileURLToPath(new URL('../src/components/dashboard/ReferenceWorkOrderBoard.vue', import.meta.url)),
  'utf8',
)
const snapshotApi = readFileSync(
  fileURLToPath(new URL('../src/api/legacyDashboardSnapshots.ts', import.meta.url)),
  'utf8',
)

function padDay(day: number): string {
  return day < 10 ? `0${day}` : String(day)
}

function dayColumnsFor(dayCount: number): string[] {
  const columns: string[] = []
  for (let day = 1; day <= dayCount; day += 1) columns.push(padDay(day))
  return columns
}

const augustDays = dayColumnsFor(31)

// 后端只给到报表日（这里刻意只下发 3 个列头），日期列必须由 month 推导出整月。
const timelyRate = {
  month: '2026-08',
  dayHeaders: ['01', '02', '03'],
  returnByLine: {
    rows: [{ key: '24F01', monthRatePct: 50, dayRatePct: [100, null, 33.333] }],
  },
  repairByProject: {
    rows: [{ key: 'M381', monthRatePct: 12.5, dayRatePct: [null, 12.5, 100] }],
    total: { key: '汇总', monthRatePct: null, dayRatePct: [50, null, 25] },
  },
}

const exit = mapHmiTimelyRate(timelyRate, 'exit')
assert.ok(exit)
assert.equal(exit.monthSummary, '8月汇总')
assert.deepEqual(exit.days, augustDays, '日期列应按当月天数推导，而不是沿用后端列头')
assert.equal(exit.rows.length, 1)

const [exitRow] = exit.rows
assert.equal(exitRow.name, '24F01')
assert.equal(exitRow.summary, '50%')
assert.equal(exitRow.days.length, exit.days.length, '日值与日期列必须等长')
assert.deepEqual(exitRow.days.slice(0, 3), ['100%', 'NA', '33.33%'])
assert.deepEqual(exitRow.days.slice(3), new Array(28).fill('NA'), '缺失日期补 NA，不得留空或错位')

const repair = mapHmiTimelyRate(timelyRate, 'repair')
assert.ok(repair)
assert.deepEqual(repair.days, augustDays)
assert.deepEqual(repair.rows.map((item) => item.name), ['M381', '汇总'])
for (const row of repair.rows) {
  assert.equal(row.days.length, repair.days.length)
}
assert.deepEqual(repair.rows[0].days.slice(0, 3), ['NA', '12.5%', '100%'])
assert.deepEqual(repair.rows[1].days.slice(0, 3), ['50%', 'NA', '25%'])

// 行名兼容：后端补「客户机型/客户项目名」字段后优先用它，老快照（只有 key）行为不变。
// 现状 key 是制造机型码、还可能是 `P15,P15X,P15P` 这类复合串（后端待补项，见 memory.md D3）。
const namedRepair = mapHmiTimelyRate(
  {
    month: '2026-08',
    repairByProject: {
      rows: [
        { key: 'P15,P15X,P15P', customerProjectName: '示例客户 15', monthRatePct: 95, dayRatePct: [100] },
        { key: 'P85', customerModel: 'M149', monthRatePct: 90, dayRatePct: [null] },
      ],
      total: { key: '汇总', monthRatePct: 92, dayRatePct: [95] },
    },
  },
  'repair',
)
assert.ok(namedRepair)
assert.deepEqual(
  namedRepair.rows.map((item) => item.name),
  ['示例客户 15', 'M149', '汇总'],
  '行名应优先取客户机型/客户项目名字段，缺字段时回退 key',
)
assert.deepEqual(namedRepair.rows.map((item) => item.summary), ['95%', '90%', '92%'])

// 多下发的日值按当月天数截断，列数与行数据都不越界。
const overflow = mapHmiTimelyRate(
  { month: '2026-08', returnByLine: { rows: [{ key: '24F01', dayRatePct: new Array(40).fill(100) }] } },
  'exit',
)
assert.ok(overflow)
assert.equal(overflow.days.length, 31)
assert.equal(overflow.rows[0].days.length, 31)
assert.equal(overflow.rows[0].days[30], '100%')

// 闰年与平年二月同样按当月天数推导。
assert.equal(timelyRateDayColumns('2028-02').length, 29)
assert.equal(timelyRateDayColumns('2027-02').length, 28)
assert.equal(timelyRateDayColumns('2026-12').length, 31)

// 月份缺失或非法时保持空态，不用示例日期补齐。
assert.equal(mapHmiTimelyRate(null, 'repair'), null)
assert.equal(mapHmiTimelyRate({ dayHeaders: ['01', '02'], returnByLine: { rows: [{ key: '24F01' }] } }, 'exit'), null)
assert.equal(
  mapHmiTimelyRate({ month: '2026-13', returnByLine: { rows: [{ key: '24F01' }] } }, 'exit'),
  null,
)
assert.deepEqual(timelyRateDayColumns(''), [])
assert.equal(formatHmiTimelyRate(null), 'NA')
assert.equal(formatHmiTimelyRate(37.36), '37.36%')

assert.doesNotMatch(board, /8月汇总|P753|B994|createDemoRows|globalWSManager/)
assert.match(board, /mapHmiTimelyRate\(props\.timelyRate, props\.mode\)/)
assert.match(board, /当前范围暂无及时率快照/)
// 2026-09-27 修复：本容器必须用**正确**的 opt-out 属性名退出全局 useDetailTableRowSnapAll
// （它读 `dataset.detailRowSnap`）。曾错写成 `data-row-snap`，导致两表被全局接管：
// 内联 height/maxHeight 被改写 + 滚动结束后强制吸附，与组件自己的行高互相触发。
assert.match(board, /data-detail-row-snap="managed"/)
assert.doesNotMatch(board, /data-row-snap=/)
// 表头高度是固定契约，不再把测量值（且是屏幕像素）写回 CSS 变量（在 scale 画布上会塔陷到 12~16px）。
assert.match(board, /const TIMELY_RATE_HEADER_HEIGHT = 34\b/)
assert.doesNotMatch(board, /--timely-rate-header-height', `\$\{headerHeight\}/)
assert.doesNotMatch(board, /getBoundingClientRect\(\)\s*\.height\s*:/)
assert.match(board, /wrapper\.clientHeight - TIMELY_RATE_HEADER_HEIGHT/)
assert.match(referenceBoard, /timelyRateLinkQuery/)
assert.match(referenceBoard, /query:\s*timelyRateLinkQuery/)
// 及时率与 C# 一致按选中车间取矩阵：逐车间块优先，缺省回退路由级。
assert.match(
  snapshotApi,
  /const timelyRate = selectHmiTimelyRate\(componentPayload, query\) \?\? componentPayload\.timelyRate \?\? null/,
)

console.log('KBN-13 timely-rate snapshot mapping and route propagation contract passed')
