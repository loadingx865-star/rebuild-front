/**
 * PostCSS 插件：为 `color-mix()` 补主题感知的回退声明。
 *
 * ── 背景：为什么必须在构建期做这件事 ────────────────────────────────────
 *
 * 本项目里有 **233 处** `color-mix()`（分布在 24 个文件），其中 **214 处是 `var()` 形式**，
 * 例如
 *   color-mix(in srgb, var(--accent-cyan) 35%, transparent)
 * 这是刻意为之：`industrial-v2` 主题会在不同作用域重定义这些变量，
 * 写成 var 才能跟随主题变化。
 *
 * 代价是**没有任何构建工具能在编译期把它降级** —— 变量值取决于运行时层叠，
 * 构建期不可知。lightningcss / postcss-preset-env 都只处理字面量颜色的
 * `color-mix()`，遇到 `var()` 只能原样保留（已实测：把 target 压到 chrome70 后，
 * 产物中 var() 形式的 color-mix 出现次数仍为满额，未发生任何降级）。
 *
 * 于是：在不支持 color-mix 的内核（Chrome < 111 / Safari < 16.2 / Firefox < 113）上，
 * 这些声明会被**整条丢弃** —— 面板会直接丢失背景、边框、分隔线，而不是显示得略有偏差。
 * 现场 16 台设备最低是 QQ 浏览器 QB10（Chromium 70），必然命中。
 *
 * 剩下 19 处是字面量形式（如 `color-mix(in srgb, #ef4444 12%, transparent)`），
 * 那些由 lightningcss 在 `build.cssTarget` 下自行求值降级，本插件不会重复处理
 * （能算的到不了这里，到这里的都是算不了的）。
 *
 * ── 本插件做的事 ───────────────────────────────────────────────────────
 *
 * 在每个含 `color-mix()` 的声明**之前**插入一条近似回退声明。
 * 新内核因为后一条声明生效而完全不受影响；旧内核退化为近似纯色，而不是无样式。
 *
 * 近似规则（保守优先，宁可"更实"也不要"更空"）：
 *   - color-mix(A P%, transparent)  -> A          （半透明强调色 -> 实心强调色）
 *   - color-mix(A P%, B)            -> B          （A 混入底色 B -> 直接用底色 B）
 * 两类结果都仍然是 `var()`，因此**同样跟随主题**，不会因回退而丢失主题能力。
 *
 * 本插件只在构建期改写产物，不修改任何源码文件 ——
 * 因此不会影响 `scripts/validate-*.mts` 下那些针对源码文本的断言。
 */

/** 是否启用回退注入。设为 false 可整体关闭。 */
const ENABLED = true

/** 递归找到与 startIndex 处的 `(` 匹配的 `)`，返回其下标；找不到返回 -1。 */
function findMatchingParen(value, openIndex) {
  let depth = 0
  for (let i = openIndex; i < value.length; i += 1) {
    const char = value[i]
    if (char === '(') depth += 1
    else if (char === ')') {
      depth -= 1
      if (depth === 0) return i
    }
  }
  return -1
}

