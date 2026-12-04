import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import ts from 'typescript'
import postcss from 'postcss'
import * as echarts from 'echarts'
import { chartColors, chartRgba, lineChartPalette } from '../src/config/chartColors.ts'
import {
  classifyZeroDefectBeatGoodQtyCellTone,
  collectZeroDefectBeatZeroColumns,
  classifyZeroDefectDtCellTone,
  classifyZeroDefectDefectCellTone,
  isZeroDefectMaintenanceTime,
  mapZeroDefectSummaryToViewModel,
  buildZeroDefectInputOutputTimeLabels,
  normalizeZeroDefectHourlyBucketLabel,
  parseZeroDefectHourlyBucketStartMinutes,
  resolveZeroDefectPortalTaktMinutes,
  resampleZeroDefectSeries,
} from '../src/api/legacyDashboardSnapshots.ts'
import { buildZeroDefectMockSnapshot } from '../src/api/mock/data/zeroDefect.ts'
import { listMissingZeroDefectRequiredFilters, resolveZeroDefectRouteId, resolveZeroDefectProcessSectionDisplay, buildZeroDefectPortalQuery, type ZeroDefectRouteRecord } from '../src/api/kbn06ZeroDefectPortalFilters.ts'

function test(name: string, fn: () => void): void {
  try {
    fn()
    console.log(`ok - ${name}`)
  } catch (error) {
    console.error(`fail - ${name}`)
    throw error
  }
}

test('投入产出柱图的 0 标签在 x 轴正上方，全零数据仍展示，空数据保持空态', () => {
  const source = readFileSync(new URL('../src/views/dashboard/ZeroDefectDashboard.vue', import.meta.url), 'utf8')
  const start = source.indexOf('const inputOutputBarLayout = computed')
  const end = source.indexOf('\nconst DEMO_METRICS_DATA', start)
  assert.ok(start > 0 && end > start)
  const code = ts.transpileModule(source.slice(start, end) + '\nglobalThis.option = inputOutputChartOption.value;', {
    compilerOptions: { target: ts.ScriptTarget.ES2022 },
  }).outputText
  for (const [tier, width, height] of [['tight', 640, 260], ['normal', 900, 340], ['spacious', 1200, 420]] as const) {
    const chart = echarts.init(null, null, { renderer: 'svg', ssr: true, width, height })
    try {
      for (const samples of [
        [[0, 250], [250, 0], [0, 0], [60, 95], [180, 180]],
        [[0, 0], [0, 0]],
        [],
      ]) {
        const context = vm.createContext({
          computed: (fn: () => unknown) => ({ get value() { return fn() } }),
          inputOutputChartData: { value: { times: samples.map((_, index) => `T${index}`), input: samples.map(row => row[0]), output: samples.map(row => row[1]) } },
          chartStandardLine: { value: 200 }, layoutTier: { value: tier },
          chartColors, chartRgba, lineChartPalette, resolveInputOutputAxisLabelInterval: () => 0,
        })
        vm.runInContext(code, context)
        const option = context.option
        chart.setOption({ ...option, animation: false }, true)
        const model = (chart as any).getModel()
        for (let seriesIndex = 0; seriesIndex < 2; seriesIndex++) {
          const data = model.getSeriesByIndex(seriesIndex).getData()
          assert.equal(data.count(), samples.length, '全零数据不得被当成空数据隐藏')
          for (let index = 0; index < samples.length; index++) {
            const bar = data.getItemGraphicEl(index)
            const text = bar.getTextContent()
            const bounds = text.getBoundingRect().clone()
            bounds.applyTransform(text.getComputedTransform())
            const value = samples[index]![seriesIndex]!
            assert.equal(String(text.style.text), String(value))
            assert.ok(bounds.y >= 0 && bounds.y + bounds.height < height, '标签不得被裁切')
            if (value === 0) {
              const baseline = Number(chart.convertToPixel({ yAxisIndex: 0 }, 0))
              assert.ok(Math.abs(bounds.y + bounds.height - (baseline - 4)) < 1, '0 标签底边须在 x 轴正上方 4px')
              assert.ok(bounds.y > option.grid.top, '0 标签不得放到绘图区顶部')
            } else {
              const partner = samples[index]![1 - seriesIndex]!
              const drop = Math.max(value, partner) >= 100 && (value < partner || (value === partner && seriesIndex === 0)) ? 26 : 0
              assert.ok(Math.abs(bounds.y + bounds.height - (Number(chart.convertToPixel({ yAxisIndex: 0 }, value)) - 4 + drop)) < 1, '非零标签保持柱顶和原有错位规则')
            }
          }
        }
      }
    } finally {
      chart.dispose()
    }
  }
})

test('requested zero-defect takt stays numeric for native-bucket comparison', () => {
  assert.equal(resolveZeroDefectPortalTaktMinutes({ taktMinutes: '5' }), 5)
  assert.equal(resolveZeroDefectPortalTaktMinutes({ taktMinutes: '10' }), 10)
})

