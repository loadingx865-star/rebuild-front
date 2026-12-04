import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import ts from 'typescript'
import { isProxy, reactive } from 'vue'
import * as workOrderFilters from '../src/api/kbn02WorkOrderPortalFilters.ts'
import * as accountSets from '../src/api/accountSetCatalog.ts'
import * as smtFilters from '../src/api/smtPortalFilters.ts'
import * as plainRecord from '../src/utils/plainRecord.ts'

const files = {
  zero: 'src/api/kbn06ZeroDefectPortalFilters.ts',
  personnel: 'src/api/kbn07StaffQualificationPortal.ts',
  query: 'src/api/dashboardQuery.ts',
  entries: 'src/config/portalEntries.ts',
}
const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8')

/** Model the reported Chrome 73 fault: a Proxy spread followed by properties loses keys after the first call.
 * This is fault injection, not execution on a real Chrome 73 engine.
 */
function loadConfirmModules(mutate?: (path: string, source: string) => string) {
  const cache = new Map<string, any>()
  const calls = new Map<string, number>()
  const dependencies: Record<string, unknown> = {
    './kbn02WorkOrderPortalFilters.ts': workOrderFilters,
    './accountSetCatalog.ts': accountSets,
    './smtPortalFilters.ts': smtFilters,
    '@/utils/plainRecord': plainRecord,
  }
  function load(path: string): any {
    if (cache.has(path)) return cache.get(path)
    const exports = {}
    cache.set(path, exports)
    const compiled = ts.transpileModule(mutate?.(path, read(path)) ?? read(path), {
      compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
      transformers: { before: [(context) => {
        const visitor: ts.Visitor = (node) => {
          if (ts.isObjectLiteralExpression(node)) {
            return ts.factory.updateObjectLiteralExpression(node, node.properties.map((property, index) => {
              if (!ts.isSpreadAssignment(property)) return ts.visitNode(property, visitor) as ts.ObjectLiteralElementLike
              return ts.factory.updateSpreadAssignment(property, ts.factory.createCallExpression(
                ts.factory.createIdentifier('__legacySpreadSource'), undefined, [
                  ts.factory.createStringLiteral(`${path}:${property.pos}`),
                  ts.visitNode(property.expression, visitor) as ts.Expression,
                  index < node.properties.length - 1 ? ts.factory.createTrue() : ts.factory.createFalse(),
                ],
              ))
            }))
          }
          return ts.visitEachChild(node, visitor, context)
        }
        return (source) => ts.visitNode(source, visitor) as ts.SourceFile
      }] },
    }).outputText
    runInNewContext(compiled, {
      exports,
      require: (name: string) => {
        if (name === './kbn06ZeroDefectPortalFilters.ts') return load(files.zero)
        assert.ok(name in dependencies, `Unexpected dependency: ${name}`)
        return dependencies[name]
      },
      __legacySpreadSource: (site: string, source: object, hasTrailingProperties: boolean) => {
        const count = (calls.get(site) ?? 0) + 1
        calls.set(site, count)
        return isProxy(source) && hasTrailingProperties && count > 1 ? {} : source
      },
    })
    return exports
  }
  return { zero: load(files.zero), personnel: load(files.personnel), query: load(files.query), entries: load(files.entries) }
}

function verifyConfirm(modules: ReturnType<typeof loadConfirmModules>) {
  for (const [prefix, path, api, cascade, build] of [
    ['KBN07', '/personnel-qualification', modules.personnel, 'cascadePersonnelQualificationFilterOptions', 'buildPersonnelQualificationPortalQuery'],
    ['KBN06', '/zero-defect', modules.zero, 'cascadeZeroDefectFilterOptions', 'buildZeroDefectPortalQuery'],
  ] as const) {
    // A different factory's NCPK route comes first, as in the incident report.
    const routes = reactive([
      { routeId: `${prefix}_LCT_MESNCSMT_N12P15_DAY`, factoryCode: 'LCT_MESNCSMT', bigsscode: '制造一部', segcode: 'NCPK', sscode: 'N12P15', shiftCode: 'DAY' },
      { routeId: `${prefix}_LCT_MESNCHW_NA2P14_DAY`, factoryCode: 'LCT_MESNCHW', bigsscode: '制造二部', segcode: 'NCPK', sscode: 'NA2P14', shiftCode: 'DAY' },
      { routeId: `${prefix}_LCT_MESNCHW_NA2P15_DAY`, factoryCode: 'LCT_MESNCHW', bigsscode: '制造二部', segcode: 'NCPK', sscode: 'NA2P15', shiftCode: 'DAY' },
    ])
    for (let repeat = 0; repeat < 10; repeat++) {
      const selected = {
        base: '南昌', department: '南昌-制造-制造二部', workshop: '制造二部', process: 'NCPK',
        line: repeat % 2 ? 'NA2P15' : 'NA2P14', taktMinutes: repeat % 2 ? '5' : '',
      }
      const values = reactive<Record<string, string>>({})
      for (const [key, value] of Object.entries(selected)) {
        values[key] = value
        const options = api[cascade](routes, values)
        if (values.department) {
          assert.deepEqual(Array.from(options.workshop), ['制造二部'], 'Cascade must stay within the selected account set')
        }
      }
      const before = plainRecord.copyRecord(values)
      const query = api[build](routes, values)
      assert.deepEqual(plainRecord.copyRecord(values), before, 'Confirmation must not mutate input filters')
      for (const key of ['base', 'department', 'workshop', 'process', 'line']) {
        assert.equal(query[key], selected[key as keyof typeof selected], `${path}/${repeat}/${key}`)
      }
      assert.equal(query.routeId, `${prefix}_LCT_MESNCHW_${selected.line}_DAY`)
      assert.equal(query.taktMinutes, selected.taktMinutes || '10')
      assert.equal(modules.entries.hasPortalDashboardQuery(path, query), true, 'The actual route guard must accept the submitted query')
      const preview = modules.query.buildDashboardQuery(reactive({ editDashboard: 'personnel_qualification' }), reactive(query))
      assert.equal(preview.editDashboard, undefined)
      assert.equal(modules.entries.hasPortalDashboardQuery(path, preview), true)
      const edit = modules.entries.buildPortalEditLocation(path, reactive(query))
      assert.equal(edit.query.line, selected.line)
      assert.equal(edit.query.routeId, query.routeId)
    }
  }
}

verifyConfirm(loadConfirmModules())
// Reintroducing either reported trigger must fail the same repeated-selection scenario.
for (const [path, before, after] of [
  [files.personnel, '...copyRecord(values),', '...values,'],
  [files.zero, '{ ...copyRecord(query), workshop:', '{ ...query, workshop:'],
] as const) {
  assert.ok(read(path).includes(before))
  assert.throws(() => verifyConfirm(loadConfirmModules((file, source) => file === path ? source.replace(before, after) : source)),
    assert.AssertionError, `Regression must catch ${path}`)
}
console.log('PASS 人员资质/零缺陷：连续逐级选择、重复确认、正确账套/线体路由、必填守卫、查询编辑及 Chrome73 字段丢失故障注入/反向变异')
