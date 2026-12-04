/**
 * 构建期插件：为**旧内核**补齐 flex 布局的 `gap`。
 *
 * ── 为什么要做这件事 ──────────────────────────────────────────────────────
 *
 * `gap` 在 flex 容器里要 **Chrome 84**（grid 的 gap 是 Chrome 57，早就支持）。
 * 本项目源码里「同一条规则块里既有 `display:flex` 又有 `gap`」的规则有 **231 条**、
 * 分布在 43 个文件（`scripts/verify-chrome70-css.mjs` 可复核）。
 * 现场内核 Chrome 70 / 73 / 75 上这些间距**全部塌成 0** ——
 * 不是「三个按钮挤在一起」，是整站排版系统性变紧（卡片内元素贴边、按钮组粘连、
 * 表头与内容挤在一起）。实测：`.panel-footer{gap:10px}` 的 computed `gap` 就是 `10px`，
 * 但三个按钮 `left/right` 首尾相接，间距 `[0, 0]`。
 *
 * ── 为什么不能靠 `@supports` 兜底 ──────────────────────────────────────
 *
 *   `@supports (gap: 1px) { … }`   —— Chrome 73 上返回 **true**：
 *       它测的是属性名，grid 的 gap 支持让它为真。
 *   于是反向的 `@supports not (gap: 1px) { … }` 这个兜底分支**永远不触发**。
 *
 * 所以旧内核的判定只能靠运行时**真实布局探测**（见 src/utils/runtimeCompat.ts），
 * 而缓存下来的是一个类名：`html.no-flex-gap`。
 * 本插件生成的兜底规则一律以该类名为前缀 ——
 * **新内核不加类 ⇒ 这些规则一条都不命中 ⇒ 现代浏览器样式零变化**。
 *
 * ── 生成什么 ─────────────────────────────────────────────────────────────
 *
 * 对每条「flex 容器 + gap」规则，按主轴方向追加一条相邻兄弟外边距：
 *
 *   .panel-footer { display:flex; gap:10px }
 *     ↓
 *   html.no-flex-gap .panel-footer > * + * { margin-left: 10px }
 *
 * 算法与判据（都能从源码复核）：
 *   · 主轴方向取同一条规则里的 `flex-direction`；缺省按 `row`（水平）。
 *     `column` / `column-reverse` → 垂直主轴的间距用 `row-gap`、落到 `margin-top`。
 *   · 间距值：水平主轴取 `column-gap`（或 `gap` 的两值写法里的第二个），
 *     垂直主轴取 `row-gap`（或 `gap` 的第一个）。
 *   · `gap: 0` / `normal` 不生成（本来就没有间距）。
 *   · `flex-wrap: wrap|wrap-reverse` **跳过**：换行后「第一个元素」每行不同，
 *     `> * + *` 会把行首也算进去，生成出来是错的。这类只能人工处理，
 *     跳过时会打到构建日志（见下方 warn 汇总）。
 *   · `clamp(a, b, c)` 取中间值 —— 旧内核不认识 `clamp()`（Chrome 79），
 *     原样带过去这条兜底声明会被整条丢弃，等于没写；中间值通常是最常用的那档。
 *   · 伪元素选择器（含 `::`）与 `@keyframes` 内的规则跳过。
 *
 * ── 为什么放在 generateBundle（与 color-mix 回退同一套路）──────────────────
 *
 * Vite 的 `build.cssMinify` 默认是 lightningcss。挂在 `css.postcss` 上时，
 * 压缩通道会按「同属性后者覆盖前者」做合并 —— 对**普通**回退声明足以致命
 * （color-mix 回退就是这么丢掉 24/246 条的）。放到 `generateBundle` 后处理，
 * 一切改写都发生在压缩之后，压缩器再也碰不到。
 *
 * 另外：本插件**只改写产物，不碰任何源码文件**，所以
 * `scripts/validate-*.mts` 里那些针对源码文本的断言不受影响。
 */

/** 运行时给 `<html>` 挂的类名。必须与 src/utils/runtimeCompat.ts 一致。 */
export const FLEX_GAP_FALLBACK_CLASS = 'no-flex-gap'

/** 兜底选择器的前缀。导出供门禁脚本复用。 */
export const FLEX_GAP_FALLBACK_PREFIX = `html.${FLEX_GAP_FALLBACK_CLASS} `