test('TT detail cells keep raw passNum and backend red/yellow counts', () => {
  const view = mapZeroDefectSummaryToViewModel(
    { components: { summary: {} } },
    {
      overview: {
        mocode: 'MO-001',
        sscode: 'N4SMT01',
        totalInput: 240,
        totalOutput: 228,
        mustInput: 13,
        mustOutput: 13,
        mustInputGap: 227,
        mustOutputGap: 215,
        achievementRatePercent: 90,
        upphValue: 12,
        lineUph: 30,
        standardCycleSeconds: 480,
        cycleTimeSnCount: 4,
        workHours: 6,
        standCycleTime: 480,
        manCountDirect: 43,
        stdOutput: 77,
      },
      hourlyChart: [
        { bucket: '8-9', inputQty: 120, outputQty: 110 },
        { bucket: '9-10', inputQty: 120, outputQty: 118 },
      ],
      ttMetrics: {
        thresholds: { upph: 6, max: 7, min: 6, large: 9, maxcount: 4 },
        summary: {
          lxok: 0,
          sumok: 1,
          sumFty: '91.67%',
          sumdt: '3',
          dtmax: '95.00%',
          avge: '66.67%',
          cqy: '68.75%',
          ngqty: 2,
        },
        timeBuckets: [
          { startTime: 800, displayColumn: '08:00', seq: 1 },
          { startTime: 810, displayColumn: '08:10', seq: 2 },
        ],
        ttProcesses: [
          {
            opcode: 'SPI_A',
            redCount: 1,
            yellowCount: 0,
            greenCount: 1,
            achievementPercent: '50.00%',
            cells: [
              { displayColumn: '08:00', passNum: 3 },
              { displayColumn: '08:10', passNum: 2 },
            ],
          },
        ],
        dtProcesses: [
          {
            opcode: 'SPI_A',
            monitorDevice: 'SPI',
            lossQty: 4,
            dtPercent: '10.00%',
            cells: [
              { displayColumn: '08:00', passNum: 3 },
              { displayColumn: '08:10', passNum: 1 },
            ],
          },
        ],
        fpyProcesses: [
          {
            opcode: 'AOI1_A',
            defectQty: 8,
            ftyPercent: '99.00%',
            cells: [
              { displayColumn: '08:00', passNum: 2 },
              { displayColumn: '08:10', passNum: 0 },
            ],
          },
        ],
        moList: [
          {
            mocode: 'MO-001',
            itemCode: 'ITEM01',
            project: 'DHI_P784_D30_128G_BLUE',
            itemName: 'legacy-item-name',
            planQty: 1000,
            achievementRatePercent: '22.80%',
          },
        ],
      },
    },
    { line: 'N4SMT01', taktMinutes: 10 },
  )

  const beat = view.beatAchievementData?.[0] as Record<string, unknown>
  assert.equal(beat.station, 'SPI_A')
  assert.deepEqual(beat.rates, [3, 2])
  assert.equal(beat.redLightCount, 1)
  assert.equal(beat.yellowLightCount, 0)
  assert.equal(beat.greenLightCount, 1)
  assert.equal(beat.achievementRate, 50)

  assert.equal(view.statisticsData?.cumulativeInput, 240)
  assert.equal(view.statisticsData?.cumulativeInputGap, 227)
  assert.equal(view.statisticsData?.cumulativeOutputGap, 215)
  assert.equal(view.statisticsData?.cumulativeMustInput, 13)
  assert.equal(view.statisticsData?.cumulativeCapacity, 13)
  assert.equal(view.metricsData?.currentShiftCqy, 68.75)
  assert.equal(view.statisticsData?.upphAchievementRate, 126.67)
  assert.equal(view.bubbleMetrics?.chartStandardLine, 30)
  assert.equal(view.bubbleMetrics?.uph, 30)
  assert.equal(view.metricsData?.currentShiftBeatTotal, 1)
  assert.equal(view.metricsData?.currentShiftBeat达标Count, 0)
  assert.equal(view.metricsData?.achievementLine, 2)
  assert.equal(view.metricsData?.totalBlocks, 2)
  assert.equal(view.metricsData?.standardValue, 6)
  assert.equal(view.metricsData?.offline, 6)
  assert.equal(view.metricsData?.online, 7)
  assert.deepEqual(view.inputOutputData?.times, ['8:00-9:00', '9:00-10:00'])
  assert.deepEqual(view.inputOutputData?.input, [120, 120])
  assert.equal(view.bubbleMetrics?.beat, 120)
  assert.equal(view.topInfo?.model, 'DHI_P784_D30_128G_BLUE')
})

test('statistics follow C# ShowChart hourly sums and recomputed gaps', () => {
  const view = mapZeroDefectSummaryToViewModel(
    { components: { summary: {} } },
    {
      overview: {
        totalInput: 2932,
        totalOutput: 2800,
        mustInput: 2148,
        mustInputGap: 784,
        mustOutputGap: 652,
        workHours: 6,
        upphValue: 358,
        standardCycleSeconds: 40.2,
        cycleTimeSnCount: 4,
      },
      hourlyChart: [
        { bucket: '8-9', inputQty: 767, outputQty: 700 },
        { bucket: '9-10', inputQty: 2165, outputQty: 2100 },
      ],
      ttMetrics: { thresholds: { maxcount: 4 }, summary: {}, ttProcesses: [] },
    },
    { line: 'N4SMT01' },
  )

  assert.equal(view.statisticsData?.cumulativeInput, 2932)
  assert.equal(view.statisticsData?.cumulativeOutput, 2800)
  assert.equal(view.statisticsData?.cumulativeMustInput, 2148)
  assert.equal(view.statisticsData?.cumulativeInputGap, 784)
  assert.equal(view.statisticsData?.cumulativeOutputGap, 652)
})

test('UPPH achievement follows C# ShowChart formula with cycleTimeSnCount=4 and ceil(workHours)', () => {
  const view = mapZeroDefectSummaryToViewModel(
    { components: { summary: {} } },
    {
      overview: {
        totalOutput: 3215,
        cycleTimeSnCount: 4,
        standardCycleSeconds: 40.22,
        workHours: 8,
        upphPercent: '112.25%',
      },
      hourlyChart: [{ bucket: '8-9', inputQty: 0, outputQty: 3215 }],
      ttMetrics: { thresholds: { maxcount: 4 }, summary: {}, ttProcesses: [] },
    },
    { line: 'N4SMT01' },
  )

  assert.equal(view.statisticsData?.cumulativeOutput, 3215)
  assert.equal(view.statisticsData?.upphAchievementRate, 112.25)
})

test('chart standard line uses C# plan UPPH not manpower-adjusted upphValue', () => {
  const view = mapZeroDefectSummaryToViewModel(
    { components: { summary: {} } },
    {
      overview: {
        standardCycleSeconds: 40.5,
        cycleTimeSnCount: 4,
        lineUph: 355,
        upphValue: 119,
        workHours: 6,
      },
      hourlyChart: [{ bucket: '8-9', inputQty: 100, outputQty: 90 }],
      ttMetrics: { thresholds: { maxcount: 4 }, summary: {}, ttProcesses: [] },
    },
    { line: 'N4SMT01' },
  )

  assert.equal(view.bubbleMetrics?.chartStandardLine, 355)
  assert.equal(view.bubbleMetrics?.uph, 355)
  assert.equal(view.bubbleMetrics?.upph, 119)
})

