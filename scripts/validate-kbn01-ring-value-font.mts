/**
 * 契约测试：线体看板-通用 A9「一次良率 / 最终良率」圆环**中间数值**字号等比适配。
 *
 * 用户口径（2026-10-23，原话）：「一次良率与最终良率环形图中间字体太大，需要与环形图适配，
 * 数值字体左右不要贴着内环，需要等比放大缩小适配（注：之前显示隐藏功能会放大该区域环形图）」。
 *
 * 改前实测（2K 画布 + mock，`artifacts/ring-fit-20261023/`）：
 *   · 默认（TOP3 + ESD + 温湿度全开）：画布 220×178 → 内径 117.5px，`98.50%` 在写死的 36px 下宽
 *     132.2px = **内径的 113%**，左右各溢出 7px —— 就是用户截图里贴着/压着内环的样子；
 *   · 关掉 TOP3 / ESD / 温湿度（显示隐藏放大圆环区）：画布 388×436 → 内径 256.1px，
 *     同样 36px 的文字只剩 **52%** —— 环放大了字不跟着放大，比例完全不对。
 *
 * 改后：字号 = 内圈直径的函数（`resolveRingValueFontSize()`），宽度上限取内径的 80%
 * （左右各留出 ≈10% 的间距），高度上限取内径的 30%（避免「—」这类单字被拉到离谱）：
 *   · 220×178 → 26px（字宽 / 内径 = 0.81）
 *   · 388×436 → 56px（字宽 / 内径 = 0.80）
 * 四档分辨率（2K / FHD / WXGA / HD）实测同一组结果 —— 脚本量的是**布局像素**，与画布
 * `transform: scale()` 无关。
 *
 * 钉住：
 *   A. 纯函数 `resolveRingValueFontSize()`：等比（环×2 → 字×2）、不贴内环、上下限、非法输入；
 *   B. 环半径与字号**同源**：`ringOption()` 的 `radius` 由本文件常量拼出，改环宽字号自动跟；
 *   C. 两种布局（split 双圆环 / 合并面板）的 `quality-panel` 都挂了量测宿主 ref 与观察器；
 *   D. CSS 的 `font-size` 读变量、兜底 36px（改前的现场值，避免首帧跳字）。
 *
 * 运行：`npm run test:kbn01-ring-font`
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import postcss from 'postcss'
import { parse as parseSfc } from '@vue/compiler-sfc'
import { baseParse } from '@vue/compiler-dom'
import {
  RING_INNER_RADIUS_PERCENT,
  RING_INNER_RADIUS_RATIO,
  RING_OUTER_RADIUS_PERCENT,
  RING_VALUE_FILL_RATIO,
  RING_VALUE_FONT_SIZE_PROPERTY,
  RING_VALUE_MAX_FONT_SIZE_PX,
  RING_VALUE_MAX_HEIGHT_RATIO,
  RING_VALUE_MIN_FONT_SIZE_PX,
  resolveRingValueFontSize,
} from '../src/features/smt-production/ringValueFontFit.ts'

const results: Array<{ name: string; ok: boolean; message?: string }> = []

function test(name: string, fn: () => void): void {
  try {
    fn()
    results.push({ name, ok: true })
  } catch (error) {
    results.push({ name, ok: false, message: error instanceof Error ? error.message : String(error) })
  }
}

const rendererSource = readFileSync(
  fileURLToPath(new URL('../src/features/smt-production/ProductionDashboardRenderer.vue', import.meta.url)),
  'utf8',
)
const fitSource = readFileSync(
  fileURLToPath(new URL('../src/features/smt-production/ringValueFontFit.ts', import.meta.url)),
  'utf8',
)

/** 现场实测：`98.50%` 在 36px 下宽 132.2px（同一套字体，`tabular-nums`）。 */
const TEXT_PX_PER_FONT_PX = 132.2 / 36
/** 量测基准字号（`fitRingValueFonts()` 内部量宽时临时用的 100px）。 */
const MEASURE_PX = 100
const wrapAt100 = (ratioPerFontPx: number) => ratioPerFontPx * MEASURE_PX

