import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  needsOnDemandKeyboard,
  usesNonTypableCandidateDisplay,
} from '../src/components/portal/filterPanelBehavior.ts'

/**
 * 「筛选控件形态 / 安卓智能电视软键盘」契约。
 *
 * 口径：安卓智能电视的 Chrome 里，只要筛选控件是可聚焦的文本控件就会拉起系统软键盘，因此
 * **所有筛选项默认都不产生文本输入焦点**。只有真的需要打字的字段（`number` / `date` / `searchable`，
 * 即 `filterPanelBehavior.needsOnDemandKeyboard`）行内多一个键盘 icon
 *（`button.scope-keyboard-trigger`），点了才切出真实输入框并 `focus()`。字段形态只有三种：
 *   - `display`  = 候选型展示层（无键盘 icon，点它不弹软键盘）；
 *   - `keyboard` = 默认同样是展示层（空闲态无可编辑 input），但行内有键盘 icon，可按需唤起；
 *   - `native`   = 原生 select / checkbox，本来就不弹软键盘。
 *
 * 本脚本锁四件事：
 *  1. 两个纯函数 `usesNonTypableCandidateDisplay`（`searchable` 不参与判定）与
 *     `needsOnDemandKeyboard` 的真值表；
 *  2. **逐字段**复现 `Portal.vue` / `kbn10UsageMapping.ts` 里 21 个看板的字段表，
 *     按判据算出 `display | keyboard | native`，与基线 `scripts/fixtures/filter-keyboard-expectation.json`
 *     完全一致（21 看板 / 140 字段：display 104 / keyboard 33 / native 3；HMI「机型」自 2026-11-03 起
 *     是多选 + 可搜索 → keyboard）；
 *  3. 渲染层源码不再残留旧白名单常量，两处 `<Combobox>` 分支都把展示层判据接到
 *     `:preserve-full-text` / `:contain-full-text`，且展示层判据仍是「模板同源谓词 + 非输入态」；
 *  4. 基线由源码文本推导（不是抄一份常量表），源码与基线脱节即报红。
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

// ────────────────────────────────────────────────────────────────────────────
// 极简 JS 字面量解析器：只认识这些配置文件用到的构造（字符串 / 数字 / 布尔 /
// 数组 / 对象 / 未知表达式占位符），足够把字段表从源码里「读」出来，且不引入解析依赖。
// ────────────────────────────────────────────────────────────────────────────

const RAW = Symbol('raw-expression')

class JsLiteralParser {
  private i: number
  private readonly src: string

  constructor(src: string, start: number) {
    this.src = src
    this.i = start
  }

  get index(): number {
    return this.i
  }

  private skipTrivia(): void {
    for (;;) {
      const c = this.src[this.i]
      if (c === undefined) return
      if (c === ' ' || c === '\t' || c === '\n' || c === '\r' || c === '\f' || c === '\v') {
        this.i++
        continue
      }
      if (c === '/' && this.src[this.i + 1] === '/') {
        const nl = this.src.indexOf('\n', this.i)
        this.i = nl === -1 ? this.src.length : nl + 1
        continue
      }
      if (c === '/' && this.src[this.i + 1] === '*') {
        const end = this.src.indexOf('*/', this.i + 2)
        this.i = end === -1 ? this.src.length : end + 2
        continue
      }
      return
    }
  }

  private parseString(quote: string): string {
    this.i++ // 开引号
    let out = ''
    while (this.i < this.src.length) {
      const c = this.src[this.i]
      if (c === '\\') {
        out += this.src[this.i + 1] ?? ''
        this.i += 2
        continue
      }
      if (c === quote) {
        this.i++
        break
      }
      out += c
      this.i++
    }
    return out
  }

  private parseArray(): unknown[] {
    this.skipTrivia()
    assert.equal(this.src[this.i], '[', `数组起始符异常 @${this.i}`)
    this.i++
    const out: unknown[] = []
    for (;;) {
      this.skipTrivia()
      if (this.src[this.i] === ']') {
        this.i++
        break
      }
      out.push(this.parseValue())
      this.skipTrivia()
      if (this.src[this.i] === ',') {
        this.i++
        continue
      }
      assert.equal(this.src[this.i], ']', `数组分隔符异常 @${this.i}`)
    }
    return out
  }

  private parseKey(): string {
    const c = this.src[this.i]
    if (c === '"' || c === "'") return this.parseString(c)
    const match = /^[A-Za-z_$][\w$]*/.exec(this.src.slice(this.i))
    assert.ok(match, `对象键解析失败 @${this.i}`)
    this.i += match[0].length
    return match[0]
  }

  private parseRawExpression(): typeof RAW {
    let depth = 0
    while (this.i < this.src.length) {
      const c = this.src[this.i]
      if (c === '"' || c === "'" || c === '`') {
        this.parseString(c)
        continue
      }
      if ('([{'.includes(c)) depth++
      else if (')]}'.includes(c)) {
        if (depth === 0) break
        depth--
      } else if (c === ',' && depth === 0) {
        break
      }
      this.i++
    }
    return RAW
  }

  private parseObject(): Record<string, unknown> {
    this.skipTrivia()
    assert.equal(this.src[this.i], '{', `对象起始符异常 @${this.i}`)
    this.i++
    const out: Record<string, unknown> = {}
    for (;;) {
      this.skipTrivia()
      if (this.src[this.i] === '}') {
        this.i++
        break
      }
      if (this.src.startsWith('...', this.i)) {
        this.i += 3
        this.parseValue()
      } else {
        const key = this.parseKey()
        this.skipTrivia()
        assert.equal(this.src[this.i], ':', `对象缺少冒号 @${this.i}`)
        this.i++
        out[key] = this.parseValue()
      }
      this.skipTrivia()
      if (this.src[this.i] === ',') {
        this.i++
        continue
      }
      assert.equal(this.src[this.i], '}', `对象分隔符异常 @${this.i}`)
    }
    return out
  }

  parseValue(): unknown {
    this.skipTrivia()
    const c = this.src[this.i]
    if (c === '[') return this.parseArray()
    if (c === '{') return this.parseObject()
    if (c === '"' || c === "'" || c === '`') return this.parseString(c)
    const rest = this.src.slice(this.i, this.i + 12)
    if (/^true\b/.test(rest)) {
      this.i += 4
      return true
    }
    if (/^false\b/.test(rest)) {
      this.i += 5
      return false
    }
    if (/^null\b/.test(rest)) {
      this.i += 4
      return null
    }
    if (/^undefined\b/.test(rest)) {
      this.i += 9
      return undefined
    }
    if (/^-?\d/.test(rest)) {
      const match = /^-?\d+(?:\.\d+)?/.exec(rest)
      assert.ok(match, `数字解析失败 @${this.i}`)
      this.i += match[0].length
      return Number(match[0])
    }
    return this.parseRawExpression()
  }
}

