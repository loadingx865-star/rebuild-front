import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { adaptKbn01SnapshotToSmtProduction } from '../src/api/smtProduction.ts'
import type { Kbn01LineDashboardSnapshot, Kbn01RouteOption } from '../src/types/kbn01.ts'
import type { SmtProductionQuery } from '../src/types/smtProduction.ts'

// Development boundary checks. Actual-response checks below require private input paths;
// these constructed values are never evidence of a source/refresh/API acceptance chain.
const query: SmtProductionQuery = {
  lineBoardVariant: 'GENERAL', customer: '示例客户', processSection: 'SMT', line: 'N4SMT11',
  mode: '正常', date: '2026-10-14', a6Variant: 'STAFF', base: '南昌',
  department: '南昌-制造-制造一部', majorLine: '制造一部', workshop: '南昌SMT车间',
  routeId: 'kbn01-nc-smt~SMT~N4SMT11~SMT',
}
const route: Kbn01RouteOption = {
  routeId: query.routeId!, factoryCode: 'NC', bigsscode: 'LCT_MESNCSMT',
  segcode: 'SMT', sscode: query.line, paramAlias: query.line, kanbanType: 'SMT', esdApplicable: false,
}
const snapshot: Kbn01LineDashboardSnapshot = {
  generatedAt: '2026-10-15T10:30:00+08:00',
  components: {
    workOrderSnapshot: {
      bizDate: '2026-10-15', generalTodayTarget: 0, todayTarget: 987,
      lineTotalInputQty: 42, dayFpyPct: 97, dayPyPct: 98,
      sourceTargetValue: 777, people: [],
    },
    processMetrics: { rows: [], yieldRows: [{ opcode: 'TEST', dayFpyPct: 95, dayPyPct: 96 }] },
    hourlyTrend: {
      rows: [{ hourSlot: '10:00', timeBeginHhmmss: 100000, timeEndHhmmss: 110000,
        hourTarget: 0, inputQty: 999, correctedOutputQty: 998 }],
    },
    defectRanking: { rows: [] },
    esdStatus: { machinePoints: [], channelAlarms: [] },
  },
}
const map = (value: Kbn01LineDashboardSnapshot) => adaptKbn01SnapshotToSmtProduction(query, route, value)
const zero = map(snapshot)
assert.equal(zero.regions.a1.totalInput, 42, 'SMT total input retains the captured scalar')
assert.equal(zero.regions.a1.dailyTarget, 0, 'A legitimate General zero plan cannot borrow another plan')
assert.equal(zero.regions.a1.currentTarget, 0, 'A legitimate zero hour target cannot borrow sourceTargetValue')
assert.equal(zero.regions.a9.variant, 'DUAL_TOP3')
if (zero.regions.a9.variant !== 'DUAL_TOP3') throw new Error('SMT dual yield contract missing')
assert.equal(zero.regions.a9.firstPassYield, 97)
assert.equal(zero.regions.a9.finalYield, 98)
assert.equal(zero.regions.a9.firstTop3.length, 0)
assert.equal(zero.regions.a9.finalTop3.length, 0)
assert.equal(zero.regions.a8.rows.length, 1, 'Station rate rows are independent of empty defect ranks')

const missing = structuredClone(snapshot)
delete missing.components!.workOrderSnapshot.lineTotalInputQty
delete missing.components!.workOrderSnapshot.dayFpyPct
delete missing.components!.workOrderSnapshot.dayPyPct
delete missing.components!.workOrderSnapshot.sourceTargetValue
missing.components!.hourlyTrend.rows = []
const unavailable = map(missing)
assert.equal(unavailable.regions.a1.totalInput, null, 'Unavailable input stays null')
assert.equal(unavailable.regions.a1.currentTarget, null, 'Unavailable target stays null')
assert.equal(unavailable.regions.a9.variant, 'DUAL_TOP3')
if (unavailable.regions.a9.variant !== 'DUAL_TOP3') throw new Error('SMT dual yield contract missing')
assert.equal(unavailable.regions.a9.firstPassYield, null)
assert.equal(unavailable.regions.a9.finalYield, null)

const finalOnly = structuredClone(snapshot)
finalOnly.components!.defectRanking.rows = [
  { rankingType: 'PY', rankNo: 1, failureDescription: 'TEST', failureQty: 3,
    failureRatePct: 90, generalFailureRatePct: 2 },
]
const finalMapped = map(finalOnly).regions.a9
assert.equal(finalMapped.variant, 'DUAL_TOP3')
if (finalMapped.variant !== 'DUAL_TOP3') throw new Error('SMT dual yield contract missing')
assert.equal(finalMapped.firstTop3.length, 0, 'A missing first group cannot borrow final defects')
assert.equal(finalMapped.finalTop3[0]?.ratio, 2, 'General uses the selected station denominator rate')

const firstOnly = structuredClone(finalOnly)
firstOnly.components!.defectRanking.rows![0]!.rankingType = 'FPY'
const firstMapped = map(firstOnly).regions.a9
assert.equal(firstMapped.variant, 'DUAL_TOP3')
if (firstMapped.variant !== 'DUAL_TOP3') throw new Error('SMT dual yield contract missing')
assert.equal(firstMapped.firstTop3.length, 1)
assert.equal(firstMapped.finalTop3.length, 0, 'FPY must not match the PY group')
assert.throws(() => adaptKbn01SnapshotToSmtProduction(query, { ...route, sscode: 'DIFFERENT' }, snapshot),
  /授权路由与请求线体不匹配/, 'A different authorized line cannot enter the adapter')

