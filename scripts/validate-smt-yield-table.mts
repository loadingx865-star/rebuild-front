/**
 * 契约测试：A8「FPY/PY 明细」（线体看板「主要工站产能达成」下方表格）
 *   · 着色：实际 < 目标 → 红；**高于/等于目标不color**；无值不着色；不得透出静态兜底底色
 *   · 排序（0929 用户改判，覆盖 0928 的「缺口降序」）：按工序号固定顺序（`SMT_STATION_DISPLAY_ORDER`），
 *     表外工位保持接口返回顺序、稳定排在最后（`sortYieldRowsByStationOrder()`）。
 *     `sortYieldRowsByGapDesc()` 作为 0928 口径的纯函数仍保留并单测。
 *   · **表格列序（2026-09-29 客户新口径，本文件同时覆盖）**：A8 表格按
 *     「PY 实际值 − 目标值」升序（`sortYieldRowsByPyGapAsc()`）；主要工站产能图仍按工序号顺序。
 *
 * 依据（用户原话）：
 *   2026-09-23 #10/#22 与 2026-09-28：「按（FPY/PY 目标值 − 实际值）差值大小降序」
 *   2026-09-29 0929 #5：「工序表的工序名按照工序号顺序显示」（用户裁定以此为准）
 *   2026-09-29：「主要工站产能达成下方的表格：按照 PY 实际值 − 目标值，最小的靠前排序」
 *
 * 运行：`npm run test:smt-yield-table`
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'
import postcss from 'postcss'
import { parse as parseSfc } from 'vue/compiler-sfc'
import {
  compareYieldGapDesc,
  resolveYieldCellTone,
  sortYieldRowsByGapDesc,
  sortYieldRowsByPyGapAsc,
  sortYieldRowsByStationOrder,
  sortYieldRowsByOperationSequence,
  sortYieldRowsByCapacityOrder,
  yieldActualMinusTarget,
  yieldGapOf,
} from '../src/features/smt-production/yieldTable.ts'
import { smtLineBoardStaticTables } from '../src/config/dashboards/smt_production_achievement.ts'
import { SMT_STATION_DISPLAY_ORDER } from '../src/config/smtStationDisplayOrder.ts'

// Resolve Vue's own compiler dependency under pnpm without adding a project dependency.
const { baseParse } = createRequire(import.meta.resolve('vue'))('@vue/compiler-dom')

const results: Array<{ name: string; ok: boolean; message?: string }> = []

function test(name: string, fn: () => void): void {
  try {
    fn()
    results.push({ name, ok: true })
  } catch (error) {
    results.push({ name, ok: false, message: error instanceof Error ? error.message : String(error) })
  }
}

const rendererSource = readFileSync(
  fileURLToPath(new URL('../src/features/smt-production/ProductionDashboardRenderer.vue', import.meta.url)),
  'utf8',
)
const scrollComposableSource = readFileSync(
  fileURLToPath(new URL('../src/features/smt-production/useHorizontalScroll.ts', import.meta.url)),
  'utf8',
)

const tone = (value: unknown, target: unknown) =>
  resolveYieldCellTone({ value, target, usingFallbackValue: false })

test('接口工序序号排序稳定、无序号排最后且不修改源数组', () => {
  const rows = [
    { station: '无序号一' }, { station: '后工序', opSequence: 20 },
    { station: '前工序一', opSequence: 10 }, { station: '前工序二', opSequence: 10 },
    { station: '无序号二', opSequence: null }, { station: '无效序号', opSequence: Number.NaN },
  ]
  const before = [...rows]
  assert.deepEqual(sortYieldRowsByOperationSequence(rows).map(row => row.station),
    ['前工序一', '前工序二', '后工序', '无序号一', '无序号二', '无效序号'])
  assert.deepEqual(rows, before)
})

test('工序序号不完整时按 C# list3 产能顺序回退（23S02 A02 场景）', () => {
  // A02 的路线 XM_KB_SMT3_NOBOX 只定义 SVI=30，其余良率工序没有 opSequence。
  const rows = [
    { station: 'SVI', opcode: 'SVI', opSequence: 30 },
    { station: 'SPI_A', opcode: 'SPI_A', opSequence: null },
    { station: 'AOI1_A', opcode: 'AOI1_A', opSequence: null },
    { station: 'AOI2_A', opcode: 'AOI2_A', opSequence: null },
    { station: 'SPI_B', opcode: 'SPI_B', opSequence: null },
    { station: 'AOI1_B', opcode: 'AOI1_B', opSequence: null },
  ]
  const capacityRows = ['SPI_A', 'AOI1_A', 'AOI2_A', 'SPI_B', 'AOI1_B', 'SVI']
    .map(opcode => ({ opcode }))
  const before = [...rows]
  assert.deepEqual(sortYieldRowsByCapacityOrder(rows, capacityRows)?.map(row => row.station),
    ['SPI_A', 'AOI1_A', 'AOI2_A', 'SPI_B', 'AOI1_B', 'SVI'])
  assert.deepEqual(rows, before)
  // 无任何可对齐的工序列 → 由调用方继续回退静态工站顺序
  assert.equal(sortYieldRowsByCapacityOrder(rows, []), null)
  assert.equal(sortYieldRowsByCapacityOrder([{ station: 'X', opcode: 'X' }], capacityRows), null)
  // 产能表外工位稳定排在最后，不丢行
  assert.deepEqual(
    sortYieldRowsByCapacityOrder([...rows, { station: 'OTHER', opcode: 'OTHER' }], capacityRows)
      ?.map(row => row.station),
    ['SPI_A', 'AOI1_A', 'AOI2_A', 'SPI_B', 'AOI1_B', 'SVI', 'OTHER'],
  )
})

/* ────────────────────────── A. 着色规则 ────────────────────────── */

