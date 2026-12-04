import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import ts from 'typescript'
import { parse } from '@vue/compiler-sfc'
import { computed, ref } from 'vue'
import { parseBoardTestStationSelection, retainBoardTestStationSelection } from '../src/api/kbn15StationFilters.ts'

const source = (path: string) => parse(readFileSync(new URL(`../${path}`, import.meta.url), 'utf8')).descriptor.scriptSetup!.content
function declarations(code: string, names: string[]): string {
  const ast = ts.createSourceFile('source.ts', code, ts.ScriptTarget.Latest, true)
  return names.map((name) => {
    for (const statement of ast.statements) {
      if (ts.isFunctionDeclaration(statement) && statement.name?.text === name) return statement.getText(ast)
      if (ts.isVariableStatement(statement)) {
        const declaration = statement.declarationList.declarations.find(item => item.name.getText(ast) === name)
        if (declaration) return `const ${declaration.getText(ast)};`
      }
    }
    throw new Error(`Missing ${name}`)
  }).join('\n')
}
function evaluate(code: string, names: string[], bindings: Record<string, unknown> = {}) {
  return vm.runInNewContext(ts.transpileModule(`${declarations(code, names)}\n({${names.join(',')}})`, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  }).outputText, { computed, ref, ...bindings })
}

const portal = source('src/views/Portal.vue')
const ast = ts.createSourceFile('fields.ts', declarations(portal, ['dashboardCodeToFields']), ts.ScriptTarget.Latest, true)
const config = (ast.statements[0] as ts.VariableStatement).declarationList.declarations[0]!.initializer as ts.ObjectLiteralExpression
const entry = config.properties.find(item => item.name?.getText(ast) === 'board_test_status') as ts.PropertyAssignment
const fields = vm.runInNewContext(`(${entry.initializer.getText(ast)})`)
for (const key of ['positionResource', 'process']) {
  const field = fields.find((item: { key: string }) => item.key === key)
  assert.equal(field.fieldType, 'select')
  for (const flag of ['multiple', 'showSelectAll', 'searchable', 'defaultSelected']) assert.equal(field[flag], true)
  assert.equal(field.allowInput, false)
  assert.equal(field.required, undefined)
  assert.equal(field.dependsOn, 'line')
}

assert.deepEqual(parseBoardTestStationSelection(' A, B,, A '), ['A', 'B'])
assert.deepEqual(parseBoardTestStationSelection([' A,B ', null, 'C']), ['A', 'B', 'C'])
assert.deepEqual(parseBoardTestStationSelection(undefined), [])
assert.equal(retainBoardTestStationSelection('CAL,RFT,BOX', ['CAL', 'BOX']), 'CAL,BOX')

const rows = [
  { model: 'RES-A', rft: 'CAL' }, { model: 'RES-A', rft: 'RFT' },
  { model: 'RES-B', rft: 'RFT' }, { model: 'RES-C', rft: 'BOX' },
]
const portalFilters = ref<Record<string, unknown>>({})
const data = evaluate(source('src/views/dashboard/BoardTestStatusDashboard.vue'), ['filteredTestStatusData', 'stationStatusFilterActive'], {
  testStatusData: ref(rows), portalFilters, parseBoardTestStationSelection,
})
for (const [query, expected] of [
  [{}, rows], [{ positionResource: 'RES-A,RES-B' }, rows.slice(0, 3)],
  [{ process: 'CAL,BOX' }, [rows[0], rows[3]]],
  [{ positionResource: 'RES-A,RES-B', process: 'RFT,BOX' }, [rows[1], rows[2]]],
  [{ positionResource: 'RES-C', process: 'CAL' }, []],
  [{ positionResource: 'RES-A' }, rows.slice(0, 2)],
  [{ positionResource: ['RES-A', 'RES-C'] }, [rows[0], rows[1], rows[3]]],
] as const) {
  portalFilters.value = query
  assert.deepEqual(Array.from(data.filteredTestStatusData.value), expected)
  assert.equal(data.stationStatusFilterActive.value, Object.keys(query).length > 0)
}

// Run the real Portal change handler: preserve compatible members rather than clearing a CSV wholesale.
const filterValues = ref({ line: 'LINE', positionResource: 'RES-A,RES-B,RES-C', process: 'CAL,RFT,BOX' })
const pairs = rows
let upstreamClears = 0
const handler = evaluate(portal, ['handlePanelUpdateFieldValue'], {
  selectedDashboard: { value: { code: 'board_test_status' } }, filterValues,
  BOARD_TEST_STATUS_DASHBOARD_CODE: 'board_test_status',
  cancelPortalSnapshotRetry() {}, cancelWorkOrderSegments() {}, clearStaleRouteResolutionError() {},
  copyRecord: (value: Record<string, string>) => ({ ...value }), retainBoardTestStationSelection,
  clearRealCascadeDescendants() { upstreamClears++ }, clearBoardTestStatusCascadeOptions() {},
  resetBoardTestStatusHint() {}, getBoardTestStatusStationFilterState: () => null,
  boardTestStatusStationHint: ref(''),
  loadBoardTestStatusCascade: async () => {},
  resolveBoardTestStatusProcessOptions: (query: Record<string, string>) => pairs
    .filter(row => !query.positionResource || parseBoardTestStationSelection(query.positionResource).includes(row.model)).map(row => row.rft),
  resolveBoardTestStatusPositionResourceOptions: (query: Record<string, string>) => pairs
    .filter(row => !query.process || parseBoardTestStationSelection(query.process).includes(row.rft)).map(row => row.model),
})
handler.handlePanelUpdateFieldValue('positionResource', 'RES-A,RES-B')
assert.equal(filterValues.value.process, 'CAL,RFT')
handler.handlePanelUpdateFieldValue('process', 'RFT,BOX')
assert.equal(filterValues.value.positionResource, 'RES-A,RES-B')
handler.handlePanelUpdateFieldValue('process', 'BOX')
assert.equal(filterValues.value.positionResource, '')
handler.handlePanelUpdateFieldValue('positionResource', '')
assert.equal(filterValues.value.process, 'BOX', 'Clearing resource restores unrestricted candidates, retaining process')
assert.equal(upstreamClears, 0)
handler.handlePanelUpdateFieldValue('line', 'OTHER')
assert.equal(upstreamClears, 1)
process.stdout.write('PASS KBN-15 searchable multi-select configuration, CSV/URL selection, result intersections and compatible sibling retention\n')