const dedicated = structuredClone(snapshot)
dedicated.components!.workOrderSnapshot.generalSmtMetrics = {
  firstPassYieldPct: 91, finalYieldPct: 92, currentTarget: 123, totalInputQty: 234,
  firstTop3: firstOnly.components!.defectRanking.rows!, finalTop3: finalOnly.components!.defectRanking.rows!,
}
const general = map(dedicated)
assert.equal(general.regions.a1.currentTarget, 123)
assert.equal(general.regions.a1.totalInput, 234)
assert.ok(general.regions.a9.variant === 'DUAL_TOP3' && general.regions.a9.firstPassYield === 91
  && general.regions.a9.finalYield === 92 && general.regions.a9.firstTop3.length === 1)
const hmi = adaptKbn01SnapshotToSmtProduction({ ...query, lineBoardVariant: 'HMI' }, route, dedicated)
assert.equal(hmi.regions.a1.totalInput, 42, 'General SMT source tuple count cannot alter HMI input')
assert.ok(hmi.regions.a9.variant === 'DUAL_TOP3' && hmi.regions.a9.firstPassYield === 97
  && hmi.regions.a9.finalYield === 98, 'General SMT product cannot alter HMI rings')
dedicated.components!.workOrderSnapshot.generalSmtMetrics.currentTarget = null
assert.equal(map(dedicated).regions.a1.currentTarget, null, 'Unavailable General target cannot borrow HMI plan')

const options = Object.fromEntries(process.argv.slice(2).map((arg) => {
  const at = arg.indexOf('=')
  return [arg.slice(0, at), arg.slice(at + 1)]
}))
if (options['--snapshot'] || options['--routes'] || options['--route']) {
  assert.ok(options['--snapshot'] && options['--routes'] && options['--route'], 'All three private response inputs are required')
  const real = JSON.parse(readFileSync(options['--snapshot'], 'utf8')) as Kbn01LineDashboardSnapshot
  const routes = JSON.parse(readFileSync(options['--routes'], 'utf8')) as Kbn01RouteOption[]
  const realRoute = routes.find((candidate) => candidate.routeId === options['--route'])
  assert.ok(realRoute, 'Exact authorized route is missing')
  assert.equal(realRoute.kanbanType, 'SMT', 'Actual-response check requires an SMT route')
  const realQuery = {
    ...query, line: realRoute.sscode, routeId: realRoute.routeId,
    base: realRoute.factoryCode === 'HZ' ? '惠州' : query.base,
    department: undefined, majorLine: undefined, workshop: realRoute.segDesc,
  }
  const actual = adaptKbn01SnapshotToSmtProduction(realQuery, realRoute, real)
  const source = real.components!.workOrderSnapshot
  const sourceSmt = source.generalSmtMetrics
  assert.ok(actual.regions.a1.totalInput === (sourceSmt ? sourceSmt.totalInputQty ?? null : source.lineTotalInputQty ?? null), 'Actual scalar input mapping mismatch')
  assert.equal(actual.regions.a9.variant, 'DUAL_TOP3')
  if (actual.regions.a9.variant !== 'DUAL_TOP3') throw new Error('Actual SMT dual yield contract missing')
  assert.ok(actual.regions.a9.firstPassYield === (sourceSmt ? sourceSmt.firstPassYieldPct ?? null : source.dayFpyPct ?? null), 'Actual first yield mapping mismatch')
  assert.ok(actual.regions.a9.finalYield === (sourceSmt ? sourceSmt.finalYieldPct ?? null : source.dayPyPct ?? null), 'Actual final yield mapping mismatch')
  if (sourceSmt) assert.ok(actual.regions.a1.currentTarget === (sourceSmt.currentTarget ?? null), 'Actual General target mapping mismatch')
  for (const [types, mapped] of [
    [new Set(['FIRST_PASS', 'FIRST', 'FPY']), actual.regions.a9.firstTop3],
    [new Set(['FINAL_PASS', 'FINAL', 'PY']), actual.regions.a9.finalTop3],
  ] as const) {
    const expected = (sourceSmt
      ? [...sourceSmt.firstTop3, ...sourceSmt.finalTop3] : real.components!.defectRanking.rows ?? [])
      .filter((row) => types.has(String(row.rankingType ?? '').toUpperCase()))
      .sort((left, right) => (left.rankNo ?? Infinity) - (right.rankNo ?? Infinity)).slice(0, 3)
    assert.ok(mapped.length === expected.length, 'Actual defect group count mapping mismatch')
    assert.ok(mapped.every((row, index) => row.count === (expected[index]!.failureQty ?? null)
      && row.ratio === (expected[index]!.generalFailureRatePct ?? expected[index]!.failureRatePct ?? null)),
    'Actual defect count or selected-station rate mapping mismatch')
  }
  const flag = (v: unknown) => ({ null: v == null, finite: typeof v === 'number' && Number.isFinite(v), zero: v === 0 })
  const summary = {
    snapshotVersion: real.snapshotVersion, generatedAt: real.generatedAt,
    sourceUpdatedAt: real.sourceUpdatedAt, sourceScalarMappingEqual: true,
    a1: { totalInput: flag(actual.regions.a1.totalInput), dailyTarget: flag(actual.regions.a1.dailyTarget),
      currentTarget: flag(actual.regions.a1.currentTarget) },
    a9: { firstYield: flag(actual.regions.a9.firstPassYield), finalYield: flag(actual.regions.a9.finalYield),
      firstDefectCount: actual.regions.a9.firstTop3.length, finalDefectCount: actual.regions.a9.finalTop3.length },
    stationRateRows: actual.regions.a8.rows.length,
  }
  if (options['--summary']) writeFileSync(options['--summary'], JSON.stringify(summary, null, 2))
  console.log(JSON.stringify(summary))
}
console.log('KBN01 SMT scalar/zero/unavailable/defect-group/route boundary development checks passed')