/** 默认工况：TOP3 + ESD + 温湿度全开，圆环画布 220×178（ECharts 内圈 66%）。 */
const DEFAULT_CHART = { chartWidth: 220, chartHeight: 178 }
/** 放大工况：关掉 TOP3 / ESD / 温湿度，圆环画布 388×436。 */
const ENLARGED_CHART = { chartWidth: 388, chartHeight: 436 }

const fit = (chart: { chartWidth: number; chartHeight: number }, textPxPerFontPx = TEXT_PX_PER_FONT_PX) =>
  resolveRingValueFontSize({
    ...chart,
    textWidth: wrapAt100(textPxPerFontPx),
    currentFontSize: MEASURE_PX,
  })

/** 落字号后「字宽 / 内圈直径」的真实比值（整数取整会向上最多 0.5px）。 */
const ratioOf = (fontSize: number, chart: { chartWidth: number; chartHeight: number }, textPxPerFontPx = TEXT_PX_PER_FONT_PX) =>
  (fontSize * textPxPerFontPx) / (RING_INNER_RADIUS_RATIO * Math.min(chart.chartWidth, chart.chartHeight))

/* ───────────────── A. 纯函数：等比、不贴内环、上下限 ───────────────── */

test('A1 档位常量：内圈 66% / 字宽上限 80% 内径 / 字高上限 30% 内径', () => {
  assert.equal(RING_INNER_RADIUS_PERCENT, 66, '内圈半径占比必须与 ringOption 的 radius[0] 一致')
  assert.equal(RING_OUTER_RADIUS_PERCENT, 82, '外圈半径占比必须与 ringOption 的 radius[1] 一致')
  assert.equal(RING_INNER_RADIUS_RATIO, RING_INNER_RADIUS_PERCENT / 100, '比例与百分数必须同源')
  assert.ok(
    RING_VALUE_FILL_RATIO >= 0.7 && RING_VALUE_FILL_RATIO <= 0.85,
    `字宽上限必须留出「不贴内环」的间距（当前 ${RING_VALUE_FILL_RATIO}，允许 0.7~0.85）`,
  )
  assert.ok(
    RING_VALUE_MAX_HEIGHT_RATIO > 0 && RING_VALUE_MAX_HEIGHT_RATIO <= 0.35,
    `字高上限必须明显小于内径（当前 ${RING_VALUE_MAX_HEIGHT_RATIO}，允许 ≤0.35）`,
  )
})

test('A2 默认工况：36px 溢出内环 → 收敛到 26px（字宽 / 内径 0.81）', () => {
  const fontSize = fit(DEFAULT_CHART)
  assert.equal(fontSize, 26)
  // 改前 36px 时字宽 132.2px / 内径 117.5px = 1.13（溢出）；改后必须 < 0.85
  const ratio = ratioOf(26, DEFAULT_CHART)
  assert.ok(ratio > 0.75 && ratio < 0.85, `字宽 / 内径 必须落在 (0.75, 0.85)，实际 ${ratio.toFixed(3)}`)
  assert.ok(ratioOf(36, DEFAULT_CHART) > 1, '对照：改前的 36px 确实溢出内环（否则本用例失去意义）')
})

test('A3 放大工况：环放大 2.4 倍，字号等比跟到 56px（而不是停在 36px）', () => {
  const fontSize = fit(ENLARGED_CHART)
  assert.equal(fontSize, 56)
  assert.ok(fontSize! > 36, '环变大字号必须变大（改前的 36px 只有内径的 52%）')
  const ratio = ratioOf(fontSize!, ENLARGED_CHART)
  assert.ok(ratio > 0.75 && ratio < 0.85, `字宽 / 内径 必须落在 (0.75, 0.85)，实际 ${ratio.toFixed(3)}`)
})