/** 是否启用。设为 false 可整体关闭（产物即回到「旧内核间距为 0」的现状）。 */
const ENABLED = true

/**
 * 「保护规则」用的特异性提升器。
 *
 * 兜底外边距的写法是 `html.no-flex-gap <容器选择器> > * + *`，它的特异性
 * 比子元素自己那条规则（`.section-count { margin-left: auto }`）**高**，
 * 于是一旦子元素靠 `margin-left: auto` 靠右对齐，就会被兜底外边距顶掉 ——
 * 而那本来是旧内核上**能正常工作**的东西（auto 边距跟 flex gap 无关）。
 *
 * 所以只要规则里出现 `auto` 边距，就额外给它仿一条带 ID 级特异性的同名声明：
 * `:not(#id)` 对「没有这个 id 的元素」恒为真，等于只加特异性、不改匹配结果。
 * 这样无论容器选择器多长，保护规则都赢，且**每个内核行为一致**（都是作者写的值）。
 */
const PROTECTION_BOOST = ':not(#rs-flex-gap-protect)'

/** 该声明是否是需要保护的 `auto` 边距。 */
function isAutoMarginDeclaration(decl) {
  if (decl.type !== 'decl') return false
  const prop = decl.prop.toLowerCase()
  if (prop !== 'margin' && prop !== 'margin-left' && prop !== 'margin-top') return false
  return /\bauto\b/i.test(decl.value || '')
}

/** 按顶层空白切分（忽略括号内的空白），用于解析 `gap` 的两值写法与 `clamp()` 参数。 */
function splitTopLevelWhitespace(value) {
  const parts = []
  let depth = 0
  let current = ''
  for (const char of value) {
    if (char === '(') depth += 1
    else if (char === ')') depth -= 1
    if (/\s/.test(char) && depth === 0) {
      if (current) parts.push(current)
      current = ''
      continue
    }
    current += char
  }
  if (current) parts.push(current)
  return parts
}

/** 去掉 `!important`，返回 `[值, 是否 important]`。 */
function stripImportant(value) {
  const matched = /!\s*important\s*$/i.exec(value)
  if (!matched) return [value.trim(), false]
  return [value.slice(0, matched.index).trim(), true]
}

/**
 * 把 `clamp(a, b, c)` 折叠成中间值 `b`。
 *
 * 旧内核不认识 `clamp()`（Chrome 79）—— 原样写进兜底声明会被**整条丢弃**，
 * 兜底就白做了。取中间值是因为本项目 5 处 clamp 的中间值都是 `0.8vw~1.2vw`
 * 这类随视口变化的档位，最接近设计意图。
 * 嵌套/多段 clamp 无法可靠折叠时返回 null，调用方跳过该规则。
 */
function foldClamp(value) {
  const index = value.indexOf('clamp(')
  if (index === -1) return value
  if (value.indexOf('clamp(', index + 1) !== -1) return null

  let depth = 0
  let end = -1
  for (let i = index + 'clamp'.length; i < value.length; i += 1) {
    if (value[i] === '(') depth += 1
    else if (value[i] === ')') {
      depth -= 1
      if (depth === 0) {
        end = i
        break
      }
    }
  }
  if (end === -1) return null

  const args = splitTopLevelWhitespace(
    value.slice(index + 'clamp'.length + 1, end).replace(/,/g, ' '),
  ).filter(Boolean)
  if (args.length !== 3) return null
  return `${value.slice(0, index)}${args[1]}${value.slice(end + 1)}`
}

/** 规则块的直接声明里取某个属性的**最后一条**声明（CSS 里后者胜）。 */
function readDeclaration(rule, property) {
  let found = null
  rule.each((node) => {
    if (node.type !== 'decl') return
    if (node.prop.toLowerCase() !== property) return
    found = node
  })
  return found
}

/** 规则块的直接声明里取某个属性的值（最后一条胜），已去掉 `!important`。 */
function readValue(rule, property) {
  const decl = readDeclaration(rule, property)
  if (!decl) return null
  const [value, important] = stripImportant(decl.value || '')
  return { value, important }
}

function isFlexDisplay(value) {
  const normalized = (value || '').trim().toLowerCase()
  return normalized === 'flex' || normalized === 'inline-flex'
}

