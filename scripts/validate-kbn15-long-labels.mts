/** 板测长岗位资源/工序：边界、真实模板绑定、局部字号及变异回归。 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import ts from 'typescript'

const source = readFileSync(new URL('../src/views/dashboard/BoardTestStatusDashboard.vue', import.meta.url), 'utf8')

function check(candidate: string): void {
  const start = candidate.indexOf('const visibleCharacterCount =')
  const end = candidate.indexOf('interface HistoryTooltipState', start)
  assert.ok(start >= 0 && end > start, '缺少长文本字号规则')
  const script = ts.transpileModule(candidate.slice(start, end), {
    compilerOptions: { target: ts.ScriptTarget.ES2019 },
  }).outputText
  const context = vm.createContext({})
  vm.runInContext(`${script}\nglobalThis.rules = { boardTestModelFontClass, boardTestProcessFontClass }`, context)
  const { boardTestModelFontClass: model, boardTestProcessFontClass: process } = context.rules
  for (const [length, expected] of [[0, ''], [18, ''], [19, 'is-long'], [24, 'is-long'], [25, 'is-extra-long']] as const) {
    assert.equal(model('A'.repeat(length)), expected, `岗位资源 ${length} 字符边界`)
  }
  for (const [length, expected] of [[0, ''], [7, ''], [8, 'is-long'], [9, 'is-long'], [10, 'is-extra-long']] as const) {
    assert.equal(process('A'.repeat(length)), expected, `工序 ${length} 字符边界`)
  }
  assert.equal(model('34T07U3_PCBA_CURRENT1'), 'is-long', '截图中的岗位资源需要缩小')
  assert.equal(process('PCBA_CURRENT'), 'is-extra-long', '截图中的工序需要缩小')
  assert.equal(model('  34T07U3_PCBA_CURRENT1  '), 'is-long', '忽略首尾空白')
  assert.equal(model('岗位'.repeat(9)), '', '中文字符与字母同样计数')
  assert.equal(process('🛠'.repeat(7)), '', '补充平面字符不能按两个 UTF-16 单元计数')
  for (const short of ['CAL', 'FT', 'FLCHECK', 'KB_ATA']) assert.equal(process(short), '')

  assert.match(candidate, /<td\s+class="model-name"\s+:class="boardTestModelFontClass\(item\.model\)"\s+@mouseenter="showModelTooltip\(\$event, item\)"\s+@mouseleave="hideHistoryTooltip"/)
  assert.match(candidate, /\['rft-tag', processTagClass\(item\.rft\), boardTestProcessFontClass\(item\.rft\)\]/)
  const selector = ".tech-dashboard[data-dashboard='board-test-status'] .board-test-status-table "
  for (const [suffix, size] of [
    ['td', 26], ['.rft-tag', 20], ['td.model-name.is-long', 22],
    ['td.model-name.is-extra-long', 19], ['.rft-tag.is-long', 16], ['.rft-tag.is-extra-long', 12],
  ] as const) {
    const rule = candidate.slice(candidate.indexOf(`${selector}${suffix} {`)).split('}')[0]
    assert.match(rule, new RegExp(`font-size:\\s*${size}px;`), suffix)
  }
  assert.match(candidate, /td\.model-name\s*\{[^}]*overflow:\s*hidden;[^}]*text-overflow:\s*ellipsis;/)
  assert.match(candidate, /placeDashboardTooltip\(target, \[\{ label: '岗位资源', value: item\.model \}\], 'wide'\)/)
}

check(source)
const mutations = [
  source.replace('length > 18', 'length > 20'),
  source.replace('length > 9', 'length > 12'),
  source.replace(':class="boardTestModelFontClass(item.model)"', ''),
  source.replace(', boardTestProcessFontClass(item.rft)', ''),
  source.replace('.rft-tag.is-extra-long {\n  font-size: 12px;', '.rft-tag.is-extra-long {\n  font-size: 20px;'),
]
for (const mutation of mutations) {
  assert.notEqual(mutation, source, '变异必须修改真实源码')
  assert.throws(() => check(mutation), '必须拒绝错误边界、缺少绑定或恢复旧字号')
}
// eslint-disable-next-line no-console -- 回归结果
console.log('ok - KBN15 长文本边界/截图名称/Unicode/模板绑定/字号/省略与浮层，5 项变异全部被拒绝')