test('A1 实际 < 目标 → 红（bad）', () => {
  assert.equal(tone(98.7, 99.1), 'bad')
  assert.equal(tone(99.48, 99.92), 'bad')
  assert.equal(tone(0, 97), 'bad')
})

test('A2 实际 == 目标 → 不变色（用户明确要求）', () => {
  assert.equal(tone(100, 100), undefined)
  assert.equal(tone(99.1, 99.1), undefined)
})

test('A3 实际 > 目标 → 不变色', () => {
  assert.equal(tone(99.49, 98.12), undefined)
  assert.equal(tone(100.08, 99.5), undefined)
  // 目标为 0（该工站未配目标）时，任何非负实际值都不应变色
  assert.equal(tone(100, 0), undefined)
})

test('A4 任一侧无有效数值 → 不变色（「—」不得变红）', () => {
  for (const value of [undefined, null, Number.NaN, '97.92', {}]) {
    assert.equal(tone(value, 99), undefined, `value=${JSON.stringify(value)}`)
  }
  for (const target of [undefined, null, Number.NaN, '99.1']) {
    assert.equal(tone(98.7, target), undefined, `target=${JSON.stringify(target)}`)
  }
  assert.equal(tone(undefined, undefined), undefined)
})

test('A5 正在显示静态兜底值时，才允许使用兜底色', () => {
  assert.equal(
    resolveYieldCellTone({ value: undefined, target: undefined, usingFallbackValue: true, fallbackTone: 'bad' }),
    'bad',
  )
  assert.equal(
    resolveYieldCellTone({ value: undefined, target: undefined, usingFallbackValue: true, fallbackTone: undefined }),
    undefined,
  )
})

test('A6 回归：不显示兜底值时，兜底色必须被忽略（本次修复的核心）', () => {
  // 真实反例 22F03：FPY 99.49%（目标 98.12%）与 PY 100.1%（目标 99.50%）曾因
  // 「: fallbackCell?.tone」按**下标**命中静态表而被迫染红。
  assert.equal(
    resolveYieldCellTone({ value: 99.49, target: 98.12, usingFallbackValue: false, fallbackTone: 'bad' }),
    undefined,
  )
  assert.equal(
    resolveYieldCellTone({ value: 100.08, target: 99.5, usingFallbackValue: false, fallbackTone: 'bad' }),
    undefined,
  )
  // 真实反例 22C22：该线无良率数据，单元格显示「—」，却曾有 3 格是红的。
  assert.equal(
    resolveYieldCellTone({ value: undefined, target: undefined, usingFallbackValue: false, fallbackTone: 'bad' }),
    undefined,
  )
})

/* ────────────────────────── B. 排序规则 ────────────────────────── */

const ROW_22F03 = [
  { station: 'FAI', fpyTarget: 0, fpy: 100, pyTarget: 100, finalYield: 100 },
  { station: 'IDLE', fpyTarget: 99.1, fpy: 98.7, pyTarget: 99.92, finalYield: 99.48 },
  { station: 'COSMETIC1', fpyTarget: 0, fpy: 100, pyTarget: 99.5, finalYield: 100.08 },
  { station: 'ANT', fpyTarget: 98.12, fpy: 99.49, pyTarget: 99.93, finalYield: 99.58 },
]

test('B1 FPY 差值降序（真实样例 22F03 → IDLE, ANT, FAI, COSMETIC1）', () => {
  const sorted = sortYieldRowsByGapDesc(ROW_22F03)
  assert.deepEqual(sorted.map((row) => row.station), ['IDLE', 'ANT', 'FAI', 'COSMETIC1'])
  // 差值本身也必须是降序（0.4 > −1.37 > −100）
  const gaps = sorted.map((row) => yieldGapOf(row.fpyTarget, row.fpy) as number)
  for (let index = 1; index < gaps.length; index += 1) {
    assert.ok(gaps[index - 1] >= gaps[index], `差值未降序：${gaps.join(' , ')}`)
  }
})