/** 在源码里定位 marker，再从 marker 之后的第一个 open 字符开始解析。 */
function parseAfter(source: string, marker: string, open: string, file: string): unknown {
  const at = source.indexOf(marker)
  assert.notEqual(at, -1, `${file} 里找不到标记：${marker}`)
  const openAt = source.indexOf(open, at + marker.length)
  assert.notEqual(openAt, -1, `${file} 里 ${marker} 之后找不到 ${open}`)
  return new JsLiteralParser(source, openAt).parseValue()
}

// ────────────────────────────────────────────────────────────────────────────
// 从源码文本复现字段表
// ────────────────────────────────────────────────────────────────────────────

const portalSource = readFileSync(new URL('../src/views/Portal.vue', import.meta.url), 'utf8')
const kbn10Source = readFileSync(new URL('../src/api/kbn10UsageMapping.ts', import.meta.url), 'utf8')
const filterPanelSource = readFileSync(
  new URL('../src/components/portal/FilterPanel.vue', import.meta.url),
  'utf8',
)
const baseline = JSON.parse(
  readFileSync(new URL('./fixtures/filter-keyboard-expectation.json', import.meta.url), 'utf8'),
) as { dashboards: Record<string, { fields: Record<string, Kind> }> }

type Kind = 'display' | 'keyboard' | 'native'

interface FieldModel {
  key: string
  fieldType?: string
  multiple: boolean
  searchable: boolean
  /** 只读字段（如 zero_defect 族的 `processSectionDisplay`）复用 Combobox 展示层，必须参与形态判定。 */
  readonly: boolean
}