test('N4SMT01 DAY C# ShowChart reference totals and hourly first-opcode inputs', () => {
  const csharpHourly = [
    { bucket: '8-9', inputQty: 116, outputQty: 68 },
    { bucket: '9-10', inputQty: 344, outputQty: 336 },
    { bucket: '10-11', inputQty: 304, outputQty: 304 },
    { bucket: '11-12', inputQty: 328, outputQty: 320 },
    { bucket: '12-13', inputQty: 256, outputQty: 224 },
    { bucket: '13-14', inputQty: 324, outputQty: 364 },
    { bucket: '14-15', inputQty: 336, outputQty: 336 },
    { bucket: '15-16', inputQty: 276, outputQty: 252 },
    { bucket: '16-17', inputQty: 324, outputQty: 320 },
    { bucket: '17-18', inputQty: 348, outputQty: 352 },
    { bucket: '18-19', inputQty: 329, outputQty: 339 },
  ]
  const view = mapZeroDefectSummaryToViewModel(
    { components: { summary: {} } },
    {
      overview: {
        totalInput: 3285,
        totalOutput: 3215,
        mustInput: 3222,
        mustInputGap: 63,
        mustOutputGap: -7,
        upphPercent: '99.77%',
        lineUph: 358,
        upphValue: 119,
        standardCycleSeconds: 40.22,
        cycleTimeSnCount: 4,
        manCountDirect: 3,
        workHours: 9,
      },
      hourlyChart: csharpHourly,
      ttMetrics: {
        thresholds: { maxcount: 4, upph: 14, min: 12, max: 16, large: 17 },
        summary: {
          avge: '50.35%',
          sumFty: '96.10%',
          cqy: '74.96%',
          sumok: 8,
          lxok: 1,
          sumdt: '141',
          dtmax: '78.00%',
          ngqty: 26,
        },
        ttProcesses: [],
      },
    },
    { line: 'N4SMT01', taktMinutes: 10 },
  )

  assert.equal(view.statisticsData?.cumulativeInput, 3285)
  assert.equal(view.statisticsData?.cumulativeOutput, 3215)
  assert.equal(view.statisticsData?.cumulativeMustInput, 3222)
  assert.equal(view.statisticsData?.cumulativeInputGap, 63)
  assert.equal(view.statisticsData?.cumulativeOutputGap, -7)
  assert.equal(view.statisticsData?.upphAchievementRate, 99.77)
  assert.equal(view.bubbleMetrics?.chartStandardLine, 358)
  assert.deepEqual(view.inputOutputData?.input, csharpHourly.map((row) => row.inputQty))
  assert.deepEqual(view.inputOutputData?.output, csharpHourly.map((row) => row.outputQty))
})

test('TT detail resamples 5-minute buckets to 10-minute portal takt', () => {
  const buckets = [
    { startTime: 800, displayColumn: '08:00' },
    { startTime: 805, displayColumn: '08:05' },
    { startTime: 810, displayColumn: '08:10' },
    { startTime: 815, displayColumn: '08:15' },
  ]
  const resampled = resampleZeroDefectSeries(buckets, [3, 2, 4, 1], 10)
  assert.deepEqual(resampled.labels, ['08:00', '08:10'])
  assert.deepEqual(resampled.values, [5, 5])

  const view = mapZeroDefectSummaryToViewModel(
    { components: { summary: {} } },
    {
      overview: { mocode: 'MO-001', sscode: 'N4SMT01' },
      hourlyChart: [],
      ttMetrics: {
        thresholds: { upph: 6, max: 7, min: 6, large: 9, maxcount: 4 },
        summary: {},
        timeBuckets: buckets.map((bucket, index) => ({ ...bucket, seq: index + 1 })),
        ttProcesses: [
          {
            opcode: 'SPI_A',
            cells: buckets.map((bucket, index) => ({
              displayColumn: bucket.displayColumn,
              passNum: [3, 2, 4, 1][index],
            })),
          },
        ],
        dtProcesses: [],
        fpyProcesses: [],
      },
    },
    { line: 'N4SMT01', taktMinutes: '10' },
  )

  assert.deepEqual(view.tableBucketLabels, ['08:00', '08:10'])
  assert.deepEqual(view.beatAchievementData?.[0]?.rates, [5, 5])
})

test('TT detail keeps 5-minute buckets when portal takt is 5', () => {
  const view = mapZeroDefectSummaryToViewModel(
    { components: { summary: {} } },
    {
      overview: { mocode: 'MO-001', sscode: 'N4SMT01' },
      hourlyChart: [],
      ttMetrics: {
        thresholds: { upph: 6, max: 7, min: 6, large: 9, maxcount: 4 },
        summary: {},
        timeBuckets: [
          { startTime: 800, displayColumn: '08:00', seq: 1 },
          { startTime: 805, displayColumn: '08:05', seq: 2 },
        ],
        ttProcesses: [
          {
            opcode: 'SPI_A',
            cells: [
              { displayColumn: '08:00', passNum: 3 },
              { displayColumn: '08:05', passNum: 2 },
            ],
          },
        ],
        dtProcesses: [],
        fpyProcesses: [],
      },
    },
    { line: 'N4SMT01', taktMinutes: '5' },
  )

  assert.deepEqual(view.tableBucketLabels, ['08:00', '08:05'])
  assert.deepEqual(view.beatAchievementData?.[0]?.rates, [3, 2])
})

test('TT detail never fabricates 5-minute counts from a 10-minute source bucket', () => {
  const buckets = [
    { startTime: 800, displayColumn: '08:00' },
    { startTime: 810, displayColumn: '08:10' },
  ]
  const resampled = resampleZeroDefectSeries(buckets, [3, 5], 5)
  assert.deepEqual(resampled.labels, ['08:00', '08:10'])
  assert.deepEqual(resampled.values, [3, 5])
  assert.equal(resampled.values.some((value) => !Number.isInteger(value)), false)
})

test('statistics prefer backend overview gaps and upphPercent over frontend recompute', () => {
  const view = mapZeroDefectSummaryToViewModel(
    { components: { summary: {} } },
    {
      overview: {
        totalInput: 3285,
        totalOutput: 3215,
        mustInput: 3222,
        mustInputGap: 63,
        mustOutputGap: -7,
        upphPercent: '99.77%',
        workHours: 9,
        cycleTimeSnCount: 4,
        standardCycleSeconds: 40.22,
      },
      hourlyChart: [{ bucket: '8-9', inputQty: 9999, outputQty: 8888 }],
      ttMetrics: { thresholds: { maxcount: 4 }, summary: {}, ttProcesses: [] },
    },
    { line: 'N4SMT01' },
  )

  assert.equal(view.statisticsData?.cumulativeInput, 3285)
  assert.equal(view.statisticsData?.cumulativeOutput, 3215)
  assert.equal(view.statisticsData?.cumulativeInputGap, 63)
  assert.equal(view.statisticsData?.cumulativeOutputGap, -7)
  assert.equal(view.statisticsData?.upphAchievementRate, 99.77)
})

test('listMissingZeroDefectRequiredFilters requires base through line', () => {
  assert.deepEqual(listMissingZeroDefectRequiredFilters({}), [
    '基地',
    '账套',
    '制造部',
    '生产车间',
    '线体',
  ])
  assert.deepEqual(
    listMissingZeroDefectRequiredFilters({
      base: 'LCT',
      department: 'LCT_MESNCSMT',
      workshop: 'SMT',
      process: 'N4',
      line: 'N4SMT01',
    }),
    [],
  )
  assert.deepEqual(
    listMissingZeroDefectRequiredFilters({
      base: 'LCT',
      department: 'LCT_MESNCSMT',
    }),
    ['制造部', '生产车间', '线体'],
  )
})

