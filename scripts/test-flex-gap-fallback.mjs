/**
 * flex `gap` 兜底插件的单元测试。
 *
 * 这个转换是**纯文本改写**：改错了不会报错，只会让现场大屏在旧内核上排版错位。
 * 所以把每条判据都钉成断言 —— 尤其是「哪些情况必须**不**生成」，
 * 因为生成错了最常见的形式就是「多出一条不该有的外边距」。
 *
 * 用法：`npm run test:flex-gap-fallback`
 */

import assert from 'node:assert/strict'
import postcss from 'postcss'
import { flexGapFallbackPlugin } from './vite-flex-gap-fallback.mjs'

const cases = []
function test(name, fn) {
  cases.push({ name, fn })
}

async function run(css) {
  const result = await postcss([flexGapFallbackPlugin()]).process(css, { from: undefined })
  return result.css
}

/** 规整空白与块尾分号 —— postcss 会保留源格式，直接比字符串太脆。 */
function normalize(text) {
  return text.replace(/;\s*\}/g, ' }').replace(/\s+/g, ' ')
}

/** 断言产物里存在某段文本。 */
function has(output, fragment) {
  assert.ok(
    normalize(output).includes(normalize(fragment)),
    `期望产物包含：\n  ${fragment}\n实际产物：\n${output}`,
  )
}

/** 断言产物里不存在某段文本。 */
function lacks(output, fragment) {
  assert.ok(
    !normalize(output).includes(normalize(fragment)),
    `期望产物**不**包含：\n  ${fragment}\n实际产物：\n${output}`,
  )
}

test('水平主轴：gap 单值 → 相邻兄弟 margin-left', async () => {
  const output = await run('.panel-footer { display: flex; gap: 10px; }')
  has(output, 'html.no-flex-gap .panel-footer > * + * { margin-left: 10px; }')
})

test('inline-flex 同样处理', async () => {
  const output = await run('.tag-row { display: inline-flex; gap: 6px; }')
  has(output, 'html.no-flex-gap .tag-row > * + * { margin-left: 6px; }')
})

test('垂直主轴（flex-direction: column）→ margin-top，且取 row-gap', async () => {
  const output = await run('.stack { display: flex; flex-direction: column; gap: 5px 9px; }')
  has(output, 'html.no-flex-gap .stack > * + * { margin-top: 5px; }')
  lacks(output, 'margin-left: 9px')
})

test('水平主轴：gap 两值写法取第二个（column-gap）', async () => {
  const output = await run('.row { display: flex; gap: 5px 9px; }')
  has(output, 'html.no-flex-gap .row > * + * { margin-left: 9px; }')
})

test('显式 column-gap / row-gap 优先于 gap 简写', async () => {
  const output = await run('.a { display: flex; gap: 4px; column-gap: 12px; }')
  has(output, 'html.no-flex-gap .a > * + * { margin-left: 12px; }')
  const column = await run('.b { display: flex; flex-direction: column; gap: 4px; row-gap: 14px; }')
  has(column, 'html.no-flex-gap .b > * + * { margin-top: 14px; }')
})

test('gap: 0 / normal 不生成（本来就没有间距）', async () => {
  lacks(await run('.z { display: flex; gap: 0; }'), 'no-flex-gap')
  lacks(await run('.z { display: flex; gap: normal; }'), 'no-flex-gap')
  const zero = await run('.z { display: flex; gap: 0px; }')
  lacks(zero, 'margin-left')
})

test('grid 的 gap 不处理（Chrome 57 就支持，不需要兜底）', async () => {
  lacks(await run('.g { display: grid; gap: 16px; }'), 'no-flex-gap')
})

test('flex-wrap: wrap 跳过（换行后行首也会被 `+ *` 命中，生成出来是错的）', async () => {
  const output = await run('.w { display: flex; flex-wrap: wrap; gap: 6px; }')
  lacks(output, 'no-flex-gap')
})

test('@media 内的规则：兜底留在同一个 @media 里', async () => {
  const output = normalize(await run('@media (max-width: 768px) { .m { display: flex; gap: 7px } }'))
  assert.equal(
    output,
    '@media (max-width: 768px) { .m { display: flex; gap: 7px } html.no-flex-gap .m > * + * { margin-left: 7px } }',
    `兜底规则的结构与预期不符：\n${output}`,
  )
})

