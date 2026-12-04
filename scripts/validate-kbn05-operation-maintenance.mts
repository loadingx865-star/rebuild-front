/**
 * 开发辅助：仅执行纯数据模块、内存 Excel 与页面提交函数，不启动浏览器或访问网络。
 * node --import ./scripts/register-vite-alias.mjs --experimental-strip-types scripts/validate-kbn05-operation-maintenance.mts
 * 不写 Excel / JSON / 日志文件，不作为真实业务链验收。
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import ts from 'typescript'
import * as XLSX from 'xlsx'
import { computed, reactive, ref, nextTick } from 'vue'
import { AxiosError, type InternalAxiosRequestConfig } from 'axios'
import { httpClient } from '../src/api/http.ts'
import { pinia } from '../src/store/index.ts'
import { useAuthStore } from '../src/store/auth.ts'
import * as maintenanceApi from '../src/api/kbn05OperationMaintenance.ts'
import * as maintenanceData from '../src/api/kbn05OperationMaintenanceData.ts'
import { fetchProductionProcessWipSnapshot } from '../src/api/kbn05ProductionProcessWipSnapshot.ts'
import type { Kbn05OperationMaintenanceInput, Kbn05OperationMaintenanceRow } from '../src/api/kbn05OperationMaintenance.ts'

const results: Array<{ name: string; ok: boolean; message?: string }> = []
async function test(name: string, fn: () => void | Promise<void>): Promise<void> {
  try {
    await fn()
    results.push({ name, ok: true })
  } catch (error) {
    results.push({ name, ok: false, message: error instanceof Error ? error.message : String(error) })
  }
}

const sample: Kbn05OperationMaintenanceInput = {
  baseCode: 'CHECK_BASE', accountSet: 'CHECK_ACCOUNT', departmentName: 'CHECK_DEPARTMENT',
  customerName: '', processSection: 'CHECK_SECTION', sortNo: 42, sortno: 7, opUnifiedName: 'CHECK_OP', opCode: '',
}
function savedRow(input: Kbn05OperationMaintenanceInput): Kbn05OperationMaintenanceRow {
  return { ...input, id: String(input.sortNo ?? 100001), sortNo: input.sortNo ?? 100001, sortno: input.sortno ?? input.sortNo ?? 100001, maintainer: 'CHECK_ONLY', maintainedAt: 'CHECK_ONLY' }
}
const existing = [savedRow(sample), savedRow({ ...sample, sortNo: 99, opUnifiedName: 'CHECK_OP_2' })]
const newExcelRow = ['CHECK_BASE', 'CHECK_ACCOUNT', 'CHECK_DEPARTMENT', '', 'CHECK_SECTION', 42, 7, 'CHECK_OP', '']
const oldExcelRow = ['CHECK_BASE', 'CHECK_ACCOUNT', 'CHECK_DEPARTMENT', '', 'CHECK_SECTION', 'CHECK_OP', '']
const { OPERATION_MAINTENANCE_EXCEL_HEADERS: headers, OPERATION_MAINTENANCE_LEGACY_EXCEL_HEADERS: oldHeaders } = maintenanceData

function excelBuffer(rows: unknown[][], amend?: (worksheet: XLSX.WorkSheet) => void): ArrayBuffer {
  const workbook = XLSX.utils.book_new()
  const worksheet = XLSX.utils.aoa_to_sheet(rows)
  amend?.(worksheet)
  XLSX.utils.book_append_sheet(workbook, worksheet, 'CHECK_ONLY')
  return XLSX.write(workbook, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer
}

type CapturedRequest = { method: string; url: string; data: { operations: Kbn05OperationMaintenanceInput[]; expected?: Kbn05OperationMaintenanceRow | Kbn05OperationMaintenanceRow[]; operation?: Kbn05OperationMaintenanceInput }; authenticated: boolean }
const captured: CapturedRequest[] = []
let responseRows = existing
let responseStatus = 200
let snapshotPayload: unknown = null
const originalAdapter = httpClient.defaults.adapter
const authStore = useAuthStore(pinia)
httpClient.defaults.adapter = async (config: InternalAxiosRequestConfig) => {
  captured.push({
    method: String(config.method).toUpperCase(), url: String(config.url),
    data: config.data ? JSON.parse(config.data) : { operations: [] },
    authenticated: config.headers.get('Authorization') === 'Bearer development-only-contract-token',
  })
  if (responseStatus !== 200) {
    throw new AxiosError('denied', AxiosError.ERR_BAD_REQUEST, config, undefined, {
      config, status: responseStatus, statusText: 'denied', headers: {},
      data: { code: 'ACCESS_DENIED', message: 'CHECK_PERMISSION_DENIED' },
    })
  }
  const data = String(config.url).includes('/snapshot') && snapshotPayload !== null
    ? snapshotPayload : { operations: responseRows, warmupQueued: 2 }
  return { config, status: 200, statusText: 'OK', headers: {},
    data: String(config.url).includes('/snapshot') ? data : { code: 0, data } }
}

/** 从真实页面选择维护数据与提交函数，排除图表、布局、组件及所有 DOM 调用。 */
const pageSource = readFileSync(new URL('../src/views/dashboard/ProductionProcessWIPDashboard.vue', import.meta.url), 'utf8')
const scriptSource = pageSource.match(/<script setup lang="ts">([\s\S]*?)<\/script>/)?.[1]
assert.ok(scriptSource)
const selectedNames = new Set([
  'showOperationMaintenance', 'showOperationMaintenanceHelp', 'operationMaintenanceImportInput',
  'operationMaintenanceImportMode', 'operationMaintenanceImporting', 'operationMaintenanceRows',
  'operationMaintenanceLoading', 'operationMaintenanceSaving', 'operationMaintenanceLoadFailed',
  'operationMaintenanceFeedback', 'operationMaintenanceQuery', 'operationMaintenanceBaseFilter',
  'operationMaintenanceAccountFilter', 'operationMaintenanceDepartmentFilter', 'operationMaintenanceCustomerFilter',
  'operationMaintenanceSectionFilter', 'operationMaintenanceEntryVisible', 'operationMaintenanceEntryError',
  'operationMaintenanceDepartments', 'operationMaintenanceProcessSections', 'operationMaintenanceEntry',
  'operationMaintenanceBusy', 'operationMaintenanceWriteBlocked', 'OPERATION_MAINTENANCE_EXCEL_COLUMN_WIDTHS',
  'resetOperationMaintenanceFilters', 'resetOperationMaintenanceEntryForm', 'saveOperationMaintenanceInputs',
  'submitOperationMaintenanceEntry', 'removeOperationMaintenanceRow', 'parseOperationMaintenanceExcel',
  'cancelOperationMaintenanceImport', 'requestOperationMaintenanceImport', 'importOperationMaintenanceExcel',
  'downloadOperationMaintenanceTemplate', 'exportOperationMaintenanceRows', 'reloadOperationMaintenance',
  'operationMaintenanceSelectedIds', 'operationMaintenanceEditing', 'operationMaintenanceEditRequest',
  'operationMaintenanceEditingFactoryCode', 'operationMaintenanceEditLoading',
  'operationMaintenanceBases', 'operationMaintenanceTableRef', 'revealOperationMaintenanceEntry',
  'filteredOperationMaintenanceRows', 'operationMaintenanceMatchesFilter', 'selectedOperationMaintenanceRows',
  'allOperationMaintenanceRowsSelected', 'toggleOperationMaintenanceSelection',
  'removeOperationMaintenanceRows', 'mutateOperationMaintenance', 'editOperationMaintenanceRow',
  'handleOperationMaintenanceEntryBaseChange', 'handleOperationMaintenanceEntryFactoryChange',
])
const ast = ts.createSourceFile('maintenance-page.ts', scriptSource, ts.ScriptTarget.ESNext, true, ts.ScriptKind.TS)
const selectedStatements = ast.statements.filter((statement) => {
  if (ts.isFunctionDeclaration(statement)) return !!statement.name && selectedNames.has(statement.name.text)
  return ts.isVariableStatement(statement) && statement.declarationList.declarations.some(
    (declaration) => ts.isIdentifier(declaration.name) && selectedNames.has(declaration.name.text),
  )
})
const harnessSource = ts.transpileModule(
  `${selectedStatements.map((statement) => statement.getText(ast)).join('\n').replaceAll("import('xlsx')", 'Promise.resolve(globalThis.XLSX)')}\nObject.assign(globalThis, { ${[...selectedNames].join(', ')} });`,
  { compilerOptions: { target: ts.ScriptTarget.ES2023, module: ts.ModuleKind.None } },
).outputText