test('resolveZeroDefectRouteId ignores stale routeId when line changes', () => {
  const routes: ZeroDefectRouteRecord[] = [
    {
      routeId: 'KBN06_LCT_MESNCSMT_N4SMT01_DAY',
      factoryCode: 'LCT_MESNCSMT',
      sscode: 'N4SMT01',
      shiftCode: 'DAY',
    },
    {
      routeId: 'KBN06_LCT_MESNCSMT_N4SMT02_DAY',
      factoryCode: 'LCT_MESNCSMT',
      sscode: 'N4SMT02',
      shiftCode: 'DAY',
    },
  ]

  assert.equal(
    resolveZeroDefectRouteId(routes, {
      routeId: 'KBN06_LCT_MESNCSMT_N4SMT01_DAY',
      line: 'N4SMT02',
    }),
    'KBN06_LCT_MESNCSMT_N4SMT02_DAY',
  )
})

test('resolveZeroDefectRouteId for 南昌基地制造二部 NA2F08', () => {
  const routes: ZeroDefectRouteRecord[] = [
    {
      routeId: 'KBN06_LCT_MESNCHW_NA2F08_DAY',
      factoryCode: 'LCT_MESNCHW',
      bigsscode: '制造二部',
      segcode: 'NCFA',
      sscode: 'NA2F08',
      shiftCode: 'DAY',
    },
  ]

  assert.equal(
    resolveZeroDefectRouteId(routes, {
      base: '南昌',
      department: '南昌基地制造二部',
      workshop: '制造二部',
      process: 'NCFA',
      line: 'NA2F08',
    }),
    'KBN06_LCT_MESNCHW_NA2F08_DAY',
  )
})

test('empty WIP snapshot maps to zero statistics without losing line context', () => {
  const view = mapZeroDefectSummaryToViewModel(
    {
      schemaVersion: 'snapshot-schema-v1',
      sourceUpdatedAt: '2026-09-03T08:00:00Z',
      components: { summary: { rowCount: 1 } },
    },
    {
      overview: {
        sscode: 'NA2F08',
        mocode: '',
        totalInput: 0,
        totalOutput: 0,
        mustInput: 0,
      },
      hourlyChart: [],
      ttMetrics: {
        thresholds: { maxcount: 4 },
        summary: {},
        ttProcesses: [],
        dtProcesses: [],
        fpyProcesses: [],
      },
    },
    { line: 'NA2F08', routeId: 'KBN06_LCT_MESNCHW_NA2F08_DAY' },
  )

  assert.equal(view.topInfo?.line, 'NA2F08')
  assert.equal(view.statisticsData?.cumulativeInput, 0)
  assert.equal(view.statisticsData?.cumulativeOutput, 0)
  assert.equal(view.statisticsData?.upphAchievementRate, 0)
  assert.equal(view.metricsData?.currentShiftDefectCount, 0)
  assert.deepEqual(view.inputOutputData?.times, [])
})

test('processSectionDisplay echoes process when line selected and stays out of portal query', () => {
  assert.equal(
    resolveZeroDefectProcessSectionDisplay({ line: 'NA2F08', process: 'SMT-1' }),
    'SMT-1',
  )
  assert.equal(resolveZeroDefectProcessSectionDisplay({ process: 'SMT-1' }), '')
  assert.equal(resolveZeroDefectProcessSectionDisplay({ line: 'NA2F08' }), '')

  const routes: ZeroDefectRouteRecord[] = [{
    routeId: 'KBN06_LCT_MESNCHW_NA2F08_DAY',
    factoryCode: 'LCT_MESNCHW',
    sscode: 'NA2F08',
    bigsscode: '制造一部',
    segcode: 'SMT-1',
  }]
  const query = buildZeroDefectPortalQuery(routes, {
    base: '南昌',
    department: '南昌SMT',
    workshop: '制造一部',
    process: 'SMT-1',
    line: 'NA2F08',
    processSectionDisplay: 'SMT-1',
  })
  assert.equal(query.process, 'SMT-1')
  assert.equal(query.line, 'NA2F08')
  assert.equal('processSectionDisplay' in query, false)
})

test('hourly chart bucket labels normalize to minute clock ranges', () => {
  assert.deepEqual(
    buildZeroDefectInputOutputTimeLabels([
      { bucket: '8:00' },
      { bucket: '8:05' },
    ], 5),
    ['8:00-8:05', '8:05-8:10'],
  )
  assert.deepEqual(
    buildZeroDefectInputOutputTimeLabels([{ bucket: '8-9' }, { bucket: '9-10' }], 10),
    ['8:00-9:00', '9:00-10:00'],
  )
  assert.deepEqual(
    buildZeroDefectInputOutputTimeLabels([
      { bucket: '8.0-9.0' },
      { bucket: '7.833333333-8.833333333' },
    ], 10),
    ['8:00-9:00', '7:50-8:50'],
  )
  assert.deepEqual(
    buildZeroDefectInputOutputTimeLabels([
      { bucket: '8:0-9:0' },
      { bucket: '7:5-8:5' },
    ], 10),
    ['8:00-9:00', '7:05-8:05'],
  )
  assert.deepEqual(
    buildZeroDefectInputOutputTimeLabels(
      [{ bucket: '8-9' }, { bucket: '9:0-10:0' }, { bucket: '10.0-11.0' }],
      10,
      [{ startTime: 820 }],
    ),
    ['8:20-9:20', '9:20-10:20', '10:20-11:20'],
  )
  assert.deepEqual(
    buildZeroDefectInputOutputTimeLabels([{ bucket: '8:0-9:0', startTime: 820 }], 10),
    ['8:20-9:20'],
  )
  assert.equal(parseZeroDefectHourlyBucketStartMinutes({ bucket: '8:60-9:0' }), null)
  assert.equal(normalizeZeroDefectHourlyBucketLabel({ bucket: '8:05' }), '8:05')
  assert.equal(normalizeZeroDefectHourlyBucketLabel({ bucket: '8-9' }), '8:00')
  assert.equal(normalizeZeroDefectHourlyBucketLabel({ startTime: 805 }), '8:05')
})

test('hourly chart keeps a non-whole-hour shift boundary', () => {
  assert.deepEqual(
    buildZeroDefectInputOutputTimeLabels([
      { bucket: '7:50-8:50' },
      { bucket: '8:50-9:50' },
    ], 10),
    ['7:50-8:50', '8:50-9:50'],
  )
})