test('A4 等比：内圈直径 ×1.25 → 字号 ×1.25（±1px，仅整数取整误差）', () => {
  const base = fit(DEFAULT_CHART)!
  const scaled = fit({ chartWidth: 275, chartHeight: 222.5 })!
  assert.ok(Math.abs(scaled - base * 1.25) <= 1, `期望 ≈${(base * 1.25).toFixed(1)}，实际 ${scaled}`)
})

test('A5 不贴内环：各档尺寸下字宽都不超过内径的 85%', () => {
  // 从「极小卡片」到「4K 级卡片」扫一遍，确认没有哪一档会因为取整越界。
  for (const height of [120, 140, 178, 220, 300, 436, 540, 800]) {
    const chart = { chartWidth: height * 1.24, chartHeight: height }
    const fontSize = fit(chart)
    assert.ok(fontSize !== null, `${chart.chartWidth}×${height} 必须有字号`)
    const ratio = ratioOf(fontSize!, chart)
    assert.ok(ratio <= 0.85, `${chart.chartWidth}×${height} 字号 ${fontSize}px 的字宽 / 内径 = ${ratio.toFixed(3)} 超过 0.85`)
  }
})

test('A6 短文本被高度上限压住，不会被「填满内圈」拉到 72px', () => {
  // 无数据时的「—」≈ 1em 宽（Range 实测约 1.0 倍字号）：按宽度算能撑到 94px，必须被高度上限拦住。
  const dashFontSize = fit(DEFAULT_CHART, 1)!
  assert.equal(dashFontSize, Math.round(RING_INNER_RADIUS_RATIO * 178 * RING_VALUE_MAX_HEIGHT_RATIO))
  const widthOnlySize = RING_INNER_RADIUS_RATIO * 178 * RING_VALUE_FILL_RATIO
  assert.ok(widthOnlySize > RING_VALUE_MAX_FONT_SIZE_PX, `对照：只按宽度算「—」会是 ${widthOnlySize.toFixed(1)}px，顶到 72px 上限`)
  assert.ok(dashFontSize < widthOnlySize, '短文本字号必须被高度上限压下来')
})

test('A7 上下限生效：极小画布不小于 10px，极大画布不超过 72px', () => {
  assert.equal(fit({ chartWidth: 60, chartHeight: 40 }), RING_VALUE_MIN_FONT_SIZE_PX)
  assert.equal(fit({ chartWidth: 4000, chartHeight: 4000 }), RING_VALUE_MAX_FONT_SIZE_PX)
})

test('A8 量不到有效值 → null（调用方回退 CSS 兜底字号，不写坏样式）', () => {
  const valid = { chartWidth: 220, chartHeight: 178, textWidth: 367, currentFontSize: 100 }
  assert.equal(resolveRingValueFontSize(valid), 26)
  for (const broken of [
    { ...valid, chartWidth: 0 },
    { ...valid, chartHeight: 0 },
    { ...valid, chartWidth: Number.NaN },
    { ...valid, textWidth: 0 },
    { ...valid, textWidth: Number.NaN },
    { ...valid, currentFontSize: 0 },
  ]) {
    assert.equal(resolveRingValueFontSize(broken), null, `${JSON.stringify(broken)} 必须返回 null`)
  }
})

/* ───────────────── B. 环半径与字号同源 ───────────────── */

test('B1 ringOption 的 radius 由 RING_*_RADIUS_PERCENT 拼出（改环宽字号自动跟）', () => {
  const optionBody = rendererSource.match(/function ringOption\(value: unknown[^]*?\n\}/)
  assert.ok(optionBody, '找不到 ringOption() 定义')
  assert.match(
    optionBody![0],
    /radius: \[`\$\{RING_INNER_RADIUS_PERCENT\}%`, `\$\{RING_OUTER_RADIUS_PERCENT\}%`\]/,
    'ringOption 的 radius 必须引用 RING_*_RADIUS_PERCENT，否则字号公式与环宽会各写一份',
  )
  assert.doesNotMatch(optionBody![0], /radius: \['66%', '82%'\]/, 'radius 不得回退到写死的百分数')
})

/* ───────────────── C. 挂载点：两种布局都量 ───────────────── */

