import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import ts from 'typescript'
import postcss from 'postcss'
import { computed } from 'vue'
import { mapKbn01EsdMatrix, withKbn01EsdStatus } from '../src/api/smtProduction.ts'
import type { Kbn01EsdStatus } from '../src/types/kbn01.ts'
import type { EsdMatrixData } from '../src/config/smtDataBase.ts'

const results: Array<{ name: string; ok: boolean; message?: string }> = []

function test(name: string, fn: () => void): void {
  try {
    fn()
    results.push({ name, ok: true })
  } catch (error) {
    results.push({ name, ok: false, message: error instanceof Error ? error.message : String(error) })
  }
}

/** Mirrors backend HTTP assembler output for 34S04 test payload. */
const sampleEsdStatus: Kbn01EsdStatus = {
  available: true,
  availabilityReason: 'AVAILABLE',
  lineId: 0,
  machinePoints: [
    { machineId: '1', machineLabel: 'M1', pointName: '接料位1', pointStatus: '1', channelName: '1' },
    { machineId: '1', machineLabel: 'M1', pointName: '接料位2', pointStatus: '3', channelName: '2' },
    { machineId: '2', machineLabel: 'M2', pointName: '接料位5', pointStatus: '0', channelName: '2' },
  ],
  channelAlarms: [
    { machineId: '1', channelName: '1', ngCount: 36 },
    { machineId: '2', channelName: '2', ngCount: 11 },
  ],
}

test('ESD 矩阵按机台分列、按工位行对齐', () => {
  const matrix = mapKbn01EsdMatrix(sampleEsdStatus)
  assert.deepEqual(matrix.machines, ['M1', 'M2'])
  assert.equal(matrix.rows.length, 2)
  assert.deepEqual(matrix.rows[0]?.map((cell) => cell.station), ['接料位1', '接料位5'])
  assert.deepEqual(matrix.rows[1]?.map((cell) => cell.station), ['接料位2', '/'])
})

test('ESD 状态码按帆软阈值映射为绿/红/灰/黄', () => {
  const matrix = mapKbn01EsdMatrix(sampleEsdStatus)
  assert.equal(matrix.rows[0]?.[0]?.status, 'alarm')
  assert.equal(matrix.rows[1]?.[0]?.status, 'inactive')
  assert.equal(matrix.rows[0]?.[1]?.status, 'normal')

  const yellow = mapKbn01EsdMatrix({ machinePoints: [{ machineId: '1', pointName: '黄灯', pointStatus: '7' }] })
  assert.equal(yellow.rows[0]?.[0]?.status, 'warning')
})

test('ESD 异常次数按机台+通道落到对应工位', () => {
  const matrix = mapKbn01EsdMatrix(sampleEsdStatus)
  assert.equal(matrix.rows[0]?.[0]?.anomalyCount, 36)
  assert.equal(matrix.rows[1]?.[0]?.anomalyCount, 0)
  assert.equal(matrix.rows[0]?.[1]?.anomalyCount, 11)
})

type BoardResponse = Parameters<typeof withKbn01EsdStatus>[0]

/** 独立 ESD 接口只替换 A10 矩阵，不动其余区域与温湿度变体。 */
test('独立 ESD 结果只合并 A10 矩阵', () => {
  const full = {
    regions: {
      a10: {
        variant: 'FULL' as const,
        esdMatrix: mapKbn01EsdMatrix({}),
        temperature: 23,
        humidity: 55,
      },
    },
  } as unknown as BoardResponse
  const merged = withKbn01EsdStatus(full, sampleEsdStatus)
  assert.equal(merged.regions.a10.variant, 'FULL')
  assert.deepEqual((merged.regions.a10 as { esdMatrix: EsdMatrixData }).esdMatrix,
    mapKbn01EsdMatrix(sampleEsdStatus))
  assert.equal((merged.regions.a10 as { temperature: number }).temperature, 23)
  assert.equal((merged.regions.a10 as { humidity: number }).humidity, 55)

  const esdOnly = {
    regions: { a10: { variant: 'ESD_ONLY' as const, esdMatrix: mapKbn01EsdMatrix({}) } },
  } as unknown as BoardResponse
  assert.deepEqual((withKbn01EsdStatus(esdOnly, sampleEsdStatus).regions.a10 as {
    esdMatrix: EsdMatrixData
  }).esdMatrix, mapKbn01EsdMatrix(sampleEsdStatus))

  const tempHumid = {
    regions: { a10: { variant: 'TEMP_HUMID' as const, temperature: 23, humidity: 55 } },
  } as unknown as BoardResponse
  assert.equal(withKbn01EsdStatus(tempHumid, sampleEsdStatus), tempHumid)
})