test('clamp() 折叠成中间值（旧内核不认识 clamp，原样写等于没写）', async () => {
  const output = await run('.c { display: flex; gap: clamp(4px, 0.8vw, 8px); }')
  has(output, 'html.no-flex-gap .c > * + * { margin-left: 0.8vw; }')
  lacks(output, '> * + * { margin-left: clamp(')
})

test('var() 原样带过去（跟随主题）', async () => {
  const output = await run(':root { --space-md: 12px } .v { display: flex; gap: var(--space-md); }')
  has(output, 'html.no-flex-gap .v > * + * { margin-left: var(--space-md); }')
})

test('逗号选择器逐个加前缀', async () => {
  const output = await run('.a, .b { display: flex; gap: 3px; }')
  has(output, 'html.no-flex-gap .a > * + *, html.no-flex-gap .b > * + * { margin-left: 3px; }')
})

test('伪元素 / @keyframes 跳过', async () => {
  lacks(await run('.p::before { display: flex; gap: 3px; }'), 'no-flex-gap')
  lacks(await run('@keyframes k { from { display: flex; gap: 3px } }'), 'no-flex-gap')
})

test('作者显式写的 auto 边距被保护，不会被兜底外边距顶掉', async () => {
  const output = await run('.head { display: flex; gap: 10px } .count { margin-left: auto }')
  has(output, 'html.no-flex-gap .head > * + * { margin-left: 10px; }')
  has(output, 'html.no-flex-gap .count:not(#rs-flex-gap-protect) { margin-left: auto; }')
})

test('幂等：已带兜底 / 已带前缀的规则不再处理', async () => {
  const once = await run('.x { display: flex; gap: 8px }')
  const twice = await run(once)
  assert.equal(
    (twice.match(/html\.no-flex-gap/g) ?? []).length,
    (once.match(/html\.no-flex-gap/g) ?? []).length,
    `二次处理产生了重复规则：\n${twice}`,
  )
})

test('同一选择器出现多次且 gap 不同：两条兜底都要生成（后一条胜）', async () => {
  const output = await run('.x { display: flex; gap: 8px }\n.x { display: flex; gap: 10px }')
  has(output, 'html.no-flex-gap .x > * + * { margin-left: 8px; }')
  has(output, 'html.no-flex-gap .x > * + * { margin-left: 10px; }')
  assert.ok(
    output.indexOf('margin-left: 8px') < output.lastIndexOf('margin-left: 10px'),
    '后一条（10px）必须在后，否则层叠结果反了',
  )
})

test('前一条同名前缀规则不会被二次加工', async () => {
  const output = await run(
    '.x { display: flex; gap: 8px }\n.x > * + * { margin-left: 0 }\n',
  )
  assert.equal((output.match(/no-flex-gap/g) ?? []).length, 1, output)
})

test('gap 与 display:flex 分写在两条规则里：也要生成', async () => {
  const output = await run('.header-context, .title-lockup { display: flex }\n.header-context { gap: 8px }')
  has(output, 'html.no-flex-gap .header-context > * + * { margin-left: 8px; }')
  lacks(output, 'html.no-flex-gap .title-lockup > * + *')
})

test('更具体的 gap 覆盖规则（规则本身不写 display）也要生成', async () => {
  const output = await run(
    '.caption { display: flex; gap: var(--space-lg) }\n.outer .caption { gap: 6px }',
  )
  has(output, 'html.no-flex-gap .outer .caption > * + * { margin-left: 6px; }')
})

test('跨规则解析也会沿用别处声明的 flex-direction / flex-wrap', async () => {
  const column = await run('.stack { display: flex; flex-direction: column }\n.stack { gap: 5px }')
  has(column, 'html.no-flex-gap .stack > * + * { margin-top: 5px; }')
  const wrapped = await run('.tags { display: flex; flex-wrap: wrap }\n.tags { gap: 6px }')
  lacks(wrapped, 'no-flex-gap')
})