type TemplateNode = { type: number; tag?: string; props?: any[]; children?: TemplateNode[] }

const sanitizeVoidTags = (content: string) =>
  content.replace(/<(col|br|hr)\b([^>]*)>/g, (_match, tag: string, attrs: string) => `<${tag}${attrs.replace(/\s*\/\s*$/, '')} />`)

const rendererTemplate = (() => {
  const { descriptor, errors } = parseSfc(rendererSource)
  assert.equal(errors.length, 0, `ProductionDashboardRenderer.vue 解析报错：${JSON.stringify(errors)}`)
  assert.ok(descriptor.template, '缺少 <template>')
  const parseErrors: Array<{ message: string }> = []
  const ast = baseParse(sanitizeVoidTags(descriptor.template!.content), {
    onError: (error) => parseErrors.push(error as { message: string }),
  })
  assert.deepEqual(parseErrors.map((error) => error.message), [], '模板 AST 解析报错')
  return ast as unknown as TemplateNode
})()

const elementChildren = (node: TemplateNode) => (node.children ?? []).filter((child) => child.type === 1)
const walkTemplate = (node: TemplateNode, visit: (item: TemplateNode) => void): void => {
  visit(node)
  for (const child of elementChildren(node)) walkTemplate(child, visit)
}
const staticClassOf = (node: TemplateNode): string => {
  const prop = (node.props ?? []).find((item) => item.name === 'class')
  return typeof prop?.value?.content === 'string' ? prop.value.content : ''
}
const directiveOf = (node: TemplateNode, name: string, argument?: string) =>
  (node.props ?? []).find((prop: any) => {
    if (prop.type !== 7 || prop.name !== name) return false
    return argument === undefined ? true : prop.arg?.content === argument
  })
const expressionOf = (node: TemplateNode, name: string, argument?: string): string => {
  const directive = directiveOf(node, name, argument)
  return typeof directive?.exp?.content === 'string' ? directive.exp.content : ''
}
const refOf = (node: TemplateNode): string => {
  const prop = (node.props ?? []).find((item) => item.name === 'ref')
  return typeof prop?.value?.content === 'string' ? prop.value.content : ''
}

const generalBranch = (() => {
  let general: TemplateNode | null = null
  walkTemplate(rendererTemplate, (node) => {
    if (node.type !== 1 || node.tag !== 'template') return
    if (directiveOf(node, 'else')) general = node
  })
  assert.ok(general, '缺少通用分支模板（v-else）')
  return general as TemplateNode
})()

test('C1 通用分支的两块 quality-panel 都挂了量测宿主 ref（split / 合并两种布局）', () => {
  const panels: TemplateNode[] = []
  walkTemplate(generalBranch, (node) => {
    if (node.type === 1 && node.tag === 'section' && staticClassOf(node).includes('quality-panel')) panels.push(node)
  })
  assert.equal(panels.length, 2, `通用分支应有 2 块 quality-panel（split / 合并），实际 ${panels.length}`)
  for (const panel of panels) {
    assert.equal(refOf(panel), 'ringValueFitHost', `${staticClassOf(panel)} 面板缺少 ref="ringValueFitHost"`)
  }
  // split 那块由 `splitQualityPanels && dualYieldData` 控制，合并那块是 `v-else` —— 两种布局都要覆盖。
  assert.equal(expressionOf(panels[0], 'if').replace(/\s+/g, ''), 'splitQualityPanels&&dualYieldData')
  assert.ok(directiveOf(panels[1], 'else'), '第二块 quality-panel 必须是 v-else 分支')
})

