import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import ts from 'typescript'
import { parse } from '@vue/compiler-sfc'
import { computed, reactive, ref } from 'vue'

const component = readFileSync(new URL('../src/components/common/MultiCombobox.vue', import.meta.url), 'utf8')
const code = parse(component).descriptor.scriptSetup!.content
const names = ['isOpen', 'filterText', 'selectedValues', 'visibleOptions', 'isAllSelected',
  'updateSelection', 'selectAllOrToggle', 'clearSelection', 'handleFilterInput']

function control(source = code, filterable = true) {
  const ast = ts.createSourceFile('control.ts', source, ts.ScriptTarget.Latest, true)
  const declarations = names.map((name) => {
    for (const statement of ast.statements) {
      if (ts.isFunctionDeclaration(statement) && statement.name?.text === name) return statement.getText(ast)
      if (ts.isVariableStatement(statement)) {
        const declaration = statement.declarationList.declarations.find(item => item.name.getText(ast) === name)
        if (declaration) return `const ${declaration.getText(ast)};`
      }
    }
    throw new Error(`Missing declaration: ${name}`)
  }).join('\n')
  const props = reactive({ modelValue: '', options: ['34S01', '34S02', '24S01'], filterable })
  const events: Array<[string, string]> = []
  const js = ts.transpileModule(`${declarations}\n({${names.join(',')}})`, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  }).outputText
  const instance = vm.runInNewContext(js, { computed, ref, props, emit: (event: string, value: string) => {
    events.push([event, value])
    if (event === 'update:modelValue') props.modelValue = value
  } })
  return { ...instance, props, events }
}

function check(source = code) {
  const c = control(source)
  const search = (text: string) => c.handleFilterInput({ target: { value: text } })
  const selected = () => c.props.modelValue.split(',').filter(Boolean).sort()
  search(' 34s ')
  c.selectAllOrToggle()
  assert.deepEqual(selected(), ['34S01', '34S02'], '全选仅包含大小写无关的搜索结果')
  assert.equal(c.filterText.value, ' 34s ', '全选不清除搜索词')
  assert.equal(c.isAllSelected.value, true, '搜索范围内选全即可判定全选')
  search('24')
  c.selectAllOrToggle()
  assert.deepEqual(selected(), ['24S01', '34S01', '34S02'], '跨搜索全选保留先前已选项')
  search('34')
  c.selectAllOrToggle()
  assert.deepEqual(selected(), ['24S01'], '再次全选只取消当前搜索范围')
  c.props.modelValue = '24S01,34S02'
  c.selectAllOrToggle()
  assert.deepEqual(selected(), ['24S01', '34S01', '34S02'], '部分选中时补齐搜索结果且去重')
  search('missing')
  const previousEvents = c.events.length
  c.selectAllOrToggle()
  assert.deepEqual(selected(), ['24S01', '34S01', '34S02'], '无匹配不得修改选择')
  assert.equal(c.events.length, previousEvents, '无匹配不得触发级联查询')
  search('  ')
  c.selectAllOrToggle()
  assert.equal(c.props.modelValue, '', '空搜索沿用全部范围的取消逻辑')
  c.selectAllOrToggle()
  assert.deepEqual(selected(), ['24S01', '34S01', '34S02'], '空搜索全选所有候选')
  search('34')
  c.clearSelection()
  assert.equal(c.props.modelValue, '', '清空按钮仍清空全部选择')
  c.props.options = []
  c.selectAllOrToggle()
  assert.equal(c.props.modelValue, '', '空候选保持空选择')
  assert.equal(c.isAllSelected.value, false)
  assert.equal(c.isOpen.value, true, '选择后保留下拉状态')
}

check()
const plain = control(code, false)
plain.filterText.value = '34'
plain.selectAllOrToggle()
assert.equal(plain.props.modelValue, '34S01,34S02,24S01', '非搜索控件保持原全选范围')
for (const [before, after] of [
  ['...visibleOptions.value', '...props.options'],
  ['visibleOptions.value.every', 'props.options.every'],
  ['selectedValues.value.filter((value) => !visibleOptions.value.includes(value))', '[]'],
  ['if (visibleOptions.value.length === 0) return', ''],
]) {
  assert.ok(code.includes(before), `Missing mutation target: ${before}`)
  assert.throws(() => check(code.replace(before, after)), { name: 'AssertionError' })
}
process.stdout.write('PASS 搜索范围全选、跨搜索保留、范围取消、去重、空结果、清空、非搜索兼容及4项变异\n')