/** 计算「沿主轴的那一段间距」，返回 `{ axis, gap, parts }` 或 null。
 *
 * `context` 用于**跳规则**解析：`gap` 与本规则不在同一个块里（例如
 * `.header-context, .title-lockup { display:flex }` 与 `.header-context { gap:8px }`
 * 分写两条），此时靠选择器把两边接起来。不传 context 时只能识别同规则写法。
 */
export function resolveMainAxisGap(rule, context) {
  const parts = splitTopLevelCommas(rule.selector || '')
    .map((part) => part.trim())
    .filter(Boolean)
  if (parts.length === 0) return null

  const display = readValue(rule, 'display')
  let fallbackDirection = 'row'
  let fallbackWrap = 'nowrap'

  if (display && isFlexDisplay(display.value)) {
    // 规则自己就声明了 flex：下面的 flex-direction / flex-wrap 直接读自己。
  } else if (display) {
    // 显式声明了别的 display（grid / block …）——不是 flex 容器。
    return null
  } else if (context) {
    // 本来就没写 display：查一下这个选择器在别处是不是 flex 容器。
    let matched = null
    for (const part of parts) {
      const meta = resolveFlexMetaForPart(part, context)
      if (!meta) return null
      matched = matched ?? meta
    }
    if (!matched) return null
    fallbackDirection = matched.direction
    fallbackWrap = matched.wrap
  } else {
    return null
  }

  const direction = (readValue(rule, 'flex-direction')?.value || fallbackDirection)
    .trim()
    .toLowerCase()
  const horizontal = direction.startsWith('row')

  const wrap = (readValue(rule, 'flex-wrap')?.value || fallbackWrap).trim().toLowerCase()
  if (wrap === 'wrap' || wrap === 'wrap-reverse') return { skipped: 'flex-wrap' }

  const gap = readValue(rule, 'gap')
  const rowGap = readValue(rule, 'row-gap')
  const columnGap = readValue(rule, 'column-gap')

  const gapParts = gap ? splitTopLevelWhitespace(gap.value) : []
  const shorthandRow = gapParts[0]
  const shorthandColumn = gapParts[1] ?? gapParts[0]

  const chosen = horizontal
    ? columnGap?.value ?? shorthandColumn
    : rowGap?.value ?? shorthandRow

  if (!chosen) return null
  const normalized = chosen.trim().toLowerCase()
  // `0` / `0px` / `0%` / `0.0em` / `normal` 都是「没有间距」，不必生成。
  if (normalized === 'normal' || /^0(?:\.0+)?(?:[a-z%]+)?$/.test(normalized)) return null

  const collapsed = foldClamp(chosen)
  if (collapsed === null) return { skipped: 'clamp' }

  return {
    axis: horizontal ? 'margin-left' : 'margin-top',
    gap: collapsed,
    parts,
    important: Boolean(gap?.important || columnGap?.important || rowGap?.important),
  }
}

/** 作用域属性（Vue scoped 的 `[data-v-xxxx]`）——归一化时要抹掉。 */
const SCOPE_ATTRIBUTE_RE = /\[data-v-[0-9a-f]+\]/gi

/**
 * 抹掉选择器里的 scoped 属性。
 *
 * 必要性：`:deep(.dashboard-chart-frame__caption)` 编译出来的选择器
 * （`.input-output-chart[data-v-a] .dashboard-chart-frame__caption`）**内层不带** scope 属性，
 * 而组件自己的规则是 `.dashboard-chart-frame__caption[data-v-b]` —— 不归一化就对不上，
 * 那些「只改 gap、不写 display」的覆盖规则会全部漏掉。
 */
export function stripScopeAttributes(selector) {
  return selector.replace(SCOPE_ATTRIBUTE_RE, '')
}

/**
 * 把两个上下文合并。
 *
 * 为什么需要跨文件合并：`display:flex` 常常写在**共享组件**的样式文件里
 *（如 `DashboardChartFrame-*.css`），而「只改 gap」的覆盖规则写在
 * **使用它的看板**文件里（如 `ZeroDefectDashboard-*.css`）。单文件内做匹配会全部漏掉。
 */