const renderer = readFileSync(new URL('../src/features/smt-production/ProductionDashboardRenderer.vue', import.meta.url), 'utf8')
const expectedStates = ['normal', 'alarm', 'inactive', 'warning']
const expectedColors = ['rgb(4, 199, 43)', 'rgb(234, 68, 49)', 'rgb(217, 217, 217)', 'rgb(245, 201, 5)']

/** 执行实际组件的 computed，覆盖 API → 矩阵 → 设备列；不启动浏览器。 */
function deviceColumns(source: string, matrix: EsdMatrixData) {
  const script = source.match(/<script setup lang="ts">([\s\S]*?)<\/script>/)?.[1]
  assert.ok(script, '必须找到组件脚本')
  const ast = ts.createSourceFile('renderer.ts', script, ts.ScriptTarget.Latest, true)
  const names = new Set(['toFiniteNumber', 'rawDeviceColumns', 'deviceColumns'])
  const statements = ast.statements.filter((statement) => {
    if (ts.isFunctionDeclaration(statement)) return names.has(statement.name?.text ?? '')
    if (ts.isVariableStatement(statement)) {
      return statement.declarationList.declarations.some((declaration) =>
        ts.isIdentifier(declaration.name) && names.has(declaration.name.text))
    }
    return false
  })
  assert.equal(statements.length, 3, '必须执行实际计算及排序逻辑')
  const code = statements.map((statement) => statement.getText(ast)).join('\n')
  const sandbox: any = { computed, deviceData: { value: matrix } }
  vm.runInNewContext(ts.transpileModule(`${code}\nresult = deviceColumns.value`, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  }).outputText, sandbox)
  return sandbox.result as Array<{ code: string; rows: Array<{ label: string; status: string; count: number | null }> }>
}

test('源占位点保留机台、通道状态与次数，独立覆盖后两入口仍有设备列', () => {
  const placeholders: Kbn01EsdStatus = {
    available: true,
    availabilityReason: 'AVAILABLE',
    machinePoints: ['0', '1', '3', '7'].map((pointStatus, index) => ({
      machineId: 'placeholder-device', machineLabel: 'M1', pointName: '/',
      pointStatus, channelName: String(index + 1),
    })),
    channelAlarms: [0, 12, 3, 4].map((ngCount, index) => ({
      machineId: 'placeholder-device', channelName: String(index + 1), ngCount,
    })),
  }
  for (const variant of ['FULL', 'ESD_ONLY'] as const) {
    const response = { regions: { a10: { variant, esdMatrix: mapKbn01EsdMatrix({}),
      ...(variant === 'FULL' ? { temperature: 23, humidity: 55 } : {}) } } } as unknown as BoardResponse
    const merged = withKbn01EsdStatus(response, placeholders)
    const matrix = (merged.regions.a10 as { esdMatrix: EsdMatrixData }).esdMatrix
    const columns = deviceColumns(renderer, matrix)
    assert.equal(columns.length, 1, `${variant}: 源机台不得因全部点名为 / 消失`)
    assert.deepEqual(Array.from(columns[0]!.rows, (row) => row.label), ['/', '/', '/', '/'])
    assert.deepEqual(Array.from(columns[0]!.rows, (row) => row.status), expectedStates)
    assert.deepEqual(Array.from(columns[0]!.rows, (row) => row.count), [0, 12, 3, 4])
  }
  const mixed = mapKbn01EsdMatrix({ ...placeholders, machinePoints: [
    ...placeholders.machinePoints!,
    { machineId: 'named-device', machineLabel: 'M2', pointName: '接料位', pointStatus: '1', channelName: '1' },
  ], channelAlarms: [...placeholders.channelAlarms!,
    { machineId: 'named-device', channelName: '1', ngCount: 20 }],
  })
  const mixedColumns = deviceColumns(renderer, mixed)
  assert.deepEqual(Array.from(mixedColumns, (column) => column.code), ['M2', 'M1'])
  assert.equal(mixedColumns[0]!.rows[0]!.status, 'alarm')
  assert.equal(mixedColumns[0]!.rows[0]!.count, 20)
  assert.deepEqual(Array.from(mixedColumns[1]!.rows, (row) => row.count), [0, 12, 3, 4])
})

