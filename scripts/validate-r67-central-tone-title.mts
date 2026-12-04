#!/usr/bin/env node
/**
 * R67 两条纯逻辑改动的契约测试（不依赖浏览器、不依赖后端）：
 *
 *   ① `src/chart/centralBarTone.ts` —— 柱色分档（需求 9）
 *      核心不变量：**柱高 ≥ 目标线的柱子永远不可能是红的**（图例口径）；
 *      以及三条真实后端反例（改前会显示成绿/红的错值）。
 *   ② `src/utils/centralBoardTitle.ts` —— 看板标题（需求 1 / 8）
 *      正例：`3号楼四楼生产达成看板（板测）`（后缀在中间）不再被拼成两个「生产达成看板」；
 *      反例（对照）：`2号楼三楼（板测）`（后缀在末尾）行为不变。
 *
 * 用法：
 *   node --import ./scripts/register-vite-alias.mjs --experimental-strip-types \
 *     scripts/validate-r67-central-tone-title.mts
 */

import { resolveBarAchievementRate, resolveBarTone, resolveBarToneForRow } from '../src/chart/centralBarTone.ts'
import { resolveCentralControlBoardTitle } from '../src/utils/centralBoardTitle.ts'

let total = 0
let failed = 0

function check(name: string, ok: boolean, detail?: unknown): void {
  total += 1
  if (ok) {
    console.log(`  ✓ ${name}`)
    return
  }
  failed += 1
  console.log(`  ✗ ${name}${detail === undefined ? '' : `  → ${JSON.stringify(detail)}`}`)
}

console.log('\n① resolveBarAchievementRate —— 达成率取「图上画出来的两个数」')

check(
  '目标 > 0：一律用 实际/目标（忽略后端 rate）',
  resolveBarAchievementRate({ actual: 1422, target: 1470, fallbackRate: 101.57 }) === (1422 / 1470) * 100,
  resolveBarAchievementRate({ actual: 1422, target: 1470, fallbackRate: 101.57 }),
)
check(
  '目标 = 0：退回后端 rate（图上不画白线）',
  resolveBarAchievementRate({ actual: 115, target: 0, fallbackRate: 5 }) === 5,
  resolveBarAchievementRate({ actual: 115, target: 0, fallbackRate: 5 }),
)
check(
  '目标 = 0 且后端 rate 缺失：0（与改前 `rate ?? 0` 一致，不会凭空变绿）',
  resolveBarAchievementRate({ actual: 115, target: 0 }) === 0,
  resolveBarAchievementRate({ actual: 115, target: 0 }),
)
check(
  '实际为 undefined：退回后端 rate',
  resolveBarAchievementRate({ actual: undefined, target: 100, fallbackRate: 88 }) === 88,
  resolveBarAchievementRate({ actual: undefined, target: 100, fallbackRate: 88 }),
)
check(
  '实际为字符串数字：按数运算（快照字段偶有字符串）',
  resolveBarAchievementRate({ actual: '102', target: 100 }) === 102,
  resolveBarAchievementRate({ actual: '102', target: 100 }),
)

console.log('\n② resolveBarTone —— 与右上角图例同口径（实际≤90% 才红）')

const toneCases: Array<[number, string]> = [
  [120, 'success'],
  [100.01, 'success'],
  [100, 'success'],
  [99.99, 'warning'],
  [95, 'warning'],
  [90.01, 'warning'],
  [90, 'danger'],
  [89.99, 'danger'],
  [0, 'danger'],
  [Number.NaN, 'danger'],
]
for (const [rate, expected] of toneCases) {
  check(`rate=${rate} → ${expected}`, resolveBarTone(rate) === expected, resolveBarTone(rate))
}

console.log('\n③ 不变量：柱子高过目标线（或刚好相等）时，颜色绝不可能是红')

const offenders: Array<{ actual: number; target: number; rate: number; tone: string }> = []
for (let target = 1; target <= 40; target += 1) {
  for (let actual = target; actual <= target * 2; actual += 1) {
    const tone = resolveBarToneForRow({ actual, target, fallbackRate: 0 })
    if (tone === 'danger') offenders.push({ actual, target, rate: (actual / target) * 100, tone })
  }
}
check('穷举 40 组目标 × 全部「实际 ≥ 目标」取值 → 0 条红色', offenders.length === 0, offenders.slice(0, 3))