export function mergeFlexContext(target, source) {
  for (const [key, value] of source.flexMeta) {
    if (!target.flexMeta.has(key)) target.flexMeta.set(key, value)
  }
  for (const [key, value] of source.normalizedFlexMeta) {
    if (!target.normalizedFlexMeta.has(key)) target.normalizedFlexMeta.set(key, value)
  }
  for (const value of source.gridSelectors) target.gridSelectors.add(value)
  for (const value of source.normalizedGridSelectors) target.normalizedGridSelectors.add(value)
  return target
}

/** 空上下文。 */
export function createFlexContext() {
  return {
    flexMeta: new Map(),
    normalizedFlexMeta: new Map(),
    gridSelectors: new Set(),
    normalizedGridSelectors: new Set(),
  }
}

/** 预扫：把「哪些选择器是 flex 容器 / grid 容器」、以及它们的方向与换行收起来。 */
export function buildFlexContext(root) {
  const flexMeta = new Map()
  const normalizedFlexMeta = new Map()
  const gridSelectors = new Set()
  const normalizedGridSelectors = new Set()

  root.walkRules((rule) => {
    if (rule.type !== 'rule' || !rule.selector) return
    const display = readValue(rule, 'display')
    if (!display) return
    const parts = rule.selector.split(',').map((part) => part.trim()).filter(Boolean)
    if (isFlexDisplay(display.value)) {
      const direction = (readValue(rule, 'flex-direction')?.value || 'row').trim().toLowerCase()
      const wrap = (readValue(rule, 'flex-wrap')?.value || 'nowrap').trim().toLowerCase()
      for (const part of parts) {
        const previous = flexMeta.get(part)
        flexMeta.set(part, {
          direction: previous?.direction ?? direction,
          wrap: previous?.wrap ?? wrap,
        })
        const normalized = stripScopeAttributes(part)
        if (!normalizedFlexMeta.has(normalized)) {
          normalizedFlexMeta.set(normalized, { direction, wrap })
        }
      }
    } else if (/^(inline-)?grid$/.test(display.value.trim().toLowerCase())) {
      for (const part of parts) {
        gridSelectors.add(part)
        normalizedGridSelectors.add(stripScopeAttributes(part))
      }
    }
  })

  return { flexMeta, normalizedFlexMeta, gridSelectors, normalizedGridSelectors }
}

/** 在给定的 map 里找「精确匹配 或 带组合器边界的后缀匹配」。 */
function findBySelector(part, map) {
  const exact = map.get(part)
  if (exact) return exact
  for (const [selector, meta] of map) {
    if (part.length <= selector.length) continue
    if (!part.endsWith(selector)) continue
    const boundary = part[part.length - selector.length - 1]
    if (boundary === ' ' || boundary === '>' || boundary === '+' || boundary === '~') return meta
  }
  return null
}

/** 单个选择器片段是不是 flex 容器（先精确/后缀匹配，再退到抹掉 scope 属性后的形式）。 */
function resolveFlexMetaForPart(part, context) {
  if (context.gridSelectors.has(part)) return null
  const direct = findBySelector(part, context.flexMeta)
  if (direct) return direct

  const normalized = stripScopeAttributes(part)
  if (context.normalizedGridSelectors.has(normalized)) return null
  return findBySelector(normalized, context.normalizedFlexMeta)
}

/** 该规则是否值得生成兜底（跳过伪元素 / keyframes / 已带前缀的选择器）。 */
export function shouldProcess(rule) {
  if (rule.type !== 'rule') return false
  const parent = rule.parent
  if (parent && parent.type === 'atrule' && /keyframes$/i.test(parent.name || '')) return false

  const selector = rule.selector || ''
  if (!selector.trim()) return false
  if (selector.includes('::')) return false
  if (selector.includes(`.${FLEX_GAP_FALLBACK_CLASS}`)) return false
  // 已经带 `> * + *` 的规则（本插件的产物或手写兜底）不重复处理。
  if (selector.includes('> * + *')) return false
  return true
}

/**
 * 按顶层逗号切分（忽略括号内的逗号）。
 *
 * ⚠️ 选择器列表**一律用这个**，不能用 `String.split(',')` —— `:is(a, b)` / `:-webkit-any(a, b)`
 * 里的逗号会被误切，是本仓 2026-09-29 现场失效的直接根因（详见 `buildFallbackSelector` 注释）。
 */