test('维护时间按业务口径「=1」判定（旧实现 >=1 会把 >1 当成维护时段）', () => {
  assert.equal(isZeroDefectMaintenanceTime([1, 0, 2, undefined], 0), true)
  assert.equal(isZeroDefectMaintenanceTime([1, 0, 2, undefined], 1), false)
  assert.equal(isZeroDefectMaintenanceTime([1, 0, 2, undefined], 2), false, '2 不是维护（旧 >=1 会误判）')
  assert.equal(isZeroDefectMaintenanceTime([1, 0, 2, undefined], 3), false, '空值不算维护')
  assert.equal(isZeroDefectMaintenanceTime(1, 0), true, '标量写法也支持')
})

test('beat good-qty cell tones follow 惠州/南昌 threshold rules（对齐业务 + 蓝图）', () => {
  const beatThresholds = { lowerLimit: 6, upperLimit: 7 }
  // 单个 0 按阈值判色，整行合计为 0 也使用深灰。
  assert.equal(classifyZeroDefectBeatGoodQtyCellTone(0, false, beatThresholds), 'dark-gray')
  assert.equal(classifyZeroDefectBeatGoodQtyCellTone(0, false, beatThresholds, { rowTotalIsZero: true }), 'dark-gray')
  assert.equal(
    classifyZeroDefectBeatGoodQtyCellTone(5, false, beatThresholds, { rowTotalIsZero: true }),
    'dark-gray',
    '该工序整行时段之和为 0 → 整行深灰',
  )
  assert.equal(classifyZeroDefectBeatGoodQtyCellTone(0, false, { lowerLimit: 0, upperLimit: 7 }, { rowTotalIsZero: true }), 'dark-gray', '整行合计为 0 时独立于下限判断')
  assert.equal(classifyZeroDefectBeatGoodQtyCellTone(0, true, beatThresholds, { rowTotalIsZero: true }), 'transparent', '维护优先于整行合计为 0')
  // 分档
  assert.equal(classifyZeroDefectBeatGoodQtyCellTone(5, false, beatThresholds), 'dark-gray')
  assert.equal(classifyZeroDefectBeatGoodQtyCellTone(8, false, beatThresholds), 'dark-green')
  assert.equal(classifyZeroDefectBeatGoodQtyCellTone(6, false, beatThresholds), 'green')
  assert.equal(classifyZeroDefectBeatGoodQtyCellTone(7, false, beatThresholds), 'green')
  // 维护时段（=1）→ 透明，且**优先于**其余一切
  assert.equal(classifyZeroDefectBeatGoodQtyCellTone(5, true, beatThresholds), 'transparent')
  assert.equal(
    classifyZeroDefectBeatGoodQtyCellTone(0, true, beatThresholds, { columnAllZero: true }),
    'transparent',
    '维护优先于灰色',
  )
  // 业务追加条款：同一时段所有展示工序值全为 0 → 灰 rgb(217,217,217)
  assert.equal(
    classifyZeroDefectBeatGoodQtyCellTone(0, false, beatThresholds, { columnAllZero: true }),
    'gray',
  )
  assert.equal(
    classifyZeroDefectBeatGoodQtyCellTone(9, false, beatThresholds, { columnAllZero: true }),
    'dark-green',
    '非零数值不能被全零标记覆盖',
  )
  // 空值不涂色
  assert.equal(classifyZeroDefectBeatGoodQtyCellTone(undefined, false, beatThresholds), 'transparent')
})

test('节拍全零列只包含各工序均明确为 0 的时段，空值不算 0', () => {
  assert.deepEqual([...collectZeroDefectBeatZeroColumns([[0, 2, 0], [0, 0, 0], [0, 12, null]])], [0])
  assert.deepEqual([...collectZeroDefectBeatZeroColumns([['0', 0], [0]])], [0])
  assert.deepEqual([...collectZeroDefectBeatZeroColumns([[0], undefined])], [])
  assert.deepEqual([...collectZeroDefectBeatZeroColumns([[null, '', ' ', undefined]])], [])
  assert.deepEqual([...collectZeroDefectBeatZeroColumns([])], [])
  const thresholds = { lowerLimit: 6, upperLimit: 7 }
  assert.equal(classifyZeroDefectBeatGoodQtyCellTone(undefined, false, thresholds, { rowTotalIsZero: true, columnAllZero: true }), 'transparent')
  assert.equal(classifyZeroDefectBeatGoodQtyCellTone(0, false, thresholds, { rowTotalIsZero: true, columnAllZero: true }), 'gray')
  assert.equal(classifyZeroDefectBeatGoodQtyCellTone(0, false, { lowerLimit: 0, upperLimit: 7 }), 'green')
})

test('零缺陷模拟快照经实际映射覆盖全部背景色、空值与维护标记', () => {
  const snapshot = buildZeroDefectMockSnapshot() as any
  const summary = snapshot.components.summary
  const view = mapZeroDefectSummaryToViewModel(snapshot, summary, { taktMinutes: '10' }) as any
  const rows = view.beatAchievementData
  const zeroColumns = collectZeroDefectBeatZeroColumns(rows.map((row: any) => row.goodQuantities))
  assert.deepEqual([...zeroColumns], [6, 11], '有一个空值的时段不能误判成全零')
  assert.equal(rows[0].goodQuantities[7], null, '良品空值必须保留')
  assert.equal(view.dtWorkOrderData[0].counts[3], null, 'DT 空值必须保留')
  assert.equal(view.firstPassDefectData[0].counts[3], null, '不良空值必须保留')
  const thresholds = { lowerLimit: view.metricsData.offline, upperLimit: view.metricsData.online }
  assert.deepEqual(thresholds, { lowerLimit: 20, upperLimit: 35 })
  const tones = rows.flatMap((row: any) => row.goodQuantities.map((qty: number | null, index: number) =>
    classifyZeroDefectBeatGoodQtyCellTone(qty ?? undefined, isZeroDefectMaintenanceTime(row.maintenanceTimes, index), thresholds, {
      columnAllZero: zeroColumns.has(index),
      rowTotalIsZero: row.goodQuantities.filter((value: number | null) => value !== null).reduce((sum: number, value: number) => sum + value, 0) === 0,
    }),
  ))
  assert.deepEqual([...new Set(tones)].sort(), ['dark-gray', 'dark-green', 'gray', 'green', 'transparent'].sort())
  assert.equal(rows[0].maintenanceTimes[8], 1)
  assert.equal(rows[0].maintenanceTimes[9], 2)

  // 5 分钟接口桶合并为 10 分钟时，全空桶仍空，部分有效的桶只累加有效值。
  summary.ttMetrics.timeBuckets = [0, 5, 10, 15].map((minute) => ({ startTime: 800 + minute, displayColumn: `08:${String(minute).padStart(2, '0')}` }))
  const counts = [null, null, null, 5]
  const cells = counts.map((value) => ({ passNum: value, goodQty: value, maintainTime: 0 }))
  summary.ttMetrics.ttProcesses = [{ opcode: '空值合并', cells }]
  summary.ttMetrics.dtProcesses = [{ opcode: '空值合并', cells }]
  summary.ttMetrics.fpyProcesses = [{ opcode: '空值合并', cells }]
  const merged = mapZeroDefectSummaryToViewModel(snapshot, summary, { taktMinutes: '10' }) as any
  assert.deepEqual(merged.beatAchievementData[0].goodQuantities, [null, 5])
  assert.deepEqual(merged.dtWorkOrderData[0].counts, [null, 5])
  assert.deepEqual(merged.firstPassDefectData[0].counts, [null, 5])
})