test('B2 FPY 差值并列时，用 PY 差值分先后', () => {
  const rows = [
    { station: 'A', fpyTarget: 100, fpy: 99, pyTarget: 100, finalYield: 99.9 }, // FPY 差 1，PY 差 0.1
    { station: 'B', fpyTarget: 100, fpy: 99, pyTarget: 100, finalYield: 95 }, // FPY 差 1，PY 差 5
  ]
  assert.deepEqual(sortYieldRowsByGapDesc(rows).map((row) => row.station), ['B', 'A'])
})

test('B3 无有效数值的工位排最后；并列时保持接口返回顺序（稳定）', () => {
  const rows = [
    { station: 'NO_VALUE', fpyTarget: null, fpy: null, pyTarget: null, finalYield: null },
    { station: 'GAP_2', fpyTarget: 100, fpy: 98, pyTarget: 100, finalYield: 99 },
    { station: 'GAP_5', fpyTarget: 100, fpy: 95, pyTarget: 100, finalYield: 99 },
    { station: 'GAP_2_B', fpyTarget: 100, fpy: 98, pyTarget: 100, finalYield: 99 },
    { station: 'NAN', fpyTarget: Number.NaN, fpy: Number.NaN, pyTarget: 100, finalYield: 99 },
  ]
  // NAN 行的 FPY 取不到数值（与 NO_VALUE 并列到末位），但它**还有有效的 PY 差值（1）**，
  // 按「PY 作次级键」的口径应排在「全部无值」的 NO_VALUE 之前。
  assert.deepEqual(
    sortYieldRowsByGapDesc(rows).map((row) => row.station),
    ['GAP_5', 'GAP_2', 'GAP_2_B', 'NAN', 'NO_VALUE'],
  )
})

test('B4 不修改入参数组（纯函数）', () => {
  const rows = [...ROW_22F03]
  const snapshot = rows.map((row) => row.station)
  sortYieldRowsByGapDesc(rows)
  assert.deepEqual(rows.map((row) => row.station), snapshot)
  assert.deepEqual(snapshot, ['FAI', 'IDLE', 'COSMETIC1', 'ANT'])
})

test('B5 比较函数：差值降序、null 最后', () => {
  assert.ok(compareYieldGapDesc(5, 1) < 0)
  assert.ok(compareYieldGapDesc(1, 5) > 0)
  assert.equal(compareYieldGapDesc(1, 1), 0)
  assert.ok(compareYieldGapDesc(1, null) < 0)
  assert.ok(compareYieldGapDesc(null, 1) > 0)
  assert.equal(compareYieldGapDesc(null, null), 0)
})

test('B6 真实 22F03 着色期望：只有 3 格应为红', () => {
  const bad: string[] = []
  for (const row of ROW_22F03) {
    if (resolveYieldCellTone({ value: row.fpy, target: row.fpyTarget, usingFallbackValue: false }) === 'bad') {
      bad.push(`FPY/${row.station}`)
    }
    if (resolveYieldCellTone({ value: row.finalYield, target: row.pyTarget, usingFallbackValue: false }) === 'bad') {
      bad.push(`PY/${row.station}`)
    }
  }
  assert.deepEqual(bad, ['FPY/IDLE', 'PY/IDLE', 'PY/ANT'])
})

/* ────────────────────────── C. 接线与数据完整性 ────────────────────────── */

test('B7 工序号固定顺序（0929 #5）：按 SMT_STATION_DISPLAY_ORDER 升序、表外稳定排最后', () => {
  // 固定顺序的前 8 位必须与原型 STAFF 口径一致
  assert.deepEqual(SMT_STATION_DISPLAY_ORDER.slice(0, 8), [
    '印刷',
    '贴片1',
    '贴片2',
    '回流',
    'AOI1_A',
    'AOI1_B',
    'SPI_A',
    'SPI_B',
  ])
  const rows = [
    { station: 'SPI_B' },
    { station: '印刷' },
    { station: 'UNKNOWN_X' },
    { station: '贴片1' },
    { station: 'UNKNOWN_Y' },
  ]
  assert.deepEqual(
    sortYieldRowsByStationOrder(rows, SMT_STATION_DISPLAY_ORDER).map((row) => row.station),
    ['印刷', '贴片1', 'SPI_B', 'UNKNOWN_X', 'UNKNOWN_Y'],
  )
  // 幂等/稳定：重复排列结果一致（不会因 sort 实现抖动）
  assert.deepEqual(
    sortYieldRowsByStationOrder(rows, SMT_STATION_DISPLAY_ORDER),
    sortYieldRowsByStationOrder(rows, SMT_STATION_DISPLAY_ORDER),
  )
})