function harness() {
  captured.length = 0
  responseStatus = 200
  responseRows = existing
  const confirmations: string[] = []
  const workbooks: XLSX.WorkBook[] = []
  let confirmed = true
  let clicks = 0
  const input = { value: 'previous-file.xlsx', files: [] as Array<{ arrayBuffer: () => Promise<ArrayBuffer> }>, click: () => { clicks++ } }
  const context = {
    ...maintenanceApi, ...maintenanceData, ref, reactive, computed, nextTick, Error, apiMode: false,
    fetchKbn05OperationMaintenanceDepartments: async () => [{ factoryCode: sample.accountSet, displayName: sample.departmentName, baseCode: sample.baseCode }],
    fetchKbn05OperationMaintenanceProcessSections: async () => [{ processSection: sample.processSection }],
    window: { confirm: (message: string) => { confirmations.push(message); return confirmed } },
    XLSX: { ...XLSX, writeFile: (book: XLSX.WorkBook) => { workbooks.push(book) } },
  } as Record<string, any>
  runInNewContext(harnessSource, context)
  context.operationMaintenanceImportInput.value = input
  context.operationMaintenanceRows.value = [...existing]
  return { context, input, confirmations, workbooks, get clicks() { return clicks }, rejectConfirmation: () => { confirmed = false } }
}