test('真实空响应及失败无点位不虚构设备列', () => {
  for (const status of [
    { available: true, availabilityReason: 'AVAILABLE' },
    { available: false, availabilityReason: 'SOURCE_READ_FAILED' },
  ]) {
    const matrix = mapKbn01EsdMatrix({ ...status, machinePoints: [], channelAlarms: [] })
    assert.deepEqual(matrix, { machines: [], rows: [] })
    assert.equal(deviceColumns(renderer, matrix).length, 0)
  }
})

/** Execute the renderer's display gates without mounting a component or browser. */
function panelVisibility(a10: BoardResponse['regions']['a10'], presentationVariant: string, switches = {}) {
  const script = renderer.match(/<script setup lang="ts">([\s\S]*?)<\/script>/)![1]!
  const ast = ts.createSourceFile('renderer.ts', script, ts.ScriptTarget.Latest, true)
  const names = new Set(['toFiniteNumber', 'hasFiniteNumber', 'showEsd', 'showEnvironment', 'deviceData', 'environment'])
  const statements = ast.statements.filter((statement) =>
    ts.isFunctionDeclaration(statement) ? names.has(statement.name?.text ?? '')
      : ts.isVariableStatement(statement) && statement.declarationList.declarations.some((declaration) =>
        ts.isIdentifier(declaration.name) && names.has(declaration.name.text)))
  assert.equal(statements.length, names.size)
  const sandbox: any = { computed, props: { presentationVariant, routeContext: switches }, regions: { value: { a10 } } }
  const code = statements.map((statement) => statement.getText(ast)).join('\n')
  vm.runInNewContext(ts.transpileModule(`${code}\nresult = {
    esd: !!deviceData.value, environment: !!environment.value,
    temperature: !!environment.value && hasFiniteNumber(environment.value.temperature),
    humidity: !!environment.value && hasFiniteNumber(environment.value.humidity),
  }`, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } }).outputText, sandbox)
  return JSON.parse(JSON.stringify(sandbox.result))
}

test('FULL显示开关按入口生效，温湿度失败空值与有效零值不混淆', () => {
  const full = { variant: 'FULL' as const, esdMatrix: mapKbn01EsdMatrix(sampleEsdStatus), temperature: 0, humidity: 0 }
  const shown = { esd: true, environment: true, temperature: true, humidity: true }
  assert.deepEqual(panelVisibility(full, 'default'), shown)
  assert.deepEqual(panelVisibility(full, 'default', { showEsd: false, showEnvironment: false }),
    { esd: false, environment: false, temperature: false, humidity: false })
  assert.deepEqual(panelVisibility(full, 'demo-hmi', { showEsd: false, showEnvironment: false }), shown)
  assert.deepEqual(panelVisibility({ ...full, temperature: null, humidity: null } as unknown as typeof full, 'default'),
    { esd: true, environment: true, temperature: false, humidity: false })
  assert.equal(panelVisibility({ variant: 'TEMP_HUMID', temperature: 23, humidity: 55 }, 'default').esd, false)
  assert.equal(panelVisibility({ variant: 'ESD_ONLY', esdMatrix: full.esdMatrix }, 'default').environment, false)
})