export function splitTopLevelCommas(value) {
  const parts = []
  let depth = 0
  let current = ''
  for (const char of value) {
    if (char === '(') depth += 1
    else if (char === ')') depth -= 1
    if (char === ',' && depth === 0) {
      parts.push(current)
      current = ''
      continue
    }
    current += char
  }
  parts.push(current)
  return parts.map((part) => part.trim())
}

/**
 * 把选择器里的 `:is(a, b)` / `:where(a, b)` 展开成多条等价选择器。
 *
 * 为什么必须展开：`:is()` 需 **Chrome 88**，`:where()` 需 **Chrome 88**。
 * 源码里一旦用了它们（如 `dashboard-refresh.css` 的
 * `html [data-ui-version='industrial-v2']:not(.smt-theme-dashboard) :is(.section-title, .panel-title)`），
 * 我生成的兜底会**继承**这段 `:is()` —— 在 Chrome 70/73 上**整条规则被丢弃**，
 * 等于没做。现场复测报告 §3.2 实测到的就是这个：「带 `:is(…)` 那条：Chrome 73 不认」。
 *
 * `X :is(a, b) Y` 与「`X a Y` + `X b Y`」等价（特异性也一致，`:is()` 取参数最高者）。
 * 展开后超限（组合爆炸）或含嵌套括号时返回 null，调用方跳过该规则并在门禁里逐条打印。
 */