test('C2 圆环卡片与数值 <strong> 的结构没被改动（字号挂在 .ring-chart-wrap 上）', () => {
  const wraps: TemplateNode[] = []
  walkTemplate(generalBranch, (node) => {
    if (node.type === 1 && staticClassOf(node).includes('ring-chart-wrap')) wraps.push(node)
  })
  // split 布局是两块写死的圆环卡（一次 / 最终）+ 合并面板里 `v-for` 的那一个模板节点 = 3。
  assert.equal(wraps.length, 3, `通用分支应有 3 个 .ring-chart-wrap 模板节点，实际 ${wraps.length}`)
  for (const wrap of wraps) {
    const strong = elementChildren(wrap).find((child) => child.tag === 'strong')
    assert.ok(strong, '.ring-chart-wrap 里缺少数值 <strong>')
    assert.match(
      expressionOf(strong!, 'bind', 'class'),
      /^resolveYieldCellTone\(/,
      '数值判色绑定不得被改动（低于目标变红）',
    )
  }
})

test('C3 组件在 setup 里调用 useRingValueFontFit，并订阅同一宿主 ref', () => {
  assert.match(
    rendererSource,
    /import \{[^}]*useRingValueFontFit[^}]*\} from '@\/features\/smt-production\/ringValueFontFit'/,
    '必须从 ringValueFontFit 导入 useRingValueFontFit',
  )
  assert.match(rendererSource, /const ringValueFitHost = ref<HTMLElement \| null>\(null\)/)
  assert.match(rendererSource, /useRingValueFontFit\(ringValueFitHost\)/)
})

test('C4 观察器口径：尺寸变化 / 节点重建 / 文本变化都会重新量，且不会自激', () => {
  assert.match(fitSource, /new ResizeObserver\(\(\) => refit\(\)\)/, '必须订阅 ResizeObserver')
  assert.match(
    fitSource,
    /new MutationObserver\(\(\) => connect\(root\)\)/,
    '圆环节点重建（v-if 换分支 / 图表重挂）与数值刷新必须触发重新量',
  )
  // 只订阅 childList + characterData：写回的 `style` 属性不在订阅范围内 —— 否则会自己触发自己。
  assert.match(fitSource, /\{ childList: true, characterData: true, subtree: true \}/)
  assert.doesNotMatch(fitSource, /attributes: true/, '不得订阅 attributes（写回字号会引起自激循环）')
  // 每次从固定基准量起，保证幂等（不依赖上一次落值，不会越量越小）。
  assert.match(fitSource, /const MEASURE_FONT_SIZE_PX = 100/)
})

/* ───────────────── D. CSS：读变量 + 兜底 36px ───────────────── */

test('D1 圆环数值字体读自定义属性，兜底 36px（与改前现场值一致，避免首帧跳字）', () => {
  const { descriptor } = parseSfc(rendererSource)
  const styleBlocks = descriptor.styles.map((style) => style.content).filter(Boolean)
  assert.ok(styleBlocks.length > 0, '缺少 <style> 块')
  const cssRoot = postcss.parse(styleBlocks.join('\n'))

  const found: Array<{ value: string; important: boolean }> = []
  cssRoot.walkRules((rule) => {
    if (rule.selector.trim() !== '.standard-line .ring-chart-wrap > strong') return
    rule.walkDecls('font-size', (declaration) => {
      found.push({ value: declaration.value.trim(), important: Boolean(declaration.important) })
    })
  })
  assert.equal(found.length, 1, '`.standard-line .ring-chart-wrap > strong` 必须只有一条 font-size')
  assert.equal(
    found[0].value,
    `var(${RING_VALUE_FONT_SIZE_PROPERTY}, 36px)`,
    '字号必须读 --ring-value-font-size，兜底 36px',
  )
  assert.equal(found[0].important, false, 'font-size 不得 !important（自定义属性要能覆盖）')
  // 折行会让「字宽填满内圈」的口径失效，量宽与落字号期间都必须 nowrap。
  assert.match(
    rendererSource,
    /\.standard-line \.ring-chart-wrap > strong \{[^}]*white-space: nowrap;/,
    '数值必须 white-space: nowrap',
  )
})

const failed = results.filter((item) => !item.ok)
for (const item of results) {
  console.log(item.ok ? `✓ ${item.name}` : `✗ ${item.name}: ${item.message}`)
}
if (failed.length > 0) {
  console.error(`\n${failed.length} / ${results.length} 项失败`)
  process.exit(1)
}
console.log(`\n全部 ${results.length} 项通过`)