test('B8 表格列序（2026-09-29 新口径）：PY（实际 − 目标）升序、无值最后、稳定', () => {
  const rows = [
    { station: 'A', pyTarget: 99.9, finalYield: 99.9 }, // 差  0.0
    { station: 'B', pyTarget: 99.9, finalYield: 98.0 }, // 差 −1.9（最小 → 最前）
    { station: 'C', pyTarget: 99.9, finalYield: 100.5 }, // 差 +0.6
    { station: 'D', pyTarget: null, finalYield: null }, // 无值 → 最后
    { station: 'E', pyTarget: 99.9, finalYield: 98.0 }, // 与 B 并列 → 保持接口返回顺序
  ]
  assert.deepEqual(
    sortYieldRowsByPyGapAsc(rows).map((row) => row.station),
    ['B', 'E', 'A', 'C', 'D'],
  )
  // 纯函数：不得修改入参数组
  assert.deepEqual(rows.map((row) => row.station), ['A', 'B', 'C', 'D', 'E'])
  // 幂等/稳定
  assert.deepEqual(sortYieldRowsByPyGapAsc(rows), sortYieldRowsByPyGapAsc(rows))
  // 差值语义：实际 − 目标；任一侧非有限数 → null
  assert.equal(yieldActualMinusTarget(98, 99), -1)
  assert.equal(yieldActualMinusTarget(Number.NaN, 99), null)
  assert.equal(yieldActualMinusTarget(98, null), null)
})