function verifyColumns(source: string) {
  // 同一状态配所有历史次数，红/黄/灰为零时也不能变绿，正常有历史异常时不能变红。
  for (const count of [0, 1, 2, 36, null]) {
    const matrix = mapKbn01EsdMatrix({
      machinePoints: ['0', '1', '3', '7'].map((pointStatus, index) => ({
        machineId: '1', pointName: `工位${index}`, channelName: String(index), pointStatus,
      })),
      channelAlarms: ['0', '1', '2', '3'].map((channelName) => ({
        machineId: '1', channelName, ngCount: count ?? 0,
      })),
    })
    if (count === null) matrix.rows.forEach((row) => { row[0]!.anomalyCount = null as unknown as number })
    const columns = deviceColumns(source, matrix)
    assert.deepEqual(Array.from(columns[0]!.rows, (row) => row.status), expectedStates, `异常次数=${count}`)
    assert.deepEqual(Array.from(columns[0]!.rows, (row) => row.count), expectedStates.map(() => count))
  }
  assert.equal(deviceColumns(source, { machines: [], rows: [] }).length, 0)
  const columns = deviceColumns(source, {
    machines: ['M1', 'M2'], rows: [[
      { station: '正常', status: 'normal', anomalyCount: 1 },
      { station: '停用', status: 'inactive', anomalyCount: 20 },
    ]],
  })
  assert.deepEqual(Array.from(columns, (column) => column.code), ['M2', 'M1'], '仍按异常次数降序')
  // 用户 2026-10-24 口径示例：三列各取本列最大值，max(M2)=6 > max(M1)=5 > max(M3)=4，
  // 列顺序应为 2-1-3。若按列内求和（M1=9、M3=7、M2=6）会得到 1-3-2，故本用例专门区分
  // “最大值”与“求和”。
  const byColumnMax = deviceColumns(source, {
    machines: ['M1', 'M2', 'M3'], rows: [
      [
        { station: 'A1', status: 'normal', anomalyCount: 5 },
        { station: 'B1', status: 'normal', anomalyCount: 6 },
        { station: 'C1', status: 'normal', anomalyCount: 4 },
      ],
      [
        { station: 'A2', status: 'normal', anomalyCount: 4 },
        { station: 'B2', status: 'empty', anomalyCount: 0 },
        { station: 'C2', status: 'normal', anomalyCount: 3 },
      ],
    ],
  })
  assert.deepEqual(Array.from(byColumnMax, (column) => column.code), ['M2', 'M1', 'M3'], '按每列最大值降序 2-1-3 而非求和')
  const padded = mapKbn01EsdMatrix(sampleEsdStatus)
  assert.equal(deviceColumns(source, padded).find((column) => column.code === 'M2')?.rows[1]?.status, 'empty')
}

function verifyColors(source: string, rowSelector: string) {
  const style = source.match(/<style scoped>([\s\S]*?)<\/style>/)?.[1]
  assert.ok(style, '必须找到组件样式')
  const css = postcss.parse(style)
  expectedStates.forEach((status, index) => {
    const declarations: Record<string, string> = {}
    const selector = rowSelector ? `${rowSelector} i.${status}` : `.status-${status}`
    let found = false
    css.walkRules((rule) => {
      if (rule.selectors.includes(selector)) found = true
      if (!rule.selectors.some((item) => [selector, `${rowSelector} i`, '.status-dot'].includes(item))) return
      rule.walkDecls((declaration) => { declarations[declaration.prop] = declaration.value })
    })
    assert.ok(found, `必须找到 ${selector}`)
    assert.equal(declarations.background, expectedColors[index], `${selector} 精确 RGB`)
    assert.ok(!declarations.opacity || declarations.opacity === '1', `${selector} 不得降低不透明度`)
  })
}

test('两入口设备列按状态着色，历史次数独立展示并保持降序及空态', () => verifyColumns(renderer))
test('两入口和共享 ESD 组件四种灯色精确匹配附件 RGB', () => {
  verifyColors(renderer, '.device-row')
  verifyColors(renderer, '.hmi-device-row')
  const chart = readFileSync(new URL('../src/components/dashboard/EsdMatrixChart.vue', import.meta.url), 'utf8')
  verifyColors(chart, '')
  for (const rowClass of ['device-row', 'hmi-device-row']) {
    assert.match(renderer, new RegExp(`class="${rowClass}">\\s*<i :class="row.status"`), '两套模板均绑定实际状态')
  }
})

