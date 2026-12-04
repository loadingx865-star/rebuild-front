import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { applyPlainPlaceholder } from '../src/components/portal/filterPanelBehavior.ts'

/**
 * 「筛选项提示恒为『请选择XXX』」契约（用户 2026-09-27 报案）。
 *
 * 报看板：设备保养看板、人员资质看板、零缺陷看板；
 * 原话：「筛选项的提示 无论在什么情况下都是 请选择XXX，不要出现技术用语」。
 *
 * 本测试锁三件事：
 *  1. 纯函数 `applyPlainPlaceholder` 的语义（声明 plainPlaceholder ⇒ 无视 placeholder 一律「请选择{label}」）；
 *  2. 三块看板的字段配置**每个字段**都声明了 `plainPlaceholder`，且配置里不再留技术用语文案
 *     （人员资质与零缺陷共用 `ZERO_DEFECT_FAMILY_FILTER_FIELDS`，两者必须同时在表内）；
 *  3. 渲染层（`FilterPanel.getFieldPlaceholder`）把纯函数放在**级联分支之前**调用，
 *     否则父级未选时又会回退成「请先选择X」。
 */

const results: Array<{ name: string; ok: boolean; message?: string }> = []

function test(name: string, fn: () => void): void {
  try {
    fn()
    results.push({ name, ok: true })
  } catch (error) {
    results.push({ name, ok: false, message: error instanceof Error ? error.message : String(error) })
  }
}

const portalSource = readFileSync(new URL('../src/views/Portal.vue', import.meta.url), 'utf8')
const filterPanelSource = readFileSync(
  new URL('../src/components/portal/FilterPanel.vue', import.meta.url),
  'utf8',
)

/** 现场看不懂的接户口径（含这些字样即判失败）。 */
const JARGON = [
  'sourceSystemCode',
  'bigsscode',
  'factoryCode',
  'segcode',
  'sscode',
  'AMS',
  'MES',
  'C#',
  '模糊查询',
  '加载',
  '对齐',
  '未选时',
  '默认全部',
  '留空',
]

/** 从源码里切出 `名字: [` … 同级 `]` 的配置块（只做文本级切片，够用且不引入解析器）。 */
function sliceBlock(source: string, startMarker: string): string {
  const start = source.indexOf(startMarker)
  assert.notEqual(start, -1, `源码里找不到 ${startMarker}`)
  const endMarker = startMarker.includes(': [')
    ? startMarker.replace(': [', ': [\n')
    : startMarker
  void endMarker
  // 从起始处逐行扫到缩进不深于起始行的 `]`
  const startLine = source.lastIndexOf('\n', start)
  const indent = source.slice(startLine + 1).match(/^\s*/)?.[0].length ?? 0
  const lines = source.slice(start).split('\n')
  const collected: string[] = []
  for (const line of lines) {
    if (collected.length > 0 && /^\s*\]/.test(line) && (line.match(/^\s*/)?.[0].length ?? 0) <= indent) {
      collected.push(line)
      break
    }
    collected.push(line)
  }
  return collected.join('\n')
}

/** 统计配置块里的字段数（`key: 'x'` 行）与声明了 plainPlaceholder 的字段数。 */
function countFields(block: string): { keys: string[]; plainKeys: string[] } {
  const keys = [...block.matchAll(/key:\s*'([^']+)'/g)].map((match) => match[1])
  const plainKeys = [...block.matchAll(/key:\s*'([^']+)'[\s\S]*?plainPlaceholder:\s*true/g)].map(
    (match) => match[1],
  )
  return { keys, plainKeys }
}

test('applyPlainPlaceholder：声明后无视 placeholder，一律「请选择{label}」', () => {
  assert.equal(
    applyPlainPlaceholder({ label: '账套', plainPlaceholder: true }, '账套（AMS 编号经 sourceSystemCode 映射）'),
    '请选择账套',
  )
  assert.equal(applyPlainPlaceholder({ label: '基地', plainPlaceholder: true }, ''), '请选择基地')
  assert.equal(
    applyPlainPlaceholder({ label: '线体', plainPlaceholder: true }, '输入线体关键字模糊查询'),
    '请选择线体',
  )
})

test('applyPlainPlaceholder：未声明时原样透传（其它看板零影响）', () => {
  assert.equal(applyPlainPlaceholder({ label: '基地' }, '请输入或选择基地'), '请输入或选择基地')
  assert.equal(applyPlainPlaceholder({ label: '线体', plainPlaceholder: false }, ''), '')
})