function toFieldModel(value: unknown, where: string): FieldModel {
  assert.ok(value && typeof value === 'object' && !Array.isArray(value), `${where} 字段不是对象`)
  const record = value as Record<string, unknown>
  const key = record.key
  assert.equal(typeof key, 'string', `${where} 字段缺少字符串 key`)
  return {
    key: key as string,
    fieldType: typeof record.fieldType === 'string' ? record.fieldType : undefined,
    multiple: record.multiple === true,
    searchable: record.searchable === true,
    readonly: record.readonly === true,
  }
}

function toFieldList(value: unknown, where: string): FieldModel[] {
  assert.ok(Array.isArray(value), `${where} 不是数组`)
  return value.map((entry, index) => toFieldModel(entry, `${where}[${index}]`))
}

function toKeyList(value: unknown, where: string): string[] {
  assert.ok(Array.isArray(value), `${where} 不是数组`)
  return value.map((entry, index) => {
    assert.equal(typeof entry, 'string', `${where}[${index}] 不是字符串`)
    return entry as string
  })
}

function toStringSet(value: unknown, where: string): Set<string> {
  return new Set(toKeyList(value, where))
}

/** `dashboardCodeToFields` 字面量（其中 paste/zero_defect 等派生项是未知表达式占位符）。 */
const literalDashboards = (() => {
  const value = parseAfter(
    portalSource,
    'const dashboardCodeToFields: Record<string, DashboardField[]> = ',
    '{',
    'Portal.vue',
  )
  assert.ok(value && typeof value === 'object' && !Array.isArray(value), 'dashboardCodeToFields 不是对象')
  return value as Record<string, unknown>
})()

const zeroDefectFamily = toFieldList(
  parseAfter(
    portalSource,
    'const ZERO_DEFECT_FAMILY_FILTER_FIELDS: DashboardField[] = ',
    '[',
    'Portal.vue',
  ),
  'ZERO_DEFECT_FAMILY_FILTER_FIELDS',
)

const pasteHeadFields = toFieldList(
  parseAfter(kbn10Source, 'export const PASTE_HEAD_PORTAL_FIELDS = ', '[', 'kbn10UsageMapping.ts'),
  'PASTE_HEAD_PORTAL_FIELDS',
)

const hmiHiddenKeys = toStringSet(
  parseAfter(portalSource, 'const HMI_LINE_HIDDEN_FIELD_KEYS = new Set(', '[', 'Portal.vue'),
  'HMI_LINE_HIDDEN_FIELD_KEYS',
)

const smtLineFilterDashboardCodes = toStringSet(
  parseAfter(
    filterPanelSource,
    'const SMT_LINE_FILTER_DASHBOARD_CODES = new Set(',
    '[',
    'FilterPanel.vue',
  ),
  'SMT_LINE_FILTER_DASHBOARD_CODES',
)

/** 复现派生入口：line_body / hmi_line_dashboard / line_body_wip / paste_head_* / zero_defect 族。 */
function buildDashboardFields(code: string): FieldModel[] {
  if (code === 'line_body' || code === 'hmi_line_dashboard') {
    const base = toFieldList(literalDashboards.smt_production_achievement, 'smt_production_achievement')
      .filter((field) => !hmiHiddenKeys.has(field.key))
      // 与 `Portal.buildHmiLineDashboardFields` 同源：HMI「机型」改为多选 + 可搜索
      //（用户 2026-11-03 要求多选与模糊查询）→ 空闲态多选 button、行内有键盘 icon，归 keyboard。
      .map((field) => (field.key === 'model'
        ? { ...field, fieldType: 'select', multiple: true, searchable: true }
        : field))
    return [...base, { key: 'repairStyle', fieldType: 'checkbox', multiple: false, searchable: false }]
  }
  if (code === 'line_body_wip') {
    return toFieldList(literalDashboards.smt_production_achievement, 'smt_production_achievement')
  }
  if (code === 'paste_head_usage' || code === 'smt_paste_head_usage') {
    return pasteHeadFields.map((field) => ({ ...field, fieldType: 'combobox' }))
  }
  if (code === 'zero_defect' || code === 'personnel_qualification') {
    return zeroDefectFamily.map((field) => ({ ...field }))
  }
  return toFieldList(literalDashboards[code], code)
}

