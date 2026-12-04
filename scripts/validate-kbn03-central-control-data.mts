import assert from 'node:assert/strict'
import {
  deriveCentralControlKpis,
  mapCentralControlKpis,
  mapCentralControlRealtimePayload,
} from '../src/api/legacyDashboardSnapshots.ts'

function test(name: string, fn: () => void): void {
  try {
    fn()
    process.stdout.write(`ok - ${name}\n`)
  } catch (error) {
    console.error(`fail - ${name}`)
    throw error
  }
}

test('achievementRate ratio 1.2 renders as 120 percent', () => {
  const remote = mapCentralControlKpis({ achievementRate: 1.2 })
  assert.equal(deriveCentralControlKpis([], remote).achievementRate, 120)
})

test('partial hasData leaves active line count unknown', () => {
  const result = deriveCentralControlKpis([
    { plannedQty: 10, currentInput: 4, currentOutput: 3, hasData: true },
    { plannedQty: 20, currentInput: 5, currentOutput: 4 },
  ])
  assert.equal(result.lineCount, undefined)
})

test('partial KPI payload does not erase derived metrics', () => {
  const remote = mapCentralControlKpis({ planTarget: 0 })
  const result = deriveCentralControlKpis([
    { plannedQty: 10, currentInput: 4, currentOutput: 2, hasData: true },
  ], remote)
  assert.equal(result.planTarget, 0)
  assert.equal(result.totalInput, 4)
  assert.equal(result.totalOutput, 2)
  assert.equal(result.outputDifference, 8)
})

test('empty WebSocket snapshot replaces every collection and KPI payload', () => {
  const result = mapCentralControlRealtimePayload({
    components: {
      controlCenter: {
        lines: [],
        projectUphSummary: [],
        kpis: {},
      },
    },
  })
  assert.deepEqual(result.lineAchievement, [])
  assert.deepEqual(result.projectParams, [])
  assert.deepEqual(result.lineInfo, [])
  assert.deepEqual(result.productionRows, [])
  assert.equal(result.kpis, undefined)
})

test('Java DTO camelCase names map through the same WebSocket/API adapter', () => {
  const result = mapCentralControlRealtimePayload({
    controlCenter: {
      lines: [{
        sscode: '23F01',
        outputCounts: 120,
        hourTarget: 150,
        projectCode: 'DEMO01',
        planQty: 200,
        totalInput: 140,
        totalOutput: 120,
        achievementRate: 80,
        py: 98,
        fpy: 97,
        defectCount: 2,
        sevenDayDefectWip: 3,
        hasData: true,
      }],
      projectUphSummary: [{ projectCode: 'DEMO01', sscodeQty: 1, uph: 320 }],
      kpis: { openLineCount: 1, achievementRate: 0.8 },
    },
  })
  assert.equal(result.productionRows[0]?.lineCode, '23F01')
  assert.equal(result.productionRows[0]?.plannedQty, 200)
  assert.equal(result.productionRows[0]?.currentInput, 140)
  assert.equal(result.productionRows[0]?.sevenDayDefectWip, 3)
  assert.deepEqual(result.projectParams, [{ project: 'DEMO01', lineCount: 1, uph: 320 }])
  assert.equal(result.kpis?.lineCount, 1)
  assert.equal(result.kpis?.achievementRate, 0.8)
})

test('line achievement inherits its project when the chart payload omits it', () => {
  const result = mapCentralControlRealtimePayload({
    productionRows: [{ sscode: '34S01', projectCode: 'P15X', currentTarget: 100, currentOutput: 95 }],
    lineAchievement: [{ lineCode: '34S01', target: 100, actual: 95, rate: 95 }],
  })
  assert.equal(result.lineAchievement[0]?.project, 'P15X')
})