async function importFile(h: ReturnType<typeof harness>, mode: maintenanceData.Kbn05OperationMaintenanceImportMode, buffer: ArrayBuffer) {
  h.context.requestOperationMaintenanceImport(mode)
  h.input.files = [{ arrayBuffer: async () => buffer }]
  await h.context.importOperationMaintenanceExcel({ target: h.input })
}

try {
  authStore.setToken('development-only-contract-token')

  await test('9列表头顺序和可空字段解析正确，显式顺序号留存', () => {
    assert.deepEqual(headers, ['基地', '账套', '制造部', '客户', '制程段', '序号', '工序顺序号', '工序', '关联工序'])
    assert.deepEqual(maintenanceData.parseOperationMaintenanceExcelRows([headers, newExcelRow]), { operations: [sample], legacyFormat: false })
  })
  await test('填报账套名称与筛选统一12统称完全相同', () => {
    assert.equal(maintenanceData.operationMaintenanceAccountSetName('LCT_MESSMT', '惠州SMT'), '惠州-制造-制造三部【二期】')
    assert.equal(maintenanceData.operationMaintenanceAccountSetName('惠州SMT'), '惠州-制造-制造三部【二期】')
    assert.equal(maintenanceData.operationMaintenanceAccountSetName('LCT_MES01', '惠州制造一部'), '惠州-制造-制造一部【二期4楼】')
    assert.equal(maintenanceData.operationMaintenanceAccountSetName('LCT_MESNCHW', '南昌制造二部'), '南昌-制造-制造二部')
  })
  await test('旧8列工序顺序号独立解析，不覆盖保留序号', () => {
    const previousHeaders = maintenanceData.OPERATION_MAINTENANCE_PREVIOUS_EXCEL_HEADERS
    const parsed = maintenanceData.parseOperationMaintenanceExcelRows([previousHeaders,
      ['CHECK_BASE', 'CHECK_ACCOUNT', 'CHECK_DEPARTMENT', '', '', 7, 'CHECK_OP', '']])
    assert.equal(parsed.operations[0].sortno, 7)
    assert.equal(parsed.operations[0].sortNo, undefined)
    assert.equal(parsed.operations[0].processSection, '')
  })
  await test('旧7列识别且省略sortNo，交由服务端自动编号', () => {
    const parsed = maintenanceData.parseOperationMaintenanceExcelRows([oldHeaders, oldExcelRow])
    assert.equal(parsed.legacyFormat, true)
    assert.equal('sortNo' in parsed.operations[0], false)
    assert.equal(parsed.operations[0].opUnifiedName, 'CHECK_OP')
  })
  await test('严格拒绝乱序、重复表头及额外列', () => {
    for (const invalidHeader of [[...headers].reverse(), [...headers, '额外列'], [...headers.slice(0, 7), '工序']]) {
      assert.throws(() => maintenanceData.parseOperationMaintenanceExcelRows([invalidHeader, newExcelRow]), /表头/)
    }
    assert.throws(() => maintenanceData.parseOperationMaintenanceExcelRows([headers, [...newExcelRow, 'extra']]), /超出 9 列/)
    assert.throws(() => maintenanceData.parseOperationMaintenanceExcelRows([oldHeaders, [...oldExcelRow, 'extra']]), /超出 7 列/)
  })
  await test('顺序号允许边界和整数文本，拒绝空值、负数、小数、非数、溢出', () => {
    for (const value of [1, 2147483647, '1', '2147483647', ' 00042 ']) {
      assert.equal(maintenanceData.parseOperationMaintenanceSortNo(value), Number(value))
    }
    for (const value of ['', ' ', undefined, null, 0, -1, 1.5, NaN, Infinity, 2147483648, '2147483648', '1.5', '1foo', '+1', '1e3', true]) {
      assert.throws(() => maintenanceData.parseOperationMaintenanceSortNo(value), /工序顺序号/)
      assert.throws(() => maintenanceData.parseOperationMaintenanceExcelRows([headers, newExcelRow.map((cell, index) => index === 6 ? value : cell)]), /工序顺序号/)
    }
  })
  await test('新9列顺序号必填，旧7列允许省略', () => {
    assert.throws(() => maintenanceData.parseOperationMaintenanceExcelRows([headers, [...newExcelRow.slice(0, 6), '', 'CHECK_OP']]), /不能为空/)
    const { sortNo, sortno, ...legacy } = sample
    maintenanceData.validateOperationMaintenanceInputs([legacy])
    assert.throws(() => maintenanceData.validateOperationMaintenanceInputs([{ ...sample, sortNo: 1.5 }]), /正整数/)
  })
  await test('空行不改变错误行号；必填、字段长度、1–500行约束有效', () => {
    assert.throws(() => maintenanceData.parseOperationMaintenanceExcelRows([headers, newExcelRow, [], [...newExcelRow.slice(0, 6), -1, 'OTHER_OP']]), /第 4 行/)
    assert.throws(() => maintenanceData.validateOperationMaintenanceInputs([{ ...sample, baseCode: '' }]), /基地/)
    assert.throws(() => maintenanceData.validateOperationMaintenanceInputs([{ ...sample, opUnifiedName: 'x'.repeat(256) }]), /255/)
    assert.throws(() => maintenanceData.parseOperationMaintenanceExcelRows([headers]), /未包含/)
    const many = Array.from({ length: 501 }, (_, index) => ({ ...sample, opUnifiedName: `CHECK_${index}` }))
    maintenanceData.validateOperationMaintenanceInputs(many.slice(0, 500))
    assert.throws(() => maintenanceData.validateOperationMaintenanceInputs(many), /500/)
  })
  await test('同范围同工序大小写不敏感，客户变体及相同顺序号允许并列', () => {
    assert.throws(() => maintenanceData.validateOperationMaintenanceInputs([sample, { ...sample, opUnifiedName: 'check_op' }]), /重复/)
    assert.throws(() => maintenanceData.parseOperationMaintenanceExcelRows([headers, newExcelRow, newExcelRow]), /第 3 行.*重复/)
    maintenanceData.validateOperationMaintenanceInputs([sample, { ...sample, customerName: 'CHECK_CUSTOMER' }, { ...sample, opUnifiedName: 'CHECK_OP_3' }])
  })
  await test('增删转换保留全部sortNo且不提交维护人或时间', () => {
    const converted = existing.map(maintenanceData.operationMaintenanceInputFromRow)
    assert.deepEqual(converted.map((item) => item.sortNo), [42, 99])
    assert.equal('maintainer' in converted[0], false)
    assert.equal('maintainedAt' in converted[0], false)
  })
  await test('全量导出保持9列、所有记录与数字顺序号，可无损回读', () => {
    const exported = maintenanceData.operationMaintenanceExcelRowsForExport(existing)
    assert.equal(exported.length, 3)
    assert.deepEqual(exported[0], headers)
    assert.equal(exported[1][5], 42)
    assert.deepEqual(maintenanceData.parseOperationMaintenanceExcelRows(exported).operations, existing.map(maintenanceData.operationMaintenanceInputFromRow))
  })
  await test('XLSX二进制读取路径保留文本显示格式，原始顺序号不被格式截断', async () => {
    const h = harness()
    const formatted = excelBuffer([headers, newExcelRow], (sheet) => { sheet.B2 = { t: 'n', v: 7, z: '000' } })
    const parsed = await h.context.parseOperationMaintenanceExcel({ arrayBuffer: async () => formatted })
    assert.equal(parsed.operations[0].accountSet, '007')
    for (const sortNo of [1.5, 2147483648]) {
      const bad = excelBuffer([headers, newExcelRow], (sheet) => { sheet.G2 = { t: 'n', v: sortNo, z: '0' } })
      await assert.rejects(h.context.parseOperationMaintenanceExcel({ arrayBuffer: async () => bad }), /正整数/)
    }
  })
  await test('空模板仅包含新9列表头，导出函数始终使用全量记录', async () => {
    const h = harness()
    await h.context.downloadOperationMaintenanceTemplate()
    const template = h.workbooks[0]
    assert.deepEqual(XLSX.utils.sheet_to_json(template.Sheets[template.SheetNames[0]], { header: 1 }), [headers])
    h.context.operationMaintenanceQuery.value = 'UNMATCHED'
    await h.context.exportOperationMaintenanceRows()
    const exported = h.workbooks[1]
    assert.equal(XLSX.utils.sheet_to_json(exported.Sheets[exported.SheetNames[0]], { header: 1 }).length, existing.length + 1)
  })
  await test('PUT和PATCH共用原endpoint、认证request及operations响应', async () => {
    captured.length = 0
    await maintenanceApi.replaceKbn05OperationMaintenance([sample])
    const merged = await maintenanceApi.mergeKbn05OperationMaintenance([sample])
    assert.deepEqual(captured.map((entry) => entry.method), ['PUT', 'PATCH'])
    assert.ok(captured.every((entry) => entry.url === '/v1/dashboards/PRODUCTION_PROCESS_WIP/operation-maintenance' && entry.authenticated))
    assert.deepEqual(captured.map((entry) => entry.data), [{ operations: [sample] }, { operations: [sample] }])
    assert.deepEqual(merged, { operations: existing, warmupQueued: 2 })
  })
  await test('401/403失败不会重试、降级PUT或返回伪成功', async () => {
    for (const status of [401, 403]) {
      captured.length = 0
      responseStatus = status
      authStore.setToken(null)
      await assert.rejects(maintenanceApi.mergeKbn05OperationMaintenance([sample]), /CHECK_PERMISSION_DENIED/)
      await assert.rejects(maintenanceApi.replaceKbn05OperationMaintenance([sample]), /CHECK_PERMISSION_DENIED/)
      assert.deepEqual(captured.map((entry) => entry.method), ['PATCH', 'PUT'])
    }
    responseStatus = 200
    authStore.setToken('development-only-contract-token')
  })
  await test('新增只PATCH新行，避免覆盖并发编辑并保留显式顺序号', async () => {
    const h = harness()
    Object.assign(h.context.operationMaintenanceEntry, { ...sample, factoryCode: sample.accountSet, sortNo: '7', sortno: '8', opUnifiedName: 'CHECK_NEW' })
    h.context.operationMaintenanceDepartments.value = [{ factoryCode: sample.accountSet, displayName: sample.departmentName }]
    await h.context.submitOperationMaintenanceEntry()
    assert.equal(captured[0].method, 'PATCH')
    assert.deepEqual(captured[0].data.operations.map((item) => item.sortNo), [7])
    assert.equal(captured[0].data.operations[0].sortno, 8)
    assert.equal(captured[0].data.operations[0].accountSet, sample.departmentName)
    assert.equal(h.context.operationMaintenanceEntry.sortno, '')
  })
  await test('新增缺失或无效顺序号时不会提交', async () => {
    for (const value of ['', -1, 1.5, '2147483648']) {
      const h = harness()
      Object.assign(h.context.operationMaintenanceEntry, { ...sample, factoryCode: sample.accountSet, sortno: value })
      h.context.operationMaintenanceDepartments.value = [{ factoryCode: sample.accountSet, displayName: sample.departmentName }]
      await h.context.submitOperationMaintenanceEntry()
      assert.equal(captured.length, 0)
      assert.match(h.context.operationMaintenanceEntryError.value, /工序顺序号/)
    }
  })
  await test('删除只提交选中ID及旧字段、审计，不回写剩余行且保留必要确认', async () => {
    const h = harness()
    await h.context.removeOperationMaintenanceRow(h.context.operationMaintenanceRows.value[0])
    assert.equal(h.confirmations.length, 1)
    assert.equal(captured[0].method, 'DELETE')
    assert.deepEqual(captured[0].data, { expected: [existing[0]] })
  })
  await test('修改复用原表单，按ID提交单条且原范围/序号/审计作为并发条件', async () => {
    const h = harness()
    await h.context.editOperationMaintenanceRow(h.context.operationMaintenanceRows.value[0])
    assert.equal(h.context.operationMaintenanceEntry.opUnifiedName, sample.opUnifiedName)
    assert.equal(h.context.operationMaintenanceEntry.sortNo, 42)
    assert.equal(h.context.operationMaintenanceEntry.sortno, 7)
    assert.equal(h.context.operationMaintenanceEditing.value.id, existing[0].id)
    h.context.operationMaintenanceEntry.opUnifiedName = 'RENAMED'
    await h.context.submitOperationMaintenanceEntry()
    assert.equal(captured.length, 1)
    assert.equal(captured[0].method, 'PUT')
    assert.equal(captured[0].url, `/v1/dashboards/PRODUCTION_PROCESS_WIP/operation-maintenance/${existing[0].id}`)
    assert.deepEqual(captured[0].data, { expected: existing[0], operation: { ...sample, opUnifiedName: 'RENAMED' } })
    assert.equal(h.context.operationMaintenanceEditing.value, null)
  })
  await test('批量删除只包含当前筛选显式选中ID，不提交隐藏或未选中范围', async () => {
    const h = harness()
    const keep = savedRow({ ...sample, sortNo: 101, opUnifiedName: 'HIDDEN', accountSet: 'OTHER' })
    h.context.operationMaintenanceRows.value = [...existing, keep]
    h.context.operationMaintenanceQuery.value = 'CHECK_OP'
    h.context.toggleOperationMaintenanceSelection()
    assert.deepEqual(Array.from(h.context.operationMaintenanceSelectedIds.value), existing.map((row) => row.id))
    responseRows = [keep]
    await h.context.removeOperationMaintenanceRows(h.context.selectedOperationMaintenanceRows.value)
    assert.equal(captured.length, 1)
    assert.equal(captured[0].method, 'DELETE')
    assert.deepEqual(captured[0].data, { expected: existing })
    assert.equal(h.context.operationMaintenanceRows.value[0].id, keep.id)
    assert.equal(h.context.operationMaintenanceSelectedIds.value.length, 0)
  })
  await test('重复或缺失ID禁止传输，保留BIGINT字符串精度', async () => {
    const h = harness()
    await assert.rejects(maintenanceApi.deleteKbn05OperationMaintenance([existing[0], existing[0]]), /ID/)
    await assert.rejects(maintenanceApi.updateKbn05OperationMaintenance({ ...existing[0], id: undefined }, sample), /ID/)
    assert.equal(captured.length, 0)
    await maintenanceApi.updateKbn05OperationMaintenance({ ...existing[0], id: '9223372036854775807' }, sample)
    assert.ok(captured[0].url.endsWith('/9223372036854775807'))
    assert.equal(h.context.operationMaintenanceRows.value.length, 2)
  })
  await test('取消、空选择和删除全部均无写请求，409保留原记录和编辑内容', async () => {
    const h = harness()
    h.rejectConfirmation()
    await h.context.removeOperationMaintenanceRows([existing[0]])
    await h.context.removeOperationMaintenanceRows([])
    await h.context.removeOperationMaintenanceRows(existing)
    assert.equal(captured.length, 0)
    await h.context.editOperationMaintenanceRow(h.context.operationMaintenanceRows.value[0])
    h.context.operationMaintenanceEntry.opCode = 'CHANGED'
    responseStatus = 409
    await h.context.submitOperationMaintenanceEntry()
    assert.equal(captured.length, 1)
    assert.deepEqual(Array.from(h.context.operationMaintenanceRows.value, (row: Kbn05OperationMaintenanceRow) => row.id), existing.map((row) => row.id))
    assert.equal(h.context.operationMaintenanceEditing.value.id, existing[0].id)
    assert.equal(h.context.operationMaintenanceEntry.opCode, 'CHANGED')
    assert.match(h.context.operationMaintenanceFeedback.value, /操作失败/)
    assert.match(h.context.operationMaintenanceFeedback.value, /重新读取/)
  })
  await test('取消编辑后迟到目录不会恢复旧范围或编辑目标', async () => {
    const h = harness()
    let resolveDepartments!: (rows: unknown[]) => void
    h.context.fetchKbn05OperationMaintenanceDepartments = () => new Promise((resolve) => { resolveDepartments = resolve })
    const pending = h.context.editOperationMaintenanceRow(h.context.operationMaintenanceRows.value[0])
    assert.equal(h.context.operationMaintenanceEditLoading.value, true)
    h.context.resetOperationMaintenanceEntryForm()
    resolveDepartments([{ factoryCode: sample.accountSet, displayName: sample.departmentName, baseCode: sample.baseCode }])
    await pending
    assert.equal(h.context.operationMaintenanceEditing.value, null)
    assert.equal(h.context.operationMaintenanceEditLoading.value, false)
    assert.equal(h.context.operationMaintenanceEntry.factoryCode, '')
    assert.equal(h.context.operationMaintenanceDepartments.value.length, 0)
  })
  await test('编辑表单切换基地时旧请求不会覆盖新基地候选', async () => {
    const h = harness()
    const resolvers = new Map<string, (rows: unknown[]) => void>()
    h.context.fetchKbn05OperationMaintenanceDepartments = (base: string) => new Promise((resolve) => { resolvers.set(base, resolve) })
    h.context.operationMaintenanceEntry.baseCode = 'A'
    const first = h.context.handleOperationMaintenanceEntryBaseChange()
    h.context.operationMaintenanceEntry.baseCode = 'B'
    const second = h.context.handleOperationMaintenanceEntryBaseChange()
    resolvers.get('B')!([{ factoryCode: 'B-ACCOUNT', displayName: 'B', baseCode: 'B' }])
    await second
    resolvers.get('A')!([{ factoryCode: 'A-ACCOUNT', displayName: 'A', baseCode: 'A' }])
    await first
    assert.equal(h.context.operationMaintenanceDepartments.value[0].factoryCode, 'B-ACCOUNT')
    assert.equal(h.context.operationMaintenanceEntry.baseCode, 'B')
  })
  await test('增量实际PATCH只提交文件行，不拼接已有列表，反馈采用服务端合并总数', async () => {
    const h = harness()
    responseRows = [...existing, savedRow({ ...sample, sortNo: 15, opUnifiedName: 'FILE_OUTSIDE' })]
    await importFile(h, 'incremental', excelBuffer([headers, newExcelRow]))
    assert.equal(h.confirmations.length, 0)
    assert.equal(captured[0].method, 'PATCH')
    assert.deepEqual(captured[0].data, { operations: [sample] })
    assert.equal(h.context.operationMaintenanceRows.value.length, 3)
    assert.match(h.context.operationMaintenanceFeedback.value, /增量导入成功.*文件 1 行.*合并后共 3 条.*文件外记录保留/)
    assert.equal(h.input.value, '')
    assert.equal(h.context.operationMaintenanceImportMode.value, null)
  })
  await test('全量实际PUT只提交文件，确认覆盖全部且反馈区分模式', async () => {
    const h = harness()
    responseRows = [savedRow(sample)]
    await importFile(h, 'replace', excelBuffer([headers, newExcelRow]))
    assert.equal(h.confirmations.length, 1)
    assert.match(h.confirmations[0], /全部.*删除/)
    assert.equal(captured[0].method, 'PUT')
    assert.deepEqual(captured[0].data, { operations: [sample] })
    assert.match(h.context.operationMaintenanceFeedback.value, /全量覆盖导入成功.*文件 1 行.*整表保存共 1 条/)
  })
  await test('旧7列实际PATCH/PUT都省略顺序号，并明确提示自动编号', async () => {
    for (const mode of ['incremental', 'replace'] as const) {
      const h = harness()
      await importFile(h, mode, excelBuffer([oldHeaders, oldExcelRow]))
      assert.equal(captured[0].method, mode === 'incremental' ? 'PATCH' : 'PUT')
      assert.equal('sortNo' in captured[0].data.operations[0], false)
      assert.match(h.context.operationMaintenanceFeedback.value, /兼容表头.*服务端保留或自动补齐/)
    }
  })
  await test('覆盖确认拒绝、取消选文件、无文件事件均复位且不提交', async () => {
    const h = harness()
    h.rejectConfirmation()
    h.context.requestOperationMaintenanceImport('replace')
    assert.equal(h.clicks, 0)
    assert.equal(h.context.operationMaintenanceImportMode.value, null)
    assert.equal(h.input.value, '')
    h.context.requestOperationMaintenanceImport('incremental')
    h.context.cancelOperationMaintenanceImport()
    await h.context.importOperationMaintenanceExcel({ target: h.input })
    assert.equal(captured.length, 0)
    assert.equal(h.context.operationMaintenanceImporting.value, false)
  })
  await test('文件解析期间重复导入、新增、删除、重读均被阻止，模式不串写', async () => {
    const h = harness()
    let resolveRead!: (buffer: ArrayBuffer) => void
    const reading = new Promise<ArrayBuffer>((resolve) => { resolveRead = resolve })
    h.context.requestOperationMaintenanceImport('incremental')
    h.input.files = [{ arrayBuffer: () => reading }]
    const pending = h.context.importOperationMaintenanceExcel({ target: h.input })
    assert.equal(h.context.operationMaintenanceBusy.value, true)
    h.context.requestOperationMaintenanceImport('replace')
    await h.context.submitOperationMaintenanceEntry()
    await h.context.removeOperationMaintenanceRow(h.context.operationMaintenanceRows.value[0])
    await h.context.reloadOperationMaintenance()
    await h.context.importOperationMaintenanceExcel({ target: h.input })
    assert.equal(captured.length, 0)
    assert.equal(h.confirmations.length, 0)
    resolveRead(excelBuffer([headers, newExcelRow]))
    await pending
    assert.deepEqual(captured.map((entry) => entry.method), ['PATCH'])
    assert.equal(h.context.operationMaintenanceBusy.value, false)
  })
  await test('解析失败及权限拒绝保持旧列表、清输入且反馈失败', async () => {
    const h = harness()
    await importFile(h, 'incremental', excelBuffer([headers, newExcelRow.map((value, index) => index === 5 ? 1.5 : value)]))
    assert.equal(captured.length, 0)
    assert.match(h.context.operationMaintenanceFeedback.value, /增量导入失败.*正整数/)
    responseStatus = 403
    await importFile(h, 'incremental', excelBuffer([headers, newExcelRow]))
    assert.deepEqual(captured.map((entry) => entry.method), ['PATCH'])
    assert.deepEqual(Array.from(h.context.operationMaintenanceRows.value, (row: Kbn05OperationMaintenanceRow) => row.sortNo), [42, 99])
    assert.match(h.context.operationMaintenanceFeedback.value, /增量保存失败.*CHECK_PERMISSION_DENIED/)
    assert.equal(h.input.value, '')
    assert.equal(h.context.operationMaintenanceBusy.value, false)
  })
  await test('读取失败阻止整表增删/导入，表单与列表标签和入口合同保持', async () => {
    const h = harness()
    h.context.operationMaintenanceLoadFailed.value = true
    h.context.requestOperationMaintenanceImport('incremental')
    await h.context.submitOperationMaintenanceEntry()
    await h.context.removeOperationMaintenanceRow(h.context.operationMaintenanceRows.value[0])
    assert.equal(captured.length, 0)
    assert.equal(h.clicks, 0)
    assert.match(pageSource, /<th>工序顺序号<\/th>/)
    assert.match(pageSource, /v-model="operationMaintenanceEntry\.sortno"[^>]*step="1"[^>]*required/)
    assert.match(pageSource, /requestOperationMaintenanceImport\('incremental'\)/)
    assert.match(pageSource, /requestOperationMaintenanceImport\('replace'\)/)
    assert.match(pageSource, /@cancel="cancelOperationMaintenanceImport"/)
  })
  await test('快照真实数据模块保留同名不同顺序列、空名称、独立rowKey和NULL数值', async () => {
    snapshotPayload = {
      header: { factory: { displayName: 'CHECK_ACCOUNT' } },
      operationColumns: [
        { opCode: 'OP1', opUnifiedName: 'Same', columnKey: 'first', sortNo: 1, colNum: 17 },
        { opCode: 'OP2', opUnifiedName: 'Same', columnKey: 'second', sortNo: 2, colNum: 18 },
        { opCode: 'OP3', opUnifiedName: '', columnKey: 'blank', sortNo: 3, colNum: 19 },
      ],
      lineStationWip: { defaultSelection: { lineCode: 'LINE' }, series: [] },
      lineWipAnalysis: { series: [] },
      detailTable: { rows: [
        { rowKey: 'one', lineCode: 'LINE', moCode: 'MO', itemCode: 'ITEM', wipSum: 5,
          operationValues: { first: 2, second: 3, blank: null } },
        { rowKey: 'null-row', lineCode: 'LINE', moCode: null, itemCode: null, wipSum: null,
          operationValues: { first: null, second: null, blank: null } },
      ] },
    }
    const result = await fetchProductionProcessWipSnapshot({ routeId: 'CHECK_COLUMN_IDENTITY' }, { bypassCache: true })
    assert.deepEqual(result.data?.operationColumns.map((column) => column.columnKey), ['first', 'second', 'blank'])
    assert.deepEqual(result.data?.lineWIP.categories, ['Same', 'Same', ''])
    assert.deepEqual(result.data?.lineWIP.values, [2, 3, null])
    assert.deepEqual(result.data?.projectInfo.map((row) => row.rowKey), ['one', 'null-row'])
    assert.equal(result.data?.projectInfo[1].wip, null)
    assert.deepEqual(result.data?.projectInfo[0].operationValues, { first: 2, second: 3, blank: null })
    snapshotPayload = null
  })

} finally {
  httpClient.defaults.adapter = originalAdapter
  authStore.clearAuth()
}

console.log(JSON.stringify({ kind: 'development-only-no-browser-no-network', passed: results.filter((item) => item.ok).length, total: results.length, results }, null, 2))
if (results.some((item) => !item.ok)) process.exitCode = 1