/**
 * 复现模板分支顺序，算出字段最终控件形态。与 `FilterPanel.vue` 的
 * `rendersAsCombobox` + `usesNonTypableDisplay`（= 模板同源谓词 && 非输入态）+ `needsOnDemandKeyboard` 同源。
 *
 * 候选型字段在**空闲态一律走展示层**；是否 `keyboard` 只取决于 `needsOnDemandKeyboard`。
 * 只读字段虽然复用 Combobox 展示层，但它不需要打字，所以归 `display`（`needsOnDemandKeyboard` 对其恒为 false）。
 */
function classifyField(code: string, field: FieldModel): Kind {
  const rendersAsCombobox =
    field.fieldType === 'combobox'
    // 与 FilterPanel.rendersAsCombobox 同源：只读字段也复用 Combobox 展示层（无下拉候选）。
    || field.readonly === true
    || (field.fieldType === 'select' && field.multiple !== true && smtLineFilterDashboardCodes.has(code))
  const keyboard = needsOnDemandKeyboard(field)
  // 候选型（含只读展示层）空闲态一律展示层；需要打字的多一个键盘 icon，归 keyboard。
  if (usesNonTypableCandidateDisplay({ rendersAsCombobox })) return keyboard ? 'keyboard' : 'display'
  if (field.fieldType === 'checkbox') return 'native'
  if (field.fieldType === 'select' && field.multiple !== true) return 'native'
  // 多选：filterable 由 keyboard icon 开启，空闲态是 button 而非 input（不弹键盘）。
  // searchable 的多选才有 icon（keyboard）；否则保持 native。
  if (field.fieldType === 'select' && field.multiple === true) return keyboard ? 'keyboard' : 'native'
  // 只剩 number / date（text fallback 在基线里不存在；一旦出现说明空闲态会渲染 input，必须报红）。
  if (field.fieldType === 'number' || field.fieldType === 'date') return 'keyboard'
  throw new Error(
    `字段 ${field.key} 无法按 display/keyboard/native 归类（fieldType=${field.fieldType ?? 'undefined'}）`,
  )
}

/**
 * 全部 dashboardCode：`dashboardCodeToFields` 字面量的 key，**加上**字面量之后
 * 用 `dashboardCodeToFields.<code> = ...` 注入的入口
 *（如 `hmi_line_dashboard = buildHmiLineDashboardFields()` 只在字面量之后赋值，
 * 只取字面量 key 会漏掉它）。
 */
function allDashboardCodes(): string[] {
  const codes = new Set(Object.keys(literalDashboards))
  for (const match of portalSource.matchAll(/dashboardCodeToFields\.([A-Za-z0-9_]+)\s*=/g)) {
    codes.add(match[1] as string)
  }
  return [...codes]
}

function computedKinds(code: string): Record<string, Kind> {
  const out: Record<string, Kind> = {}
  for (const field of buildDashboardFields(code)) {
    out[field.key] = classifyField(code, field)
  }
  return out
}

// ────────────────────────────────────────────────────────────────────────────
// 断言 1：纯函数真值表
// ────────────────────────────────────────────────────────────────────────────

test('usesNonTypableCandidateDisplay：非 Combobox 一律不展示（防谓词与控件错位）', () => {
  assert.equal(usesNonTypableCandidateDisplay({ rendersAsCombobox: false }), false)
})

test('usesNonTypableCandidateDisplay：Combobox 一律展示层，searchable 不再影响结果', () => {
  assert.equal(usesNonTypableCandidateDisplay({ rendersAsCombobox: true }), true)
  // `searchable` 不参与判定：调用方即便多传一个 searchable，结果也不能被它左右。
  assert.equal(
    usesNonTypableCandidateDisplay({ rendersAsCombobox: true, searchable: false } as never),
    true,
  )
  assert.equal(
    usesNonTypableCandidateDisplay({ rendersAsCombobox: true, searchable: true } as never),
    true,
  )
})

test('needsOnDemandKeyboard：readonly → false', () => {
  assert.equal(needsOnDemandKeyboard({ readonly: true }), false)
  assert.equal(needsOnDemandKeyboard({ readonly: true, fieldType: 'number' }), false)
  assert.equal(needsOnDemandKeyboard({ readonly: true, searchable: true }), false)
})