test('DT loss cell tones follow threshold rules', () => {
  assert.equal(classifyZeroDefectDtCellTone(3, false), 'dark-gray')
  assert.equal(classifyZeroDefectDtCellTone(0, false), 'green')
  assert.equal(classifyZeroDefectDtCellTone(-1, false), 'green')
  assert.equal(classifyZeroDefectDtCellTone(undefined, true), 'transparent')
  assert.equal(classifyZeroDefectDtCellTone(undefined, false), 'green')
  assert.equal(classifyZeroDefectDtCellTone(3, true), 'transparent')
})

test('defect qty cell tones follow 业务四条分支（不再是「>0 即深绿」）', () => {
  const thresholds = { lowerLimit: 2, upperLimit: 5, highestUpperLimit: 10 }
  // 不良=0 或为空 → 绿
  assert.equal(classifyZeroDefectDefectCellTone(0, false, false, thresholds), 'green')
  assert.equal(classifyZeroDefectDefectCellTone(undefined, true, false, thresholds), 'green')
  // 不良 < 下限（且 ≠0）→ 深绿
  assert.equal(classifyZeroDefectDefectCellTone(1, false, false, thresholds), 'dark-green')
  // 区间内 / (上限, 最高上限] / > 最高上限 → 均为绿
  assert.equal(classifyZeroDefectDefectCellTone(3, false, false, thresholds), 'green')
  for (const value of [2, 5, 10]) {
    assert.equal(classifyZeroDefectDefectCellTone(value, false, false, thresholds), 'green')
  }
  assert.equal(classifyZeroDefectDefectCellTone(0, false, true, thresholds), 'transparent')
  assert.equal(classifyZeroDefectDefectCellTone(undefined, true, true, thresholds), 'transparent')
  assert.equal(classifyZeroDefectDefectCellTone(8, false, false, thresholds), 'green')
  assert.equal(classifyZeroDefectDefectCellTone(11, false, false, thresholds), 'green')
  // 维护时段 → 透明
  assert.equal(classifyZeroDefectDefectCellTone(3, false, true, thresholds), 'transparent')
})