/** 按顶层逗号切分参数，忽略嵌套括号内的逗号。 */
function splitTopLevel(args) {
  const parts = []
  let depth = 0
  let current = ''
  for (const char of args) {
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

/** 去掉参数里的百分比 / 长度等占比信息，取出颜色本身。 */
function extractColor(token) {
  if (!token) return null
  // "var(--x) 35%" -> "var(--x)"; "#fff 20%" -> "#fff"; "transparent" -> "transparent"
  return token.replace(/\s+[\d.]+%?\s*$/, '').trim() || null
}

/**
 * 把单个 color-mix(...) 表达式降级为近似颜色。
 * 无法安全判断时返回 null，调用方将放弃为该声明注入回退。
 */
function approximateColorMix(inner) {
  const args = splitTopLevel(inner)
  if (args.length < 3) return null

  // args[0] 形如 "in srgb" / "in oklab" 等插值空间声明，跳过它取颜色参数。
  const colorArgs = args.slice(1).map(extractColor).filter(Boolean)
  if (colorArgs.length < 2) return null

  const first = colorArgs[0]
  const last = colorArgs[colorArgs.length - 1]

  // 混入透明色时取第一个颜色（强调色），否则取最后一个颜色（底色）。
  return last.toLowerCase() === 'transparent' ? first : last
}

/**
 * 将整条声明值里的所有 color-mix(...) 替换为近似颜色。
 * 返回 null 表示值中不含 color-mix，或存在无法处理的嵌套，调用方应跳过。
 */
function buildFallbackValue(value) {
  let result = ''
  let cursor = 0
  let found = false

  while (cursor < value.length) {
    const start = value.indexOf('color-mix(', cursor)
    if (start === -1) {
      result += value.slice(cursor)
      break
    }

    const openIndex = start + 'color-mix'.length
    const closeIndex = findMatchingParen(value, openIndex)
    if (closeIndex === -1) return null

    const inner = value.slice(openIndex + 1, closeIndex)
    // 嵌套 color-mix 的情况过于罕见，直接放弃以避免生成错误样式。
    if (inner.includes('color-mix(')) return null

    const approximation = approximateColorMix(inner)
    if (approximation === null) return null

    result += value.slice(cursor, start)
    result += approximation
    cursor = closeIndex + 1
    found = true
  }

  return found ? result : null
}

/** @type {import('postcss').PluginCreator<{ enabled?: boolean }>} */
const plugin = (options = {}) => {
  const enabled = options.enabled ?? ENABLED

  return {
    postcssPlugin: 'color-mix-fallback',

    Declaration(decl) {
      if (!enabled) return
      if (!decl.value || !decl.value.includes('color-mix(')) return
      // 保留源码里已有的自定义属性定义顺序语义，不做重复注入。
      if (decl.redundant) return

      const fallbackValue = buildFallbackValue(decl.value)
      if (!fallbackValue || fallbackValue === decl.value) return

      const fallback = decl.clone({ value: fallbackValue })
      decl.before(fallback)
    },
  }
}

plugin.postcss = true

export default plugin

/**
 * Vite 插件：在**产物生成之后**注入 color-mix 回退声明。
 *
 * ── 为什么必须放到构建后期，而不能挂在 `css.postcss` 上 ──────────────────
 *
 * Vite 的 `build.cssMinify` 默认为 `'lightningcss'`，而 lightningcss 的压缩通道会把
 * 这种"同属性重复声明"形式的回退**合并掉**，理由是同属性后者覆盖前者。已实测：
 *
 *   .a{color:var(--x);color:color-mix(in srgb, var(--x) 35%, transparent)}
 *     -> lightningcss minify -> .a{color:color-mix(in srgb, var(--x) 35%, transparent)}
 *
 * 这条优化对普通字面量是成立的，但对"渐进增强回退"是**错误**的：
 * 不支持 color-mix 的内核会在解析期判定后一条声明非法并丢弃，从而回退到前一条 ——
 * 这正是回退写法能生效的机制。lightningcss 提前把它删掉，等于让回退彻底失效
 * （master 分支实测：挂载在 `css.postcss` 时 246 条声明里有 24 条被吞掉）。
 *
 * 放在 `generateBundle` 阶段则可确保在压缩之后落盘，任何压缩器都无法再动它。
 *
 * ⚠️ 同理，也**不要**改用 `css.transformer: 'lightningcss'`（Vite 标注为 @experimental）：
 * 它的压缩通道正是上面吞声明的那一个。
 */
export function viteColorMixFallback() {
  return {
    name: 'color-mix-fallback-postprocess',
    enforce: 'post',

    async generateBundle(_options, bundle) {
      // 动态引入：该插件仅在生产构建时执行，避免拖慢 dev 启动。
      const [{ default: postcss }, { default: colorMixFallback }] = await Promise.all([
        import('postcss'),
        Promise.resolve({ default: plugin }),
      ])

      for (const asset of Object.values(bundle)) {
        if (asset.type !== 'asset') continue
        if (!asset.fileName.endsWith('.css')) continue

        const code = typeof asset.source === 'string' ? asset.source : asset.source.toString()
        if (!code.includes('color-mix(')) continue

        const result = await postcss([colorMixFallback()]).process(code, {
          from: undefined,
          // 交由后续流程处理其余告警，避免打断构建。
          map: false,
        })
        asset.source = result.css
      }
    },
  }
}
