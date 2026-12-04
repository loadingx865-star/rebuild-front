import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { mapZeroDefectSummaryToViewModel } from '../src/api/legacyDashboardSnapshots.ts'

const summary = (greenCount?: number) => ({
  ttMetrics: {
    thresholds: { upph: 6, min: 6, max: 7, large: 9, maxcount: 1 },
    timeBuckets: [
      { startTime: 800, displayColumn: '08:00', seq: 1 },
      { startTime: 810, displayColumn: '08:10', seq: 2 },
      { startTime: 820, displayColumn: '08:20', seq: 3 },
      { startTime: 830, displayColumn: '08:30', seq: 4 },
      { startTime: 840, displayColumn: '08:40', seq: 5 },
    ],
    ttProcesses: [{
      opcode: 'OP1', redCount: 1, yellowCount: 1, ...(greenCount === undefined ? {} : { greenCount }),
      cells: [5, 6, 7, 8, 10].map((passNum) => ({ passNum })),
    }],
  },
})
const row = (greenCount?: number) => mapZeroDefectSummaryToViewModel(
  {}, summary(greenCount), { line: '24S08', taktMinutes: 10 },
).beatAchievementData?.[0]

assert.equal(row(3)?.greenLightCount, 3, 'use the backend green count independently of yellow and cell fallback')
assert.equal(row(0)?.greenLightCount, 0, 'a real zero must not fall back')
assert.equal(row()?.greenLightCount, 2, 'older payloads count both green boundaries and exclude red/yellow/white')
assert.equal(row()?.yellowLightCount, 1)
const view = readFileSync(new URL('../src/views/dashboard/ZeroDefectDashboard.vue', import.meta.url), 'utf8')
assert.ok(view.includes('<th>绿灯次数</th>'))
assert.ok(view.includes('{{ getGreenLightCount(item) }}'))
assert.ok(!view.includes('getYellowLightCount'))
console.log('ok - zero-defect green counts, legacy fallback and displayed field')
