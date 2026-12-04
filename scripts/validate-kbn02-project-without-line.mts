import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import ts from 'typescript'
import { cascadeWorkOrderSnapshotFilterOptions } from '../src/api/kbn02WorkOrderPortalSnapshot.ts'

const snapshotSource = readFileSync(new URL('../src/api/kbn02WorkOrderPortalSnapshot.ts', import.meta.url), 'utf8')
const portalSource = readFileSync(new URL('../src/views/Portal.vue', import.meta.url), 'utf8')
const ast = ts.createSourceFile('Portal.ts', portalSource.match(/<script setup lang="ts">([\s\S]*?)<\/script>/)![1]!, ts.ScriptTarget.Latest, true)
const options = { allowProjectWithoutLine: true }
const scope = { workshop: '组装车间', processSection: '组装', line: '' }
const row = { segCode: 'A', segName: '组装车间', processSection: '组装', sscode: 'L1', matModel: '项目X', mocode: 'MO1', username: '甲', itemCode: 'I1' }
const payload = {
  segments: [{ segCode: 'A', segName: '组装车间' }, { segCode: 'B', segName: '其他车间' }],
  rows: [
    row,
    { ...row, sscode: 'L2', mocode: 'MO2', username: '乙', itemCode: 'I2' },
    { ...row, sscode: 'L2', matModel: '项目Y', mocode: 'MO3' },
    { ...row, processSection: '包装', matModel: '包装项目' },
    { ...row, segCode: 'B', segName: '其他车间', matModel: '其他车间项目' },
  ],
}

type Cascade = typeof cascadeWorkOrderSnapshotFilterOptions
function checkCascade(cascade: Cascade): void {
  assert.deepEqual([...cascade(payload, scope, options).project], ['项目X', '项目Y'], '不选线体时项目汇总当前车间/制程段')
  const project = { ...scope, project: '项目X' }
  assert.deepEqual([...cascade(payload, project, options).workOrder], ['MO1', 'MO2'], '项目可跨线体查询工单')
  assert.deepEqual([...cascade(payload, { ...project, workOrder: 'MO2' }, options).leader], ['乙'])
  assert.deepEqual([...cascade(payload, { ...project, workOrder: 'MO2', leader: '乙' }, options).partNumber], ['I2'])
  assert.deepEqual([...cascade(payload, { ...scope, line: 'L1' }, options).project], ['项目X'], '选定线体仍收窄项目')
  assert.deepEqual([...cascade(payload, { ...project, line: 'L1' }, options).workOrder], ['MO1'])
  assert.deepEqual([...cascade(payload, { ...scope, line: '不存在' }, options).project], [])
  assert.deepEqual([...cascade(payload, { ...scope, workshop: '' }, options).project], [])
  assert.deepEqual([...cascade(payload, { ...scope, processSection: '' }, options).project], [])
  assert.deepEqual([...cascade(payload, scope).project], [], '共享函数默认级联保持原样')
  assert.deepEqual([...cascade(payload, project).workOrder], [])
}
checkCascade(cascadeWorkOrderSnapshotFilterOptions)
console.log('✓ 无线体项目候选、下游工单/组长/料号、选线体过滤、范围隔离及共享默认行为')

function transpile(code: string): string {
  return ts.transpileModule(code, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } }).outputText
}
function sourceCascade(source: string): Cascade {
  const ctx = vm.createContext({ exports: {} })
  vm.runInContext(transpile(source), ctx)
  return ctx.exports.cascadeWorkOrderSnapshotFilterOptions
}

const fieldMap = ast.statements.find((node) => ts.isVariableStatement(node) && node.declarationList.declarations.some((item) => item.name.getText(ast) === 'dashboardCodeToFields')) as ts.VariableStatement
const initializer = fieldMap.declarationList.declarations[0]!.initializer as ts.ObjectLiteralExpression
const fieldsProperty = initializer.properties.find((node) => ts.isPropertyAssignment(node) && node.name.getText(ast) === 'work_order_query') as ts.PropertyAssignment
function checkProjectParent(source: string): void {
  const fields = vm.runInNewContext(source) as Array<{ key: string; dependsOn?: string; requireParentValue?: boolean }>
  const project = fields.find((field) => field.key === 'project')!
  assert.equal(project.dependsOn, 'processSection', '项目控件不得再依赖线体')
  assert.equal(project.requireParentValue, true)
}
const fieldsCode = `(${fieldsProperty.initializer.getText(ast)})`
checkProjectParent(fieldsCode)

const applyFunction = ast.statements.find((node) => ts.isFunctionDeclaration(node) && node.name?.text === 'applyWorkOrderSnapshotFilterOptions')!
function checkPortalWiring(source: string): void {
  const ctx = vm.createContext({
    cascadeWorkOrderSnapshotFilterOptions,
    filterOptionsMap: { value: {} },
    mapAssemblyLineSnapshotOptions: (_code: string, value: unknown) => value,
    intersectRegisteredLineSnapshotOptions: (_code: string, value: unknown) => value,
    mergeRouteAndSnapshotFilterOptions: (a: object, b: object) => ({ ...a, ...b }),
    PERSONNEL_QUALIFICATION_SNAPSHOT_UNION_KEYS: new Set(),
    KEY_PERSONNEL_ATTENDANCE_SNAPSHOT_UNION_KEYS: new Set(),
  })
  vm.runInContext(transpile(source), ctx)
  ctx.applyWorkOrderSnapshotFilterOptions('work_order_query', scope, 'R1', scope, {}, payload)
  assert.deepEqual([...ctx.filterOptionsMap.value.work_order_query.project], ['项目X', '项目Y'])
  ctx.applyWorkOrderSnapshotFilterOptions('key_personnel_attendance', scope, 'R1', scope, {}, payload)
  assert.deepEqual([...ctx.filterOptionsMap.value.key_personnel_attendance.project], [], 'Portal 仅为通用工单启用可选线体')
}
const applyCode = applyFunction.getText(ast)
checkPortalWiring(applyCode)
console.log('✓ Portal 项目控件依赖制程段，且仅通用在制工单启用可选线体')

const mutants = [
  () => checkCascade(sourceCascade(snapshotSource.replace("parent !== 'line' || !options.allowProjectWithoutLine", 'true'))),
  () => checkCascade(sourceCascade(snapshotSource.replace("parent !== 'line' || !options.allowProjectWithoutLine", "parent !== 'line'"))),
  () => checkCascade(sourceCascade(snapshotSource.replace("const rows = filteredRows(payload, catalog, effectiveQuery)", "effectiveQuery.line = ''\n\n  const rows = filteredRows(payload, catalog, effectiveQuery)"))),
  () => checkProjectParent(fieldsCode.replace(/(key: 'project'[^\n]+dependsOn: )'processSection'/, "$1'line'")),
  () => checkPortalWiring(applyCode.replace("dashboardCode === 'work_order_query'", 'false')),
  () => checkPortalWiring(applyCode.replace("dashboardCode === 'work_order_query'", 'true')),
]
for (const [index, mutant] of mutants.entries()) {
  assert.throws(mutant, assert.AssertionError, `变异 ${index + 1} 必须被回归捕获`)
}
console.log(`✓ ${mutants.length} 项变异全部被捕获（旧级联/默认泄漏/忽略线体/旧控件依赖/接入丢失/越界接入）`)