console.log('\n③b 目标 ≤ 0（图上不画白线）：属「实际大于目标」→ success（R68 两块看板各一条）')

for (const [actual, target, fallback] of [
  [115, 0, 5],
  [115, 0, undefined],
  [0, 0, null],
  [265, undefined, null],
  [80, -1, 12],
] as Array<[number, number | undefined, number | null | undefined]>) {
  check(
    `实际=${actual} 目标=${target} 后端 rate=${fallback} → success`,
    resolveBarToneForRow({ actual, target, fallbackRate: fallback }) === 'success',
    resolveBarToneForRow({ actual, target, fallbackRate: fallback }),
  )
}
check(
  '对照：目标 100 / 实际 90（恰好 90%）→ danger（不是 success）',
  resolveBarToneForRow({ actual: 90, target: 100 }) === 'danger',
  resolveBarToneForRow({ actual: 90, target: 100 }),
)
check(
  '对照：目标 100 / 实际 100 → success',
  resolveBarToneForRow({ actual: 100, target: 100 }) === 'success',
  resolveBarToneForRow({ actual: 100, target: 100 }),
)

console.log('\n④ 真实后端反例（`artifacts/central-control-lines/dump-2026-09-29T03-28-47-371Z.json`）')

const realCases: Array<{ label: string; actual: number; target: number; backendRate: number | null; expect: string }> = [
  // 改前：柱子 1422 比目标线 1470 矮，却因为后端 rate 101.57 显示绿色 —— 与图不一致。
  { label: '23F05 组装（柱子比目标线矮）', actual: 1422, target: 1470, backendRate: 101.57, expect: 'warning' },
  // 改前：柱子 877、目标 5440、后端 11.96 → 红（本来就是红，改后不变）。
  { label: '24S03 贴片（差异极大的红柱）', actual: 877, target: 5440, backendRate: 11.96, expect: 'danger' },
  // 改前：后端 rate 为 null → 前端 `?? 0` → 红；但目标 0 时图上不画白线，本用例只锁「不抛错且为红」的旧行为。
  { label: '34S01 贴片（后端 rate = null）', actual: 265, target: 1577, backendRate: null, expect: 'danger' },
  { label: '23F06 组装（后端 89.93，刚好低于 90）', actual: 1259, target: 1470, backendRate: 89.93, expect: 'danger' },
  { label: '24S13 贴片（超额达成）', actual: 22806, target: 22500, backendRate: 101.4, expect: 'success' },
]
for (const item of realCases) {
  const rate = resolveBarAchievementRate({ actual: item.actual, target: item.target, fallbackRate: item.backendRate })
  const tone = resolveBarTone(rate)
  check(
    `${item.label} → ${item.expect}（实测 rate=${rate.toFixed(2)}）`,
    tone === item.expect,
    { rate, tone, expect: item.expect },
  )
}

console.log('\n⑤ resolveCentralControlBoardTitle —— 标题 = 车间筛选值原样')

check(
  '正例：`3号楼四楼生产达成看板（板测）` 不再被拼成两个后缀（需求 8 原文）',
  resolveCentralControlBoardTitle({
    workshopParamCode: '3号楼四楼生产达成看板（板测）',
    workshopValue: '3号楼四楼生产达成看板（板测）',
    fallback: '2号楼四楼（贴片）生产达成看板',
  }) === '3号楼四楼生产达成看板（板测）',
  resolveCentralControlBoardTitle({ workshopParamCode: '3号楼四楼生产达成看板（板测）', fallback: 'x' }),
)
check(
  '对照：`2号楼三楼（板测）`（后缀在末尾）行为不变',
  resolveCentralControlBoardTitle({
    workshopParamCode: '2号楼三楼（板测）',
    workshopValue: '2号楼三楼（板测）',
    fallback: 'x',
  }) === '2号楼三楼（板测）',
)
check(
  '对照：`2号楼三楼（贴片）生产达成看板`（自带后缀）原样输出',
  resolveCentralControlBoardTitle({ workshopParamCode: '2号楼三楼（贴片）生产达成看板', fallback: 'x' }) ===
    '2号楼三楼（贴片）生产达成看板',
)
check(
  '通用侧：车间值 = `2号楼二楼生产达成看板（组装）` → 标题同值（不再多加一个后缀）',
  resolveCentralControlBoardTitle({ workshopParamCode: '2号楼二楼生产达成看板（组装）', fallback: 'x' }) ===
    '2号楼二楼生产达成看板（组装）',
)
check(
  'discovery 未就绪：回落到 query 原值',
  resolveCentralControlBoardTitle({ workshopValue: 'FA6(组装)', fallback: '中控生产达成看板' }) === 'FA6(组装)',
)
check(
  '都没选车间：回落到兜底标题',
  resolveCentralControlBoardTitle({ fallback: '中控生产达成看板' }) === '中控生产达成看板',
)
check(
  '空串 / 纯空格视为未取到（不留空标题）',
  resolveCentralControlBoardTitle({ workshopParamCode: '   ', workshopValue: '', fallback: '兜底' }) === '兜底',
)