test('needsOnDemandKeyboard：number / date / searchable → true', () => {
  assert.equal(needsOnDemandKeyboard({ fieldType: 'number' }), true)
  assert.equal(needsOnDemandKeyboard({ fieldType: 'date' }), true)
  assert.equal(needsOnDemandKeyboard({ searchable: true }), true)
  assert.equal(needsOnDemandKeyboard({ fieldType: 'combobox', searchable: true }), true)
})

test('needsOnDemandKeyboard：普通候选型字段 → false（不给键盘 icon）', () => {
  assert.equal(needsOnDemandKeyboard({ fieldType: 'combobox' }), false)
  assert.equal(needsOnDemandKeyboard({ fieldType: 'select', multiple: true }), false)
  assert.equal(needsOnDemandKeyboard({}), false)
})

// ────────────────────────────────────────────────────────────────────────────
// 断言 2：全量字段逐字段基线比对
// ────────────────────────────────────────────────────────────────────────────

test('基线覆盖 21 个看板、140 个字段（display 104 / keyboard 33 / native 3）', () => {
  const codes = Object.keys(baseline.dashboards)
  assert.equal(codes.length, 21, `基线看板数异常：${codes.join(',')}`)
  let total = 0
  const counts: Record<Kind, number> = { display: 0, keyboard: 0, native: 0 }
  for (const code of codes) {
    const fields = baseline.dashboards[code].fields
    for (const kind of Object.values(fields)) counts[kind]++
    total += Object.keys(fields).length
  }
  assert.equal(total, 140, `基线字段总数异常：${total}`)
  assert.deepEqual(
    counts,
    { display: 104, keyboard: 33, native: 3 },
    `基线形态分布异常：${JSON.stringify(counts)}`,
  )
})

test('21 个看板逐字段形态与基线完全一致（display/keyboard/native）', () => {
  const failures: string[] = []
  for (const code of Object.keys(baseline.dashboards)) {
    const expected = baseline.dashboards[code].fields
    const actual = computedKinds(code)
    const missing = Object.keys(expected).filter((key) => !(key in actual))
    const extra = Object.keys(actual).filter((key) => !(key in expected))
    const mismatched = Object.keys(expected)
      .filter((key) => key in actual && actual[key] !== expected[key])
      .map((key) => `${key}: 基线 ${expected[key]} ≠ 实测 ${actual[key]}`)
    if (missing.length || extra.length || mismatched.length) {
      failures.push(
        `${code}\n  缺字段: ${missing.join(', ') || '-'}\n  多字段: ${extra.join(', ') || '-'}\n  kind 不符: ${mismatched.join(' | ') || '-'}`,
      )
    }
  }
  // 反向覆盖：基线里漏掉的看板必须报出来，否则「基线少一个看板」会静默通过
  //（比对循环只遍历 baseline 的 key，发现不了）。
  const baselineCodes = Object.keys(baseline.dashboards).sort()
  const computedCodes = allDashboardCodes().sort()
  assert.deepEqual(
    computedCodes.filter((code) => !baselineCodes.includes(code)),
    [],
    `基线缺少这些看板的字段表：${computedCodes.filter((code) => !baselineCodes.includes(code)).join(', ')}`,
  )
  assert.deepEqual(
    baselineCodes.filter((code) => !computedCodes.includes(code)),
    [],
    `基线多出这些看板（源码已无）：${baselineCodes.filter((code) => !computedCodes.includes(code)).join(', ')}`,
  )
  assert.deepEqual(failures, [], `以下看板与基线不一致：\n${failures.join('\n')}`)
})

test('所有看板线体字段启用过滤入口', () => {
  for (const code of allDashboardCodes()) {
    for (const field of buildDashboardFields(code)) {
      if (field.key !== 'line' && field.key !== 'lineCode') continue
      assert.equal(field.searchable, true, `${code}.${field.key} 未启用关键字过滤`)
      assert.equal(classifyField(code, field), 'keyboard', `${code}.${field.key} 缺少输入过滤入口`)
    }
  }
})