test('零缺陷阈值颜色 CSS 与业务 RGB 一致（且 threshold-cell-gray 必须有样式）', () => {
  const source = readFileSync(new URL('../src/views/dashboard/ZeroDefectDashboard.vue', import.meta.url), 'utf8')
  const rule = (cls: string): string => {
    // ⚠️ 不能只 `match` 第一个含该类名的选择器：`... td.threshold-cell-red, ... td.threshold-cell-dark-green { color: #fff }`
    // 这种**选择器列表**会抢先命中（就是本仓踩过的「断言没绑到规则体」坑）。
    // 改为：取出所有以 `td.<cls>` 结尾的规则块，断言「带 background-color 的那块唯一」后再比色。
    const re = new RegExp('([^{}]*td\\.' + cls + ')\\s*\\{([^}]*)\\}', 'g')
    const blocks = [...source.matchAll(re)].map((match) => ({ body: match[2] }))
    assert.ok(blocks.length > 0, `${cls} 必须有 CSS 规则（不能被静默丢弃）`)
    const withBackground = blocks.filter((block) => /background-color/.test(block.body))
    assert.equal(withBackground.length, 1, `${cls} 带 background-color 的规则必须唯一`)
    return withBackground[0].body
  }
  assert.match(rule('threshold-cell-dark-gray'), /background-color:\s*rgb\(171 171 171\)/)
  assert.match(rule('threshold-cell-dark-green'), /background-color:\s*rgb\(35 148 92\)/)
  assert.match(rule('threshold-cell-green'), /background-color:\s*rgb\(0 174 96\)/)
  assert.match(rule('threshold-cell-gray'), /background-color:\s*rgb\(217 217 217\)/, '业务灰=217,217,217')
  assert.match(rule('threshold-cell-gray'), /color:\s*#ffffff/, '0 与其他数值同为白色文字')
  assert.ok(!source.includes("displayIdx!==0?"), '首列时段也必须按阈值判色')
})

test('input-output chart keeps wider major y-axis intervals', () => {
  const dashboard = readFileSync(new URL('../src/views/dashboard/ZeroDefectDashboard.vue', import.meta.url), 'utf8')
  assert.match(dashboard, /const INPUT_OUTPUT_Y_AXIS_MIN_INTERVAL = 200/)
  assert.match(dashboard, /const yAxisInterval = Math\.max\([\s\S]*?INPUT_OUTPUT_Y_AXIS_MIN_INTERVAL/)
  assert.match(dashboard, /max: yAxisMax,\s+interval: yAxisInterval,\s+splitNumber: INPUT_OUTPUT_Y_AXIS_TARGET_INTERVALS,/)
})

test('detail tables reserve four complete body rows and overview fills its grid track', () => {
  const dashboard = readFileSync(new URL('../src/views/dashboard/ZeroDefectDashboard.vue', import.meta.url), 'utf8')
  const portal = readFileSync(new URL('../src/views/Portal.vue', import.meta.url), 'utf8')
  const screenLayout = readFileSync(new URL('../src/layouts/ScreenLayout.vue', import.meta.url), 'utf8')
  assert.match(dashboard, /const DETAIL_VISIBLE_BODY_ROWS: Record<DetailTableKind, number> = \{\s+beat: 4,\s+dt: 4,\s+defect: 4,/)
  assert.match(dashboard, /const viewportBodyRows = maxBodyRows/)
  assert.match(dashboard, /grid-template-columns: minmax\(0, 1fr\)/)
  assert.match(dashboard, /grid-template-rows: repeat\(3, minmax\(0, 1fr\)\)/)
  assert.match(dashboard, /function resolveExactDetailRowHeight\(\): number \| null/)
  assert.match(dashboard, /function getDetailTableAvailableHeight\(wrapper: HTMLElement\): number \| null/)
  // 时间列恢复为与行高一致的正方形格，仍保留完整列与冻结列的布局。
  assert.match(dashboard, /const cellSize = sharedDetailRowHeight\.value[\s\S]*?const timeColWidth = cellSize/)
  assert.match(dashboard, /Math\.min\(cellSize, Math\.max\(0, availableTimeWidth - visibleCells \* cellSize\)\)/)
  assert.match(dashboard, /detailFrozenCol1Base \+ extraCol1/)
  assert.match(dashboard, /const deficit = cellSize - remainder/)
  assert.match(dashboard, /if \(borrowedCol1 >= detailFrozenCol1Content\) \{\s+extraCol1 = -deficit/)
  assert.match(dashboard, /detailFrozenCol1Content = col1/)
  assert.match(dashboard, /detailFrozenCol1Content = maxCols\[0\]/)
  // 字号按实测列宽自适应；有空间时与表格正文同号。
  assert.match(dashboard, /const timeCellFontSize = resolveTimeColumnFontSize\(wrapper, timeColWidth\)/)
  assert.match(dashboard, /function resolveTimeColumnFontSize\(wrapper: HTMLElement, cellWidth: number\): number \{/)
  assert.match(dashboard, /const TIME_CELL_FONT_GUTTER = 2/)
  /* R70 → R71：字距口径必须与**表内数字**一致。
   * R70 曾用 `-0.15em` 换空白，但实测每字符 6.93px vs 数字 11.6px（正常的 60%）
   * → 用户看到「标题挤到一起 / 像另一种字体」，已否。现在表头与时段数据格同为 `-0.02em`。
   *
   * 🔴 R72：选择器必须**三表拉平**（都写表类名）。构建时 lightningcss 会把
   * `dashboard-refresh.css` 里那条全局规则的 `:is(th,td)` 降级出 `:-webkit-any(th,td)` 版本，
   * 后者**多算一个类** → 特异性 (0,3,2) → **(0,4,2)**，正好压住「类数=4」的简写
   * `.section-2 .tech-table th:nth-child(n + 5)`（(0,4,1)）而压不住「类数=5」的 defect 分支。
   * 实测：构建产物里节拍/DT 表 padding 变 10px、标签溢出格子 +15.2px，只有一次不良数表正常。
   */
  assert.match(
    dashboard,
    /\.section-2 \.beat-table \.tech-table th:nth-child\(n \+ 5\),\s+\.section-2 \.dt-table \.tech-table th:nth-child\(n \+ 5\),\s+\.section-2 \.defect-table \.tech-table th:nth-child\(n \+ 4\) \{/,
  )
  assert.match(
    dashboard,
    /font-size: var\(--time-column-font-size, 15px\);[\s\S]{0,2600}?letter-spacing: -0\.02em;/,
  )
  assert.doesNotMatch(dashboard, /letter-spacing: -0\.15em;/)
  assert.doesNotMatch(dashboard, /Math\.min\(16, Math\.floor\(\(timeColWidth - 6\) \/ 2\.6\)\)/)
  assert.match(dashboard, /const tableWidth = effectiveFrozenWidth \+ timeColCount \* timeColWidth/)
  assert.match(dashboard, /--time-column-font-size/)
  assert.match(dashboard, /const title = card\.querySelector\(':scope > \.section-title'\)/)
  assert.match(dashboard, /remove its measured block from the row budget/)
  assert.match(dashboard, /a stale large row height must never overflow into the next card/)
  assert.match(dashboard, /detailSectionResizeObserver = new ResizeObserver\(\(\) => scheduleDetailTableLayoutSync\(true\)\)/)
  assert.match(dashboard, /align-items: stretch !important;/)
  assert.match(dashboard, /\.dashboard-container \.section-2 > \.tech-card \{[\s\S]*?height: auto !important;[\s\S]*?align-self: stretch !important;/)
  assert.match(dashboard, /width: 100% !important;\s+height: 100% !important;\s+max-width: none !important;/)
  assert.doesNotMatch(dashboard, /20cqw/)
  for (const layout of [portal, screenLayout]) {
    assert.match(layout, /\[data-dashboard='zero-defect'\] \.section-2\) \{[\s\S]*?display: grid !important;[\s\S]*?grid-template-columns: minmax\(0, 1fr\) !important;[\s\S]*?grid-template-rows: repeat\(3, minmax\(0, 1fr\)\) !important;/)
    assert.doesNotMatch(layout, /\[data-dashboard='zero-defect'\] \.section-2 > \.beat-table\) \{\s+flex: 4 1 0 !important;/)
    assert.doesNotMatch(layout, /\[data-dashboard='zero-defect'\] \.section-2 > \.defect-table\) \{[\s\S]*?flex: 7 1 0 !important;/)
  }

  /*
   * R66-3（用户第三轮）「icon 放到标签名前 + 尽可能加大加粗 + 减少留白 + 上下两容器间距缩小」。
   * 这里只钉**机制与令牌**（改一处即红），具体像素由可视验收脚本
   * `scripts/acceptance/r66-zero-defect-typography.mjs` 在四档视口实测（字号/字重/间距/不截断）。
   */
  // ① icon 前置：走 `DashboardMetricCell` 自带的 `#leading` 插槽 + `display: contents` 把 `__content` 拆开，
  //    让 [数值][图标][标签] 成为同一个 grid 的子项。该组件在已过审闭包 144 文件内，不能改它。
  assert.match(dashboard, /<template #leading>\s*<IndustrialIcon :name="item\.icon" :size="18"/)
  assert.match(dashboard, /\.kpi-grid :deep\(\.dashboard-metric-cell__content\) \{\s+display: contents;/)
  assert.match(dashboard, /\.kpi-grid :deep\(\.dashboard-metric-cell__leading\) \{\s+grid-row: 2;\s+grid-column: 1;/)
  // ② 字号层级令牌（R66-3 的取值范围；加大上限受「不截断/不溢出」约束，见可视验收）
  for (const token of [
    '--zd-upper-overview-label-size: 21px',
    '--zd-upper-overview-value-size: 30px',
    '--zd-upper-stat-label-size: 16px',
    '--zd-upper-stat-value-size: 30px',
    '--zd-upper-shift-label-size: 20px',
    '--zd-upper-shift-value-size: 30px',
    '--detail-font-size: 20px',
    '--zd-upper-band-gap: 4px',
  ]) {
    assert.match(dashboard, new RegExp(token.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')))
  }
  // ③ 加粗：数值 800、标签/表内正文 600（同一类文本不得两个号、也不得一个粗一个不粗）
  assert.match(dashboard, /\.kpi-grid :deep\(\.dashboard-metric-cell__metric strong\) \{[\s\S]{0,200}?font-weight: 800;/)
  assert.match(dashboard, /\.overview-metric-card__value \{[\s\S]{0,200}?font-weight: 800;/)
  assert.match(dashboard, /\.tech-table tbody td \{\s+font-size: var\(--detail-font-size\);[\s\S]{0,200}?font-weight: 600;/)
  // ④ 两容器间距缩小 = 该板行距令牌（`section-1-chart-row` 的 row-gap）
  assert.match(dashboard, /row-gap: var\(--zd-upper-band-gap, 4px\) !important;/)
  // ⑤ 概览卡留白收紧（R66-3：15/19/28 → 12/16/16，左内边距仍由色块令牌算出）
  assert.match(
    dashboard,
    /padding: 12px 16px 16px calc\(var\(--zd-overview-bar-width, 9px\) \+ var\(--zd-overview-bar-gap, 8px\)\)/,
  )
  /*
   * R68（用户第四轮）三件事：
   *  ① 本段带「标签同号 + 数值同号」→ 废止 primary/secondary 双档字号（两个类名共用同一个号）。
   *  ② 删除 `[data-takt-minutes='5']` 抢字号的旧规则 —— 它就是「切 5 分钟后时段表头越出格子」的根因。
   *  ③ `measureCellNaturalWidth` 不再把 clone 挂到 `document.body`（脱离 CSS 变量上下文→量偏小→留白不均），
   *     改成量活单元格的文字宽。
   */
  assert.match(
    dashboard,
    /\.shift-metric-cell\.primary \.shift-metric-cell__value strong,\s+\.section-1-chart-row \.shift-metric-cell\.secondary \.shift-metric-cell__value strong \{\s+font-size: var\(--zd-upper-shift-value-size, 30px\);/,
  )
  /*
   * 反向断言要去掉注释再匹配：本看板习惯把「删掉的旧规则」原文写进注释留档（R68 就是这么做的），
   * 直接在原文上 `doesNotMatch` 会把**注释里的旧规则**当成还活着。
   */
  const dashboardCode = dashboard
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\/\/.*$/gm, '')
  assert.doesNotMatch(dashboardCode, /--zd-upper-shift-value-primary-size/)
  assert.doesNotMatch(dashboardCode, /\[data-takt-minutes='5'\] \.section-2 \.tech-table th:nth-child\(n \+ 5\)/)
  assert.doesNotMatch(dashboardCode, /font-size: calc\(var\(--detail-font-size\) - 1px\)/)
  assert.match(dashboard, /const range = document\.createRange\(\)\s+range\.selectNodeContents\(cell\)/)
  assert.doesNotMatch(dashboardCode, /document\.body\.appendChild\(clone\)/)
  /*
   * R69（用户第五轮）两条：
   *  ①「时间列第一列的背景颜色不对」→ 删掉「最新时段列无条件当维护格」的规则。
   *     加回来的话该列所有时段数据格会变 `threshold-cell-transparent`（整列无底色）。
   *  ② 时间表头居中；2026-10-14 样式修复将左右内边距收为 0px !important。
   */
  assert.doesNotMatch(dashboardCode, /isCurrentTimePeriodColumn/)
  assert.doesNotMatch(dashboardCode, /currentTimePeriodColumnIndices/)
  assert.match(dashboardCode, /const isMaintenanceCell = \(item: ThresholdFields, index: number\): boolean => isMaintenanceTime\(item, index\)/)
  /* R71：时段表头的字距必须与时段数据格同口径（都是 -0.02em）—— 静态面也钉一次。 */
  assert.match(
    dashboardCode,
    /\.section-2 \.tech-table td:nth-child\(n \+ 5\),[\s\S]{0,200}?font-size: var\(--detail-font-size\);\s+letter-spacing: -0\.02em;/,
  )
  const timeHeaderSelectors = [
    '.section-2 .beat-table .tech-table th:nth-child(n + 5)',
    '.section-2 .dt-table .tech-table th:nth-child(n + 5)',
    '.section-2 .defect-table .tech-table th:nth-child(n + 4)',
  ]
  const styles = [...dashboard.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)]
  for (const selector of timeHeaderSelectors) {
    const declarations = new Map<string, { value: string; important: boolean }>()
    for (const style of styles) {
      postcss.parse(style[1]!).walkRules((rule) => {
        if (!rule.selectors.includes(selector)) return
        rule.walkDecls((declaration) => {
          declarations.set(declaration.prop, {
            value: declaration.value,
            important: Boolean(declaration.important),
          })
        })
      })
    }
    assert.equal(declarations.get('text-align')?.value, 'center', selector)
    for (const property of ['padding-left', 'padding-right']) {
      assert.deepEqual(declarations.get(property), { value: '0px', important: true }, `${selector}: ${property}`)
    }
  }
  /* R70（用户裁定 A）：旧的「15px 回退 + `-0.08em`」组合不得复活 —— 两个常量必须成对改。 */
  assert.doesNotMatch(dashboardCode, /font-size: var\(--time-column-font-size, 15px\);\s+letter-spacing: -0\.08em;/)
})

console.log('validate-zero-defect-mapping: all tests passed')

test('Nanchang SQL keeps G/F values, pre-rest totals, hourly counters and NULL denominators', () => {
  const source = {
    overview: { calculationBasis: 'NANCHANG_SQL_20260910', sscode: 'L1',
      totalInput: 100, totalOutput: 90, mustInput: 834, mustOutput: 834,
      mustInputGap: -734, mustOutputGap: -744, upphPercent: '10.79%',
      standCycleTime: 12, cycleTimeSnCount: 4, lineUph: 278, stdOutput: 55,
      achieveHourCount: 1, totalHourCount: 2 },
    hourlyChart: [{ bucket: '20:00-21:00', inputQty: 30, outputQty: 20 }],
    ttMetrics: { summary: {}, thresholds: {}, timeBuckets: [] },
  }
  const view = mapZeroDefectSummaryToViewModel({}, source, { taktMinutes: 5 })
  assert.equal(view.bubbleMetrics?.beat, 12)
  assert.equal(view.bubbleMetrics?.standardHours, 55)
  assert.equal(view.statisticsData?.cumulativeInput, 100)
  assert.equal(view.statisticsData?.cumulativeMustInput, 834)
  assert.equal(view.statisticsData?.upphAchievementRate, 10.79)
  assert.equal(view.metricsData?.achievementLine, 1)
  assert.equal(view.metricsData?.totalBlocks, 2)
  const empty = mapZeroDefectSummaryToViewModel({}, {
    ...source, overview: { ...source.overview, mustInput: null, upphPercent: null, stdOutput: null },
  }, { taktMinutes: 5 })
  assert.equal(empty.statisticsData?.cumulativeMustInput, null)
  assert.equal(empty.statisticsData?.upphAchievementRate, null)
  assert.equal(empty.bubbleMetrics?.standardHours, null)
})