test('FilterPanel：getFieldPlaceholder 先过 applyPlainPlaceholder，再走级联/搜索分支', () => {
  assert.match(
    filterPanelSource,
    /function getFieldPlaceholder\(field: DashboardField\): string \{[\s\S]{0,600}?applyPlainPlaceholder\(field, resolveDynamicFieldPlaceholder\(field\)\)/,
  )
  // 级联分支（「请先选择X」）必须留在一个**独立函数**里，由纯函数包装调用，不能先返回
  assert.match(filterPanelSource, /function resolveDynamicFieldPlaceholder\(field: DashboardField\): string \{/)
  assert.doesNotMatch(
    filterPanelSource,
    /function getFieldPlaceholder\(field: DashboardField\): string \{[\s\S]{0,400}?`请先选择/,
  )
})

const zeroDefectFamily = sliceBlock(portalSource, 'const ZERO_DEFECT_FAMILY_FILTER_FIELDS: DashboardField[] = [')
const equipmentMaintenance = sliceBlock(portalSource, '  equipment_maintenance: [')

test('零缺陷/人员资质共用字段链：每个字段都声明 plainPlaceholder', () => {
  const { keys, plainKeys } = countFields(zeroDefectFamily)
  assert.ok(keys.length >= 7, `字段数异常：${keys.join(',')}`)
  assert.deepEqual(
    keys.filter((key) => !plainKeys.includes(key)),
    [],
    '以下字段缺 plainPlaceholder',
  )
})

test('设备保养：四个字段都声明 plainPlaceholder', () => {
  const { keys, plainKeys } = countFields(equipmentMaintenance)
  assert.deepEqual(keys, ['base', 'department', 'processSection', 'line'])
  assert.deepEqual(
    keys.filter((key) => !plainKeys.includes(key)),
    [],
    '以下字段缺 plainPlaceholder',
  )
})

test('零缺陷与人员资质都挂在该字段链上（两块看板同时生效）', () => {
  assert.match(portalSource, /zero_defect: ZERO_DEFECT_FAMILY_FILTER_FIELDS,/)
  assert.match(portalSource, /personnel_qualification: ZERO_DEFECT_FAMILY_FILTER_FIELDS,/)
})

test('配置块不再残留技术用语与「请先选择X」占位文案', () => {
  /** 只看代码行，忽略注释（注释里会引用旧文案作为反例）。 */
  const codeOnly = (block: string) =>
    block
      .split('\n')
      .filter((line) => !/^\s*(\/\/|\/\*|\*)/.test(line))
      .join('\n')
  for (const [name, block] of [
    ['ZERO_DEFECT_FAMILY_FILTER_FIELDS', codeOnly(zeroDefectFamily)],
    ['equipment_maintenance', codeOnly(equipmentMaintenance)],
  ] as const) {
    assert.doesNotMatch(block, /^\s*placeholder:/m, `${name} 仍在配置 placeholder`)
    for (const token of JARGON) {
      assert.ok(!block.includes(token), `${name} 残留技术用语：${token}`)
    }
  }
})

test('Portal 字段配置弹窗也走同一纯函数（不再各自拼「请输入/请选择」）', () => {
  const modalStart = portalSource.indexOf('class="field-grid"')
  const modalEnd = portalSource.indexOf('class="modal-footer"', modalStart)
  assert.ok(modalStart !== -1 && modalEnd > modalStart, '找不到字段配置弹窗区域')
  const modal = portalSource.slice(modalStart, modalEnd)
  const calls = [...modal.matchAll(/applyPlainPlaceholder\(field,/g)].length
  assert.equal(calls, 6, `字段配置弹窗的渲染点应全部改用 applyPlainPlaceholder，实测 ${calls} 处`)
  const rawLines = modal
    .split('\n')
    .filter((line) => line.includes('field.placeholder ||') && !line.includes('applyPlainPlaceholder('))
  assert.deepEqual(rawLines, [], '仍有没有过纯函数的 field.placeholder 渲染点')
})

const failed = results.filter((result) => !result.ok)
for (const result of results) {
  console.log(`${result.ok ? 'ok  ' : 'FAIL'} - ${result.name}${result.message ? ` :: ${result.message}` : ''}`)
}
console.log(`\n${results.length - failed.length}/${results.length} 通过`)
if (failed.length > 0) process.exit(1)