console.log('\n⑥ 需求 8 点名的 6 个账套：真实 `paramCode` 逐个回放（含「改前算法会拼出两个后缀」的反证）')

/**
 * 真实数据取自 `artifacts/r67-probe/probe-*.json`（`r67-central-probe.mjs` 从生产后端拉的
 * `zkkbsscode` 车间 discovery）。用户点名的 6 个账套对应的车间名全部是「后缀在中间」形态，
 * 而作为参照的制造三部【二期】是「后缀在末尾」形态。
 */
const NAMED_ACCOUNT_SET_WORKSHOPS: Array<{ accountSet: string; paramCode: string }> = [
  { accountSet: '惠州-制造-制造一部【二期2&3楼】（LCT_MESProd）', paramCode: '2号楼三楼生产达成看板（二检）' },
  { accountSet: '惠州-制造-制造一部【二期4楼】（LCT_MES01）', paramCode: '2号楼四楼生产达成看板（组装）' },
  { accountSet: '惠州-制造-制造一部【三期】（oracle-hz-pu3l-meszb）', paramCode: '3号楼三楼生产达成看板（点胶）' },
  { accountSet: '惠州-制造-制造三部【三期】（LCT_MES3HSMT）', paramCode: '3号楼四楼生产达成看板（板测）' },
  { accountSet: '惠州-制造-制造五部（LCT_MES05）', paramCode: '1号楼四楼生产达成看板（包装）' },
  { accountSet: '惠州-制造-汽车电子【三期】（LCT_MESAE）', paramCode: '3号楼四楼生产达成看板（贴片）' },
  /* 用户给的**参照**（正例）：末尾带后缀那种形态，改前改后都正确。 */
  { accountSet: '惠州-制造-制造三部【二期】（LCT_MESSMT，参照）', paramCode: '2号楼三楼（板测）生产达成看板' },
]

for (const item of NAMED_ACCOUNT_SET_WORKSHOPS) {
  const title = resolveCentralControlBoardTitle({ workshopParamCode: item.paramCode, fallback: '兜底' })
  const repeats = (title.match(/生产达成看板/g) || []).length
  check(`${item.accountSet} → 标题 = 车间名「${item.paramCode}」`, title === item.paramCode, { title })
  check(`${item.accountSet} → 标题里「生产达成看板」只出现一次`, repeats <= 1, { title, repeats })
}

/* 反证：把改前的算法照抄一遍，证明「后缀在中间」那一类**必然**拼出两个后缀。 */
const legacyTitle = (paramCode: string): string => {
  const stripped = paramCode.replace(/生产达成看板\s*$/, '').trim()
  return stripped ? `${stripped}生产达成看板` : '兜底'
}
const legacyBroken = NAMED_ACCOUNT_SET_WORKSHOPS.filter(
  (item) => (legacyTitle(item.paramCode).match(/生产达成看板/g) || []).length > 1,
)
check(
  '反证：改前算法在 6 个点名账套上确实会拼出两个后缀（= 用户看到的现场现象）',
  legacyBroken.length === 6,
  legacyBroken.map((item) => ({ paramCode: item.paramCode, legacyTitle: legacyTitle(item.paramCode) })),
)
check(
  '反证：改前算法在参照账套（后缀在末尾）上是对的（所以问题不是「口径不同」而是拼接 Bug）',
  legacyTitle('2号楼三楼（板测）生产达成看板') === '2号楼三楼（板测）生产达成看板',
  legacyTitle('2号楼三楼（板测）生产达成看板'),
)

console.log(`\n== R67 纯逻辑契约：${total} 条断言 / ${failed} 条失败 ==`)
process.exit(failed > 0 ? 1 : 0)