test('派生入口复现正确：line_body/hmi 去掉隐藏字段后追加 repairStyle；paste_head 全 combobox', () => {
  assert.equal(
    portalSource.includes('const HMI_LINE_DASHBOARD_CODES = new Set(['),
    true,
    'Portal.vue 不再声明 HMI_LINE_DASHBOARD_CODES',
  )
  const lineBody = computedKinds('line_body')
  assert.equal(lineBody.repairStyle, 'native', 'line_body 应追加 repairStyle（checkbox → native）')
  assert.ok(!('date' in lineBody) && !('a6Variant' in lineBody), 'HMI 隐藏字段未从 line_body 过滤')
  const pasteHead = computedKinds('paste_head_usage')
  assert.deepEqual(
    Object.keys(pasteHead),
    ['base', 'department', 'workshop', 'dashboardType'],
    `paste_head 字段链异常：${Object.keys(pasteHead).join(',')}`,
  )
  assert.deepEqual(
    Object.values(pasteHead),
    ['display', 'display', 'display', 'display'],
    'paste_head 应在 map 里被改写成 combobox（→ display，无键盘 icon）',
  )
})

test('personnel_qualification 与 zero_defect 共用字段链且形态一致', () => {
  assert.deepEqual(
    computedKinds('personnel_qualification'),
    computedKinds('zero_defect'),
    '人员资质与零缺陷必须共用 ZERO_DEFECT_FAMILY_FILTER_FIELDS',
  )
})

// ────────────────────────────────────────────────────────────────────────────
// 断言 3：渲染层源码守卫
// ────────────────────────────────────────────────────────────────────────────

test('FilterPanel 源码不再残留硬编码白名单常量', () => {
  for (const token of [
    'shouldPreserveFullText',
    'CENTRAL_CONTROL_PRESERVE_FULL_TEXT_KEYS',
    'PASTE_HEAD_FILTER_DASHBOARD_CODES',
  ]) {
    assert.ok(
      !filterPanelSource.includes(token),
      `FilterPanel.vue 仍残留旧白名单常量：${token}`,
    )
  }
})

test('两处 Combobox 分支都把展示层判据接到 preserve/contain-full-text', () => {
  const preserve = filterPanelSource.match(/:preserve-full-text="usesNonTypableDisplay\(/g) ?? []
  const contain = filterPanelSource.match(/:contain-full-text="usesNonTypableDisplay\(/g) ?? []
  assert.ok(preserve.length >= 2, `:preserve-full-text 绑定不足：实测 ${preserve.length} 处`)
  assert.ok(contain.length >= 2, `:contain-full-text 绑定不足：实测 ${contain.length} 处`)
})

test('FilterPanel 用模板同源谓词渲染展示层（rendersAsCombobox + 非输入态）', () => {
  assert.match(filterPanelSource, /function rendersAsCombobox\(field: DashboardField\): boolean \{/)
  assert.match(filterPanelSource, /function usesNonTypableDisplay\(field: DashboardField\): boolean \{/)
  // 空闲态展示层 = 模板同源谓词（不含 searchable） && 当前字段不处于输入态。
  assert.match(
    filterPanelSource,
    /function usesNonTypableDisplay\(field: DashboardField\): boolean \{[\s\S]*?return usesNonTypableCandidateDisplay\(\{ rendersAsCombobox: rendersAsCombobox\(field\) \}\) && !isFieldTyping\(field\.key\)/,
  )
})

test('FilterPanel 的键盘 icon 只挂在 needsOnDemandKeyboard 字段上，并走 startFieldTyping', () => {
  assert.match(filterPanelSource, /class="scope-keyboard-trigger"/)
  assert.match(filterPanelSource, /v-if="needsOnDemandKeyboard\(field\)"/)
  assert.match(filterPanelSource, /:disabled="isFieldDisabled\(field\)"/)
  assert.match(
    filterPanelSource,
    /@click="startFieldTyping\(field\.key, field\.fieldType === 'date' \? 'picker' : 'focus'\)"/,
  )
  assert.match(filterPanelSource, /:aria-label="`唤起键盘输入\$\{field\.label\}`"/)
})

// ────────────────────────────────────────────────────────────────────────────

const failed = results.filter((result) => !result.ok)
for (const result of results) {
  console.log(
    `${result.ok ? 'ok  ' : 'FAIL'} - ${result.name}${result.message ? ` :: ${result.message}` : ''}`,
  )
}
console.log(`\n${results.length - failed.length}/${results.length} 通过`)
if (failed.length > 0) process.exit(1)