test('C1 渲染器接入纯函数：顺序与判色都来自 yieldTable.ts', () => {
  assert.match(rendererSource, /from '@\/features\/smt-production\/yieldTable'/)
  assert.match(rendererSource, /resolveYieldCellTone,\s*[\r\n]?\s*sortYieldRowsByStationOrder/)
  assert.match(rendererSource, /sortYieldRowsByOperationSequence,/)
  assert.match(rendererSource, /const yieldOrderedA8Rows = computed\(\(\) =>/)
  assert.match(rendererSource, /sortYieldRowsByOperationSequence\(rows\)/)
  assert.match(rendererSource, /sortYieldRowsByStationOrder\(rows, SMT_STATION_DISPLAY_ORDER\)/)
  // 表格列序：PY（实际 − 目标）升序；图表仍用工序号顺序（两者都必须在源码里）
  assert.match(rendererSource, /const yieldTableOrderedRows = computed\(\(\) => sortYieldRowsByPyGapAsc\(processData\.value\.rows\)\)/)
  assert.match(rendererSource, /tone: resolveYieldCellTone\(\{/)
  // 旧的「按位置回退静态底色」表达式必须彻底消失
  assert.doesNotMatch(rendererSource, /statusClass\(value, target\) === 'bad' \? 'bad' as const : fallbackCell\?\.tone/)
  assert.doesNotMatch(rendererSource, /function statusClass\(/)
})

test('C2 兜底底色只在真的显示兜底值时透出（源码级守卫）', () => {
  // 静态兜底只在「该线本次没有任何工序行」时整表启用，且只在 mock 演示源下显示值
  assert.match(rendererSource, /const useStaticFallback = sourceRows\.length === 0/)
  assert.match(rendererSource, /const usingFallbackValue = props\.response\.meta\.source === 'mock'/)
  // tone 必须经 resolveYieldCellTone 统一裁决（不允许裸写 fallbackCell?.tone 作为颜色）
  assert.doesNotMatch(rendererSource, /tone:\s*fallbackCell\?\.tone/)
  assert.match(rendererSource, /tone: resolveYieldCellTone\(\{\s*value: undefined,/)
})

test('C2b 表头与单元格必须同源（不得再按名字回表匹配）', () => {
  assert.match(rendererSource, /const stationQualitySourceRows = computed\(\(\) =>/)
  assert.match(rendererSource, /if \(rows\.length > 0\) return rows\.map\(\(row\) => displayText\(row\.station\)\)/)
  assert.match(rendererSource, /const stationQualitySourceRows = computed\([\s\S]{0,140}yieldTableOrderedRows\.value\.filter/)
  // 单元格必须按下标取同一份列表里的行
  assert.match(rendererSource, /const sourceRow = sourceRows\[columnIndex\]/)
  // 旧的「归一化工站名后回表匹配 / 按位置兑底」写法必须彻底消失：
  // 中文工站名会被归一成空串 → 多列命中同一行（实测 mock 组装：印刷与回流两列同值）。
  assert.doesNotMatch(rendererSource, /function normalizeStationQualityKey\(/)
  assert.doesNotMatch(rendererSource, /const resolveSourceRow = \(column: string, index: number\)/)
})

test('C3 HMI 侧判色未被误改（仍用 .below-target）', () => {
  assert.match(rendererSource, /function belowTargetClass\(value: unknown, target: unknown\): string \{/)
  assert.match(rendererSource, /numeric < targetValue \? 'below-target' : ''/)
  assert.match(rendererSource, /:class="belowTargetClass\(row\.fpy, row\.fpyTarget\)"/)
  assert.match(rendererSource, /:class="belowTargetClass\(row\.finalYield, row\.pyTarget\)"/)
})

test('C5 横滚可操作性（通用侧）：容器接线 + 竖轮映射 + 手型仅溢出时生效', () => {
  // 容器接线（控制器实例：列宽 242 = 通用侧列宽）
  assert.match(rendererSource, /ref="generalYieldViewport"/)
  assert.match(rendererSource, /@wheel="generalYieldScroll\.onWheel"/)
  assert.match(rendererSource, /@pointerdown="generalYieldScroll\.onPointerDown"/)
  assert.match(rendererSource, /@pointermove="generalYieldScroll\.onPointerMove"/)
  assert.match(rendererSource, /@pointerup="generalYieldScroll\.onPointerUp"/)
  assert.match(rendererSource, /@keydown="generalYieldScroll\.onKeydown"/)
  assert.match(rendererSource, /tabindex="0"/)
  assert.match(rendererSource, /\$\{stationQualityColumns\.length\} 道工序，可左右拖动浏览/)
  // 竖轮也要能横滑（实测改前为 0px：大屏前的鼠标用户根本滑不动）
  assert.match(scrollComposableSource, /const delta = event\.deltaX \|\| event\.deltaY/)
  assert.match(scrollComposableSource, /element\.scrollLeft \+= delta/)
  // 仅溢出时拦截：不溢出时必须原样交还页面（零回归）
  assert.match(scrollComposableSource, /if \(!element \|\| !isScrollable\.value\) return/)
  assert.match(scrollComposableSource, /element\.scrollWidth > element\.clientWidth \+ 1/)
  // 滚动条必须主题化且细（默认经典滚动条会吃掉面板底下的余量）
  assert.match(rendererSource, /\.station-table-viewport::-webkit-scrollbar \{\s*height: 6px;/)
  assert.match(rendererSource, /\.station-table-viewport::-webkit-scrollbar-thumb \{/)
  assert.match(rendererSource, /scrollbar-width: thin;/)
  assert.match(rendererSource, /\.station-table-viewport\.is-scrollable \{\s*cursor: grab;/)
})

test('C4 静态兜底表自身不得自相矛盾（tone=bad ⟺ 值 < 同列目标）', () => {
  const number = (text: string) => Number.parseFloat(String(text).replace('%', ''))
  const rows = smtLineBoardStaticTables.stationQualityRows
  const byLabel = new Map(rows.map((row) => [row.label, row.cells]))
  const pairs: Array<[string, string, string]> = [
    ['FPY', 'FPY目标', 'FPY'],
    ['PY', 'PY目标', 'PY'],
  ]
  for (const [label, targetLabel] of pairs) {
    const cells = byLabel.get(label) ?? []
    const targets = byLabel.get(targetLabel) ?? []
    assert.equal(cells.length, targets.length, `${label} 与 ${targetLabel} 列数不一致`)
    // 静态表只有 4 行（FPY目标/FPY/PY目标/PY），此处校验 FPY 与 PY 两行
    assert.ok(cells.length > 0, `静态表缺少 ${label} 行`)
  }
  const fpy = byLabel.get('FPY') ?? []
  const fpyTarget = byLabel.get('FPY目标') ?? []
  const py = byLabel.get('PY') ?? []
  const pyTarget = byLabel.get('PY目标') ?? []
  const check = (label: string, cells: typeof fpy, targets: typeof fpyTarget) => {
    cells.forEach((cell, index) => {
      const expectedBad = number(cell.value) < number(targets[index]?.value ?? '')
      assert.equal(
        cell.tone === 'bad',
        expectedBad,
        `${label}[${index}] 底色与自身数值矛盾：value=${cell.value} target=${targets[index]?.value} tone=${cell.tone}`,
      )
    })
  }
  check('FPY', fpy, fpyTarget)
  check('PY', py, pyTarget)
})

test('C6 线体看板-HMI 同口径：同一表格排序链 + 同一比较规则 + 同一套横滚能力（2026-09-28 / 09-29 要求）', () => {
  // 列序来自新的表格排序链（yieldTableOrderedRows → hmiYieldTableRows），与通用表同序
  assert.match(rendererSource, /const yieldTableOrderedRows = computed\(\(\) => sortYieldRowsByPyGapAsc\(processData\.value\.rows\)\)/)
  assert.match(rendererSource, /const hmiYieldTableRows = computed\(\(\) => yieldTableOrderedRows\.value\)/)
  assert.match(rendererSource, /v-for="row in hmiYieldTableRows"/)
  // 判色：严格小于 → .below-target（不高于/不等于目标）
  assert.match(rendererSource, /:class="belowTargetClass\(row\.fpy, row\.fpyTarget\)"/)
  assert.match(rendererSource, /:class="belowTargetClass\(row\.finalYield, row\.pyTarget\)"/)
  assert.match(rendererSource, /numeric !== null && targetValue !== null && numeric < targetValue \? 'below-target' : ''/)
  // 横滚：两张表各一份控制器（列宽 242 / 130），HMI 容器接线齐全
  assert.match(rendererSource, /useHorizontalScroll\(242\)/)
  assert.match(rendererSource, /useHorizontalScroll\(130\)/)
  assert.match(rendererSource, /ref="hmiYieldViewport"/)
  assert.match(rendererSource, /@wheel="hmiYieldScroll\.onWheel"/)
  assert.match(rendererSource, /@pointerdown="hmiYieldScroll\.onPointerDown"/)
  assert.match(rendererSource, /@keydown="hmiYieldScroll\.onKeydown"/)
  assert.match(rendererSource, /'is-scrollable': hmiYieldScrollable/)
  assert.match(rendererSource, /\$\{hmiYieldTableRows\.length\} 道工序，可左右拖动浏览/)
  assert.ok(
    /\.hmi-station-table::-webkit-scrollbar \{\s*height: 6px;/.test(rendererSource)
      || /\.hmi-station-table::-webkit-scrollbar \{\s*display: none;/.test(rendererSource)
        && /\.hmi-station-table-shell > \.horizontal-scrollbar/.test(rendererSource),
    'HMI 必须使用细原生滚动条或独立自绘滚动条',
  )
  assert.match(rendererSource, /\.hmi-station-table\.is-scrollable \{\s*cursor: grab;/)
  // 两张表都必须在列数变化后重新量一次溢出
  assert.match(rendererSource, /\[stationQualityColumns, generalYieldViewport, hmiYieldViewport\]/)
  assert.match(rendererSource, /generalYieldScroll\.measure\(\)\s*[\r\n]?\s*hmiYieldScroll\.measure\(\)/)
})

test('C7 横滚控制器：仅溢出时拦截、竖轮映射、缩放换算、方向键步长', () => {
  assert.match(scrollComposableSource, /export function useHorizontalScroll\(stepPx = 242\)/)
  // 溢出判定（+1 容差，避免 1px 边框误判为需滚动）
  assert.match(scrollComposableSource, /element\.scrollWidth > element\.clientWidth \+ 1/)
  // 仅溢出时才接管滚轮/手型/方向键 —— 列 ≤4 时必须原样交还页面
  assert.match(scrollComposableSource, /if \(!element \|\| !isScrollable\.value\) return/)
  // 竖轮也映射为横滑
  assert.match(scrollComposableSource, /const delta = event\.deltaX \|\| event\.deltaY/)
  assert.match(scrollComposableSource, /event\.preventDefault\(\)\s*[\r\n]?\s*element\.scrollLeft \+= delta/)
  // 拖拽位移按画布缩放比换算（任何分辨率 1:1）
  assert.match(scrollComposableSource, /getBoundingClientRect\(\)\.width \/ element\.offsetWidth/)
  assert.match(scrollComposableSource, /\/ scale\(\)/)
  // 方向键步长 = 该侧列宽；拖动中才 user-select:none（由组件类控制）
  assert.match(scrollComposableSource, /element\.scrollBy\(\{ left: stepPx, behavior: 'smooth' \}\)/)
  assert.match(scrollComposableSource, /element\.scrollBy\(\{ left: -stepPx, behavior: 'smooth' \}\)/)
  assert.match(rendererSource, /\.station-table-viewport\.is-dragging \{[\s\S]{0,120}user-select: none;/)
  assert.match(rendererSource, /\.hmi-station-table\.is-dragging \{[\s\S]{0,120}user-select: none;/)
})

// ══ C8：线体看板-HMI 双圆环「一次良率 / 最终良率」低于目标变红（2026-10-23）════════════
/**
 * 用户口径（2026-10-23，原话）：「线体看板-HMI 一次良率与最终良率值，低于目标值，字体为红色
 * 参考线体看板通用」。
 *
 * 改前：HMI 的 A9 双圆环数值 `<strong>` 完全没有判色 class —— 一次良率永远是蓝 #1685ff、
 * 最终良率永远是绿 #9bc846，低于目标也不变。
 * 改后：与通用侧 `<strong>` 逐字同款，判色走同一个 `resolveYieldCellTone()`：
 * 实际 < 目标 → `bad`；`.bad { color: #ff3f37 !important }` 压过圆环的蓝/绿底色；
 * 达标 / 高于目标 → class 为空 → 保持原来的蓝/绿。
 *
 * 钉住：① 双圆环的 `<strong>` 都挂了 `resolveYieldCellTone(...)`，参数与通用侧同形状；
 *      ② 判色只加在数值上（`<span>` 名称、`<em>` 目标值不着色）；
 *      ③ `.bad` 真是红色且 `!important` 能压过圆环底色（圆环底色不得是 `!important`）；
 *      ④ 判色规则与通用同一个纯函数：低于才红、等/高于/无值都不红。
 */
type TemplateNode = { type: number; tag?: string; props?: any[]; children?: TemplateNode[] }

/**
 * `baseParse` 要求空元素自闭合，而模板里既有 `<col>` 也有已经自闭合的 `<col … />`，
 * 统一规格化成 `<col … />` 再解析（两种写法都吃掉，避免出现 `<col //>`）。
 */
const sanitizeVoidTags = (content: string) =>
  content.replace(/<(col|br|hr)\b([^>]*)>/g, (_match, tag: string, attrs: string) => `<${tag}${attrs.replace(/\s*\/\s*$/, '')} />`)

const rendererTemplate = (() => {
  const { descriptor, errors } = parseSfc(rendererSource)
  assert.equal(errors.length, 0, `ProductionDashboardRenderer.vue 解析报错：${JSON.stringify(errors)}`)
  assert.ok(descriptor.template, '缺少 <template>')
  const parseErrors: Array<{ message: string }> = []
  const ast = baseParse(sanitizeVoidTags(descriptor.template!.content), {
    onError: (error) => parseErrors.push(error as { message: string }),
  })
  assert.deepEqual(parseErrors.map((error) => error.message), [], '模板 AST 解析报错')
  return ast as unknown as TemplateNode
})()

const elementChildren = (node: TemplateNode) => (node.children ?? []).filter((child) => child.type === 1)
const walkTemplate = (node: TemplateNode, visit: (item: TemplateNode) => void): void => {
  visit(node)
  for (const child of elementChildren(node)) walkTemplate(child, visit)
}
const staticClassOf = (node: TemplateNode): string => {
  const prop = (node.props ?? []).find((item) => item.name === 'class')
  return typeof prop?.value?.content === 'string' ? prop.value.content : ''
}
const classTokensOf = (node: TemplateNode) => staticClassOf(node).split(/\s+/).filter(Boolean)
/** `:class` 绑定表达式（动态 class），没有绑定则返回空串。 */
const classBindingOf = (node: TemplateNode): string => {
  const directive = (node.props ?? []).find((prop: any) => prop.type === 7 && prop.name === 'bind' && prop.arg?.content === 'class')
  return typeof directive?.exp?.content === 'string' ? directive.exp.content : ''
}
const directiveOf = (node: TemplateNode, name: string, argument?: string) =>
  (node.props ?? []).find((prop: any) => {
    if (prop.type !== 7 || prop.name !== name) return false
    return argument === undefined ? true : prop.arg?.content === argument
  })
const expressionOf = (node: TemplateNode, name: string, argument?: string): string => {
  const directive = directiveOf(node, name, argument)
  return typeof directive?.exp?.content === 'string' ? directive.exp.content : ''
}

/** HMI 分支（`presentationVariant === 'demo-hmi'`）与通用分支（`v-else`）。 */
const templateBranches = (() => {
  let hmi: TemplateNode | null = null
  let general: TemplateNode | null = null
  // 两个分支是根 `<main>` 的直接子节点（`<template v-if="presentationVariant === 'demo-hmi'">` / `<template v-else>`），
  // 遍历整棵树找，避免依赖层级。
  walkTemplate(rendererTemplate, (node) => {
    if (node.type !== 1 || node.tag !== 'template') return
    const condition = expressionOf(node, 'if').replace(/\s+/g, '')
    if (condition === "presentationVariant==='demo-hmi'") hmi = node
    else if (directiveOf(node, 'else')) general = node
  })
  assert.ok(hmi, '缺少 HMI 分支模板（presentationVariant === \'demo-hmi\'）')
  assert.ok(general, '缺少通用分支模板（v-else）')
  return { hmi: hmi as TemplateNode, general: general as TemplateNode }
})()

const RING_YIELD_BINDINGS = {
  一次良率: 'resolveYieldCellTone({ value: dualYieldData.firstPassYield, target: dualYieldData.firstPassYieldTarget, usingFallbackValue: false })',
  最终良率: 'resolveYieldCellTone({ value: dualYieldData.finalYield, target: dualYieldData.finalYieldTarget, usingFallbackValue: false })',
} as const

test('C8 HMI 双圆环：一次良率 / 最终良率低于目标变红，达标保持原蓝/原绿', () => {
  // ① HMI 两块圆环卡的数值 `<strong>` 必须挂上与通用侧同款的判色绑定。
  const ringCards: TemplateNode[] = []
  walkTemplate(templateBranches.hmi, (node) => {
    if (node.type === 1 && classTokensOf(node).includes('hmi-ring-card')) ringCards.push(node)
  })
  assert.equal(ringCards.length, 2, `HMI 应有「一次良率 / 最终良率」两块圆环卡，实际 ${ringCards.length}`)

  const ringValues = ringCards.map((card) => {
    const strong = elementChildren(card).find((child) => child.tag === 'strong')
    assert.ok(strong, '圆环卡里缺少数值 <strong>')
    const label = elementChildren(card).find((child) => child.tag === 'span')
    const target = elementChildren(card).find((child) => child.tag === 'em')
    const labelText = (label?.children ?? []).map((child: any) => child.content ?? '').join('').trim()
    return {
      label: labelText,
      binding: classBindingOf(strong!),
      labelBinding: label ? classBindingOf(label) : '',
      targetBinding: target ? classBindingOf(target) : '',
    }
  })

  for (const ring of ringValues) {
    const expected = RING_YIELD_BINDINGS[ring.label as keyof typeof RING_YIELD_BINDINGS]
    assert.ok(expected, `圆环卡名称不认识：${ring.label}（只允许 一次良率 / 最终良率）`)
    assert.equal(
      ring.binding.replace(/\s+/g, ' ').trim(),
      expected,
      `${ring.label}的数值必须按 resolveYieldCellTone() 判色（与通用侧同款调用）`,
    )
    // ② 只给数值着色：名称与目标值都不挂判色绑定。
    assert.equal(ring.labelBinding, '', `${ring.label}的名称不得着色`)
    assert.equal(ring.targetBinding, '', `${ring.label}的目标值不得着色（用户只要「值」变红）`)
  }
  assert.deepEqual(
    ringValues.map((ring) => ring.label),
    ['一次良率', '最终良率'],
    '两块圆环卡顺序与标题必须没变',
  )

  // ③ 通用侧确实是同一套写法（「参考线体看板通用」的对照物）。
  const generalBindings: string[] = []
  walkTemplate(templateBranches.general, (node) => {
    if (node.type !== 1 || node.tag !== 'strong') return
    const binding = classBindingOf(node)
    if (binding.includes('resolveYieldCellTone')) generalBindings.push(binding.replace(/\s+/g, ' ').trim())
  })
  assert.ok(generalBindings.length >= 2, `通用侧双圆环应有判色绑定，实际 ${generalBindings.length} 处`)
  for (const binding of generalBindings) {
    assert.match(
      binding,
      /^resolveYieldCellTone\(\{ value: [^,]+, target: [^,]+, usingFallbackValue: false \}\)$/,
      `通用侧判色调用形状变了：${binding}`,
    )
  }
  assert.ok(
    generalBindings.includes(RING_YIELD_BINDINGS.一次良率.replace('dualYieldData.firstPass', 'dualYieldData.firstPass')),
    '通用侧与 HMI 侧必须是同一个函数、同一种参数（参考口径）',
  )
})

test('C8b 红字真的能生效：`.bad` 红色 !important 压过圆环蓝/绿底色', () => {
  const { descriptor } = parseSfc(rendererSource)
  const cssRoot = postcss.parse(descriptor.styles.map((style) => style.content).join('\n'))
  const declarations = (selector: string) => {
    const found: Array<{ value: string; important: boolean }> = []
    cssRoot.walkRules((rule) => {
      if (rule.selector.trim() !== selector) return
      rule.walkDecls('color', (declaration) => {
        found.push({ value: declaration.value.trim(), important: Boolean(declaration.important) })
      })
    })
    return found
  }

  // 判色类本身：红色 + !important（通用板沿用至今的 #ff3f37）。
  const badRules = declarations('.bad')
  assert.equal(badRules.length, 1, '`.bad` 必须只有一条 color 规则（多写容易互相盖掉）')
  assert.equal(badRules[0].value.toLowerCase(), '#ff3f37', '`.bad` 必须是红色 #ff3f37')
  assert.equal(badRules[0].important, true, '`.bad` 必须 !important，否则压不过圆环的蓝/绿底色')

  // 圆环底色：保留原色，且**不得** !important —— 否则达标/未达标两边都不对。
  for (const [selector, expected] of [
    ['.hmi-ring-card > strong', '#1685ff'],
    ['.hmi-ring-card.is-final > strong', '#9bc846'],
  ] as const) {
    const rules = declarations(selector)
    assert.equal(rules.length, 1, `${selector} 必须只有一条 color 规则`)
    assert.equal(rules[0].value.toLowerCase(), expected, `${selector} 的底色必须保持 ${expected}`)
    assert.equal(rules[0].important, false, `${selector} 不得 !important，否则 red 判色压不下去`)
  }
})

test('C8c 判色规则与通用同一纯函数：低于才红，等于/高于/无值都不红', () => {
  // 双圆环的两个值走的是同一个 resolveYieldCellTone，边界与 A8 表格完全一致。
  const cases: Array<[string, unknown, unknown, string | undefined]> = [
    ['一次良率 低于目标', 97.2, 98.5, 'bad'],
    ['最终良率 低于目标', 98.1, 99.0, 'bad'],
    ['一次良率 等于目标', 98.5, 98.5, undefined],
    ['最终良率 高于目标', 99.9, 99.0, undefined],
    ['一次良率 无值', null, 98.5, undefined],
    ['最终良率 无目标', 98.4, undefined, undefined],
    ['两边都没有', undefined, undefined, undefined],
    // 与通用侧同一套取值：只认真正的 number，字符串数字不着色（`toFiniteNumber` 不做隐式转换）。
    ['字符串数字不着色', '97.20', '98.50', undefined],
    ['小数位差一点点也要红', 98.4999, 98.5, 'bad'],
  ]
  for (const [label, value, target, expected] of cases) {
    assert.equal(tone(value, target), expected, `${label}：期望 ${expected}`)
  }
})

const failed = results.filter((item) => !item.ok)
for (const item of results) {
  console.log(item.ok ? `✓ ${item.name}` : `✗ ${item.name}: ${item.message}`)
}
if (failed.length > 0) {
  process.exitCode = 1
  throw new Error(`${failed.length} smt yield table test(s) failed`)
}