export function expandLegacyUnsupportedPseudo(selector, limit = 8) {
  let results = [selector]
  for (let pass = 0; pass < 6; pass += 1) {
    const next = []
    let expanded = false
    for (const item of results) {
      const matched = /:(is|where)\(([^()]*)\)/.exec(item)
      if (!matched) {
        next.push(item)
        continue
      }
      expanded = true
      for (const arg of splitTopLevelCommas(matched[2])) {
        next.push(
          item.slice(0, matched.index) + arg + item.slice(matched.index + matched[0].length),
        )
      }
    }
    results = next
    if (!expanded) {
      // 还有 `:is(` / `:where(` 剩下（内层带括号，`[^()]*` 展不开）⇒ 不猜，叫调用方跳过。
      return results.some((item) => /:(is|where)\(/.test(item)) ? null : results
    }
    if (results.length > limit) return null
  }
  return null
}

/**
 * 给一个选择器片段挂上「旧内核」开关。
 *
 * ⚠️ 这里绝不能无差别前置 `html.no-flex-gap ` —— 本项目大量**全局主题规则本身就以 `html ` 开头**
 *（`dashboard-refresh.css` / `tech-theme.css`），前置会拼出
 *
 *     html.no-flex-gap html [data-ui-version='industrial-v2'] …
 *
 * 而 `html` 元素**不可能是另一个 `html` 元素的后代** ⇒ 整条规则**永远匹配不到任何元素**。
 * 2026-09-29 现场复测实测到就是这一种：主 CSS 里 `no-flex-gap` 规则只进了 CSSOM 一条，
 * 其余全部是这个「套了两层 html」的死选择器。
 *
 * 所以：片段以 `html` 开头时，把那个 `html` **替换**成 `html.no-flex-gap`（合入同一个复合选择器）；
 * 否则才前置。
 */
export function prefixSelectorPart(part) {
  return /^html(?![a-z0-9_-])/i.test(part)
    ? `html.${FLEX_GAP_FALLBACK_CLASS}${part.slice('html'.length)}`
    : `${FLEX_GAP_FALLBACK_PREFIX}${part}`
}

/**
 * 把逗号分隔的选择器列表逐个加上前缀与相邻兄弟，并展开 `:is()` / `:where()`。
 * `parts` 给定时只处理给定的片段；组合爆炸或含 `:is()` 嵌套导致无法展开时返回 `null`。
 *
 * ⚠️ 切选择器列表**必须用顶层切分**（`splitTopLevelCommas`），不能用 `String.split(',')` ——
 * `:is(a, b)` 里的逗号会被误切，拼出
 *
 *     html.no-flex-gap .x :is(a > * + *, html.no-flex-gap b) > * + *
 *
 * 这种畸形选择器（前缀被套了两层、外层 `:is()` 变成了容器）。
 * 2026-09-29 现场复测报告 §3.2 引用的那两条「带 `:is()` 的死规则」就是它，
 * 跟部署管线无关 —— 是本插件的锅。
 */
export function buildFallbackSelector(selector, parts) {
  const list = parts ?? splitTopLevelCommas(selector)
  const out = []
  for (const part of list) {
    const trimmed = part.trim()
    if (!trimmed) continue
    const expanded = expandLegacyUnsupportedPseudo(`${prefixSelectorPart(trimmed)} > * + *`)
    if (!expanded) return null
    out.push(...expanded)
  }
  return out.length > 0 ? out.join(', ') : null
}

/** 给选择器列表逐个加前缀与特异性提升器（见 PROTECTION_BOOST），同样展开 `:is()`。 */
function appendProtectionBoost(selector) {
  const out = []
  for (const part of splitTopLevelCommas(selector)) {
    const trimmed = part.trim()
    if (!trimmed) continue
    const expanded = expandLegacyUnsupportedPseudo(
      `${prefixSelectorPart(trimmed)}${PROTECTION_BOOST}`,
    )
    if (!expanded) return null
    out.push(...expanded)
  }
  return out.length > 0 ? out.join(', ') : null
}

/**
 * PostCSS 插件工厂。可在单测里直接喂 CSS 字符串跑。
 * @returns {import('postcss').Plugin}
 */
export function flexGapFallbackPlugin(options = {}) {
  const enabled = options.enabled ?? ENABLED
  const skipReport = options.onSkip
  const generateReport = options.onGenerate
  const guardReport = options.onGuard

  return {
    postcssPlugin: 'flex-gap-fallback',

    OnceExit(root) {
      if (!enabled) return

      // 跨规则 / 跨文件上下文：`gap` 与 `display:flex` 分开写在两条（甚至两个 CSS 产物）
      // 里时靠它对接。`options.context` 是同一次构建里其余产物的上下文。
      const localContext = buildFlexContext(root)
      const flexContext = options.context
        ? mergeFlexContext(localContext, options.context)
        : localContext

      // 幂等判据：产物里已经有了的兜底 / 保护规则不再生成。
      //
      // 兜底规则按（选择器 + 属性 + 值）判重，**不能只按选择器** ——
      // 同一个选择器可以出现多次且 gap 不同（后一条在层叠里胜出），
      // 只按选择器判重会把后一条的 gap 丢掉，旧内核上就会用前一条的值。
      const existing = new Set()
      const existingDeclarations = new Set()
      const declarationKey = (selector, prop, value) => `${selector}|${prop}|${value}`
      const trackExisting = () => {
        root.walkRules((rule) => {
          if (rule.type !== 'rule') return
          const parts = splitTopLevelCommas(rule.selector || '').map((part) => part.trim())
          for (const part of parts) existing.add(part)
          rule.each((node) => {
            if (node.type !== 'decl') return
            for (const part of parts) {
              existingDeclarations.add(declarationKey(part, node.prop, node.value))
            }
          })
        })
      }
      trackExisting()

      const alreadyPresent = (selector) =>
        splitTopLevelCommas(selector)
          .map((part) => part.trim())
          .every((part) => existing.has(part))

      const alreadyPresentDeclaration = (selector, prop, value) =>
        splitTopLevelCommas(selector)
          .map((part) => part.trim())
          .every((part) => existingDeclarations.has(declarationKey(part, prop, value)))

      const remember = (selector) => {
        for (const part of splitTopLevelCommas(selector)) existing.add(part.trim())
      }

      root.walkRules((rule) => {
        if (rule.type !== 'rule') return

        // ① 保护：作者显式写的 `auto` 边距不能被兜底外边距顶掉。
        if (shouldProcess(rule)) {
          const autoMargins = []
          rule.each((node) => {
            if (isAutoMarginDeclaration(node)) autoMargins.push(node)
          })
          const guardSelector = appendProtectionBoost(rule.selector)
          if (guardSelector && autoMargins.length > 0 && !alreadyPresent(guardSelector)) {
            const guard = rule.clone({ selector: guardSelector, nodes: [] })
            autoMargins.forEach((decl) => {
              guard.append({ prop: decl.prop, value: decl.value, important: decl.important })
            })
            guard.raws.before = '\n'
            guard.raws.between = ' '
            rule.after(guard)
            remember(guardSelector)
            guardReport?.(rule, guard)
          }
        }

        // ② 兜底：flex 容器的主轴间距 → 相邻兄弟外边距。
        if (!shouldProcess(rule)) return
        const resolved = resolveMainAxisGap(rule, flexContext)
        if (!resolved) return
        if (resolved.skipped) {
          skipReport?.(rule, resolved.skipped)
          return
        }

        const fallbackSelector = buildFallbackSelector(rule.selector, resolved.parts)
        if (!fallbackSelector) {
          skipReport?.(rule, 'unsupported-pseudo')
          return
        }
        if (alreadyPresentDeclaration(fallbackSelector, resolved.axis, resolved.gap)) return

        const fallback = rule.clone({ selector: fallbackSelector })
        fallback.removeAll()
        fallback.append({
          prop: resolved.axis,
          value: resolved.gap,
          important: resolved.important,
        })
        fallback.raws.before = '\n'
        fallback.raws.between = ' '
        // 插在本规则之后：同类冲突靠 `html.no-flex-gap` 前缀取胜，
        // 同前缀之间靠源码顺序（后者胜）保持与原规则一致的覆盖关系。
        rule.after(fallback)
        remember(fallbackSelector)
        for (const part of splitTopLevelCommas(fallbackSelector)) {
          existingDeclarations.add(declarationKey(part.trim(), resolved.axis, resolved.gap))
        }
        generateReport?.(rule, fallback)
      })
    },
  }
}

flexGapFallbackPlugin.postcss = true

/** 内联兜底样式的容器标识（幂等标记 + 门禁认这个 id）。 */
export const FLEX_GAP_STYLE_ID = 'rs-flex-gap-fallback'

/** 收集时用的 key：at-rule 链 + 选择器 + 声明，用于跨产物去重。 */
function collectKey(chain, selector, declarations) {
  return `${chain}\u0000${selector}\u0000${declarations}`
}

/** 把一个 postcss 规则/保护规则序列化成紧凑 CSS（并记下它的 at-rule 链）。 */
function serializeNode(node) {
  const chain = []
  for (let parent = node.parent; parent && parent.type === 'atrule'; parent = parent.parent) {
    chain.unshift(`@${parent.name} ${parent.params}`.trim())
  }
  const declarations = []
  node.each((decl) => {
    if (decl.type !== 'decl') return
    declarations.push(`${decl.prop}:${decl.value}${decl.important ? '!important' : ''}`)
  })
  return {
    chain: chain.join('\u0000'),
    selector: node.selector,
    declarations: declarations.join(';'),
  }
}

/**
 * Vite 插件：为旧内核注入 flex `gap` 兜底。
 *
 * ── 为什么兜底样式要注入到 **HTML 内联 `<style>`**，而不是写进 CSS 产物 ─────
 *
 * 2026-09-29 现场复测踩到的两个坑：
 *
 * 1. `lightningcss` 会把**声明体相同**的规则合并进 `:is(...)`（并在 chrome70 目标下
 *    额外生成一份 `:-webkit-any(...)` 别名）。`:is()` 需要 Chrome 88，
 *    而产物里那些规则形态已经不再是我生成的那一条：预期选择器在 CSS 里“看得到”，
 *    但进 CSSOM 的却是被改写过的另一份 ⇒ 旧内核上**静默失效**。
 * 2. HTML 内联 `<style>` **不过 lightningcss，也不过任何 CSS 压缩通道**
 *    （本项目 `index.html` 头部自己的注释也记了这一点）⇒ 注入什么就是什么。
 *
 * 注入点在 `</head>` 之前（即所有 CSS `<link>` 之后），保证层叠顺序仍然是「在应用样式之后」；
 * 且仍然是 `html.no-flex-gap` 开关控制 —— 新内核不加类，这段 CSS 一条都不命中。
 *
 * ⚠️ 本插件**不再改写任何 CSS 产物**，所以门禁必须去 HTML 里找兜底
 *（见 scripts/verify-chrome70-css.mjs）。
 */
export function viteFlexGapFallback() {
  return {
    name: 'flex-gap-fallback-postprocess',
    enforce: 'post',

    async generateBundle(_options, bundle) {
      const [{ default: postcss }] = await Promise.all([import('postcss')])

      const htmlAsset = Object.values(bundle).find(
        (asset) => asset.type === 'asset' && /(^|\/)[^/]*\.html$/.test(asset.fileName),
      )
      if (!htmlAsset) {
        this.warn('[flex-gap-fallback] 产物里没有 HTML，兜底样式无法注入')
        return
      }
      const htmlSource =
        typeof htmlAsset.source === 'string' ? htmlAsset.source : htmlAsset.source.toString()
      if (htmlSource.includes(`id="${FLEX_GAP_STYLE_ID}"`)) return

      const skipped = new Map()
      const collected = new Map()
      const groups = new Map()
      let generatedCount = 0
      let guardCount = 0
      let scannedFiles = 0

      const cssAssets = Object.values(bundle).filter(
        (asset) => asset.type === 'asset' && asset.fileName.endsWith('.css'),
      )
      const readSource = (asset) =>
        typeof asset.source === 'string' ? asset.source : asset.source.toString()

      const record = (node) => {
        const serialized = serializeNode(node)
        const key = collectKey(serialized.chain, serialized.selector, serialized.declarations)
        if (collected.has(key)) return
        collected.set(key, true)
        const group = groups.get(serialized.chain) ?? []
        group.push(`${serialized.selector}{${serialized.declarations}}`)
        groups.set(serialized.chain, group)
      }

      // ── 第一遍：把所有产物的「flex / grid 容器」上下文合并起来 ──────────
      //
      // 必要性：`display:flex` 常写在共享组件的样式产物里，而「只改 gap」的覆盖规则
      // 写在具体看板的产物里（如 `:deep(.dashboard-chart-frame__caption)`）。
      // 只看单个文件就一条都匹配不上。
      const sharedContext = createFlexContext()
      for (const asset of cssAssets) {
        const code = readSource(asset)
        if (!code.includes('display:')) continue
        mergeFlexContext(sharedContext, buildFlexContext(postcss.parse(code, { from: undefined })))
      }

      // ── 第二遍：逐产物算出兜底（结果收进 collected，不改写产物）────────
      for (const asset of cssAssets) {
        const code = readSource(asset)
        // 最廉价的预筛：没有 `gap` 字样的产物不可能产出兜底（`row-gap` / `column-gap` 也含 gap）。
        // ⚠️ 不要改成「必须含 display:flex」—— `gap` 与 `display:flex` 可以分在两个产物里，
        //    那种覆盖规则所在的文件里根本没有 display:flex，会被整份跳过（门禁会报缺失）。
        if (!code.includes('gap')) continue
        scannedFiles += 1

        await postcss([
          flexGapFallbackPlugin({
            context: sharedContext,
            onSkip: (rule, reason) => {
              const key = `${reason} :: ${asset.fileName} :: ${rule.selector}`
              skipped.set(key, (skipped.get(key) ?? 0) + 1)
            },
            onGenerate: (_rule, fallback) => {
              generatedCount += 1
              record(fallback)
            },
            onGuard: (_rule, guard) => {
              guardCount += 1
              record(guard)
            },
          }),
        ]).process(code, { from: undefined, map: false })
      }

      // 按 at-rule 链分组重建，保留源码里的 `@media` / `@supports` 条件。
      let inlineCss = ''
      for (const [chain, rules] of groups) {
        const conditions = chain ? chain.split('\u0000') : []
        inlineCss += conditions.map((condition) => `${condition}{`).join('')
        inlineCss += rules.join('')
        inlineCss += '}'.repeat(conditions.length)
      }

      if (!inlineCss) {
        this.warn('[flex-gap-fallback] 没算出任何兜底规则（预期：源码里有 231 条 flex+gap）')
        return
      }

      htmlAsset.source = htmlSource.replace(
        /<\/head>/i,
        `<style id="${FLEX_GAP_STYLE_ID}">${inlineCss}</style></head>`,
      )

      for (const [key, count] of skipped) {
        this.warn(`[flex-gap-fallback] 跳过 ${count} 条：${key}`)
      }
      this.info?.(
        `[flex-gap-fallback] ${scannedFiles} 个 CSS 产物 → 去重后写进 HTML 内联 <style>：` +
          `${collected.size} 条（含 ${guardCount} 条 auto 边距保护），${(inlineCss.length / 1024).toFixed(1)} KB`,
      )
    },
  }
}