test('grid 容器不会被后缀匹配误判成 flex', async () => {
  const output = await run('.grid { display: grid; gap: 12px }\n.wrap .grid { gap: 6px }')
  lacks(output, 'no-flex-gap')
})

test(':deep() 覆盖规则（内层不带 scope 属性）也能对上', async () => {
  const output = await run(
    '.caption[data-v-aaaa1111] { display: flex; gap: var(--space-lg) }\n' +
      '.outer[data-v-bbbb2222] .caption { gap: 6px }',
  )
  has(output, 'html.no-flex-gap .outer[data-v-bbbb2222] .caption > * + * { margin-left: 6px; }')
})

test('显式声明了非 flex 的 display 时不生成', async () => {
  const output = await run('.b { display: flex }\n.b { display: block; gap: 6px }')
  lacks(output, 'no-flex-gap')
})

test('源码选择器本身以 `html ` 开头：替换而不是前置（否则 `html` ↔ `html` 永远匹配不到）', async () => {
  const output = await run(
    "html [data-ui-version='industrial-v2'] .section-title { display: flex; gap: 8px }",
  )
  has(output, "html.no-flex-gap [data-ui-version='industrial-v2'] .section-title > * + * { margin-left: 8px; }")
  lacks(output, 'html.no-flex-gap html')
})

test('`html.x` / `html[x]` 形态也是合入同一个复合选择器', async () => {
  const cls = await run('html.theme-a { display: flex; gap: 4px }')
  has(cls, 'html.no-flex-gap.theme-a > * + * { margin-left: 4px; }')
  lacks(cls, 'html.no-flex-gap html')

  const attr = await run('html[data-dir=rtl] { display: flex; gap: 4px }')
  has(attr, 'html.no-flex-gap[data-dir=rtl] > * + * { margin-left: 4px; }')
  lacks(attr, 'html.no-flex-gap html')
})

test('以 html 开头的规则：auto 边距保护规则也不能拼出双 html', async () => {
  const output = await run(
    "html [data-ui-version='industrial-v2'] .section-title { display: flex; gap: 8px }\n" +
      "html [data-ui-version='industrial-v2'] .section-note { margin-left: auto }",
  )
  has(
    output,
    "html.no-flex-gap [data-ui-version='industrial-v2'] .section-note:not(#rs-flex-gap-protect) { margin-left: auto; }",
  )
  lacks(output, 'html.no-flex-gap html')
})

test('选择器列表必须按**顶层**逗号切分：`:is(a, b)` 里的逗号不能被切开', async () => {
  const output = await run(
    "html [data-ui-version='industrial-v2'] :is(.section-title, .panel-title) { display: flex; gap: 8px }",
  )
  // 展开后应是一条**双选择器**规则（两者共用同一声明体）。
  has(
    output,
    "html.no-flex-gap [data-ui-version='industrial-v2'] .section-title > * + *, " +
      "html.no-flex-gap [data-ui-version='industrial-v2'] .panel-title > * + * { margin-left: 8px; }",
  )
  // 展开后不得再留 `:is()`（Chrome 70/73 不认），也不得拼出双 html。
  // 注意：源码原规则本身带 `:is()`，所以只查**生成出来的那条**。
  const generated = output.split('\n').filter((line) => line.includes('no-flex-gap'))
  assert.equal(generated.length, 1, `只应生成一条兜底规则：\n${output}`)
  assert.ok(!generated[0].includes(':is('), `兜底规则里不应再出现 :is(：\n${generated[0]}`)
  assert.ok(
    !/html\.no-flex-gap\s+html(?![a-z0-9_-])/i.test(generated[0]),
    `不得拼出双 html：\n${generated[0]}`,
  )
})

let failed = 0
for (const { name, fn } of cases) {
  try {
    await fn()
    console.log(`  ok  ${name}`)
  } catch (error) {
    failed += 1
    console.error(`  FAIL ${name}\n${error instanceof Error ? error.message : String(error)}\n`)
  }
}

if (failed > 0) {
  console.error(`flex-gap-fallback: ${failed}/${cases.length} 条失败`)
  process.exit(1)
}
console.log(`flex-gap-fallback: ${cases.length}/${cases.length} 条通过`)