test('无数据及矩阵补齐格显示与待机相同的附件灰色', () => {
  const matrix = mapKbn01EsdMatrix(sampleEsdStatus)
  assert.equal(matrix.rows[1]?.[0]?.status, 'inactive')
  assert.equal(matrix.rows[1]?.[1]?.status, 'empty')
  const missing = mapKbn01EsdMatrix({ machinePoints: [{ machineId: '1' }] })
  assert.equal(missing.rows[0]?.[0]?.status, 'empty')

  const chart = readFileSync(new URL('../src/components/dashboard/EsdMatrixChart.vue', import.meta.url), 'utf8')
  for (const [source, selectors] of [
    [renderer, ['.device-row i.empty', '.hmi-device-row i.empty']],
    [chart, ['.status-empty']],
  ] as const) {
    const css = postcss.parse(source.match(/<style scoped>([\s\S]*?)<\/style>/)![1]!)
    for (const selector of selectors) {
      let background: string | undefined
      css.walkRules((rule) => {
        if (rule.selectors.includes(selector)) {
          rule.walkDecls('background', (declaration) => { background = declaration.value })
        }
      })
      assert.equal(background, 'rgb(217, 217, 217)', `${selector} 必须使用待机灰色`)
    }
  }
})

test('语义状态兼容 mock，缺失状态保持空态', () => {
  for (const status of [...expectedStates, 'empty']) {
    const matrix = mapKbn01EsdMatrix({ machinePoints: [{ machineId: '1', pointStatus: ` ${status} ` }] })
    assert.equal(matrix.rows[0]?.[0]?.status, status)
  }
  const matrix = mapKbn01EsdMatrix({ machinePoints: [{ machineId: '1' }] })
  assert.equal(matrix.rows[0]?.[0]?.status, 'empty')
})

test('其它/离线及未知非空 PointStatus 兜底为红灯，两入口不被异常次数覆盖', () => {
  const statuses = ['1', 'OFFLINE', '离线', '2', '4', '9', 'UNKNOWN']
  for (const pointStatus of statuses) {
    for (const ngCount of [0, 1, 36]) {
      const matrix = mapKbn01EsdMatrix({
        machinePoints: [{ machineId: '1', pointStatus, channelName: '1' }],
        channelAlarms: [{ machineId: '1', channelName: '1', ngCount }],
      })
      assert.equal(matrix.rows[0]?.[0]?.status, 'alarm', pointStatus)
      assert.equal(deviceColumns(renderer, matrix)[0]?.rows[0]?.status, 'alarm', `${pointStatus}/${ngCount}`)
    }
  }
  for (const pointStatus of ['', '   ']) {
    assert.equal(mapKbn01EsdMatrix({ machinePoints: [{ machineId: '1', pointStatus }] }).rows[0]?.[0]?.status, 'empty')
  }
  const adapter = readFileSync(new URL('../src/api/smtProduction.ts', import.meta.url), 'utf8')
  const mapping = adapter.match(/function mapEsdPointStatus\([\s\S]*?\n}/)?.[0]
  assert.ok(mapping?.endsWith("return 'alarm'\n}"))
  const mutant = mapping.replace(/return 'alarm'\n}$/, "return 'warning'\n}")
  const sandbox: any = { exports: {}, displayText: (value: unknown) => String(value ?? '') }
  vm.runInNewContext(ts.transpileModule(`${mutant}\nexports.mapStatus = mapEsdPointStatus`, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  }).outputText, sandbox)
  assert.throws(() => assert.equal(sandbox.exports.mapStatus('OFFLINE'), 'alarm'), '恢复旧黄色兜底必须失败')
})

test('反向验证：次数覆盖状态及四种错误灯色的 RAM 变异必须失败', () => {
  assert.ok(renderer.includes("status: cell?.status ?? 'empty'"))
  assert.throws(() => verifyColumns(renderer.replace("status: cell?.status ?? 'empty'", "status: count === 0 ? 'normal' : 'alarm'")))
  for (const color of expectedColors) {
    assert.ok(renderer.includes(`background: ${color}`))
    const mutant = renderer.replace(`background: ${color}`, 'background: rgb(0, 0, 0)')
    assert.throws(() => verifyColors(mutant, '.device-row'))
  }
})

const failed = results.filter((result) => !result.ok)
for (const result of results) {
  const prefix = result.ok ? 'PASS' : 'FAIL'
  console.log(`${prefix} ${result.name}${result.message ? `: ${result.message}` : ''}`)
}
if (failed.length > 0) {
  process.exitCode = 1
}
