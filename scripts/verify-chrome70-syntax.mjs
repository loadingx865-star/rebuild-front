/**
 * 门禁：核对 `dist/` 产物在 Chrome 70 上**能被解析**。
 *
 * ── 为什么需要它 ───────────────────────────────────────────────────────
 *
 * 「`npm run build` 退出码 0」**不能**证明产物兼容 chrome70 —— 构建成功只说明
 * 构建器自己没报错，不说明它把语法降到了哪一档。本项目的白屏事故正是如此：
 * 构建一路成功，产物里却留着 `??` / `?.` / 逻辑赋值，Chromium 70 在**解析期**
 * 抛 SyntaxError，整包不执行 —— 不是降级，是彻底白屏。
 *
 * 所以这里用一个真正的 ES 解析器（acorn）把产物读一遍，按**语法节点类型**判定，
 * 而不是 grep 字符串：正则会被字符串字面量、注释、压缩后的合法记号骗到，
 * 解析器不会。
 *
 * ── 判据：为什么按"节点类型"而不是 ecmaVersion ─────────────────────────
 *
 * 用 `ecmaVersion: 2019` 硬解会在 `import.meta`（Chrome 64 起支持，ES2020 才进规范）
 * 上误报；用 `2018` 又会漏掉别的差异。所以改为在 `ecmaVersion: 'latest'` 下解析，
 * 再在 AST 上找**chrome70 不认识的语法节点**：
 *
 *   ChainExpression            —— `a?.b` / `a?.[b]` / `a?.()`   （Chrome 80）
 *   LogicalExpression '??'     —— 空值合并                       （Chrome 80）
 *   AssignmentExpression       —— `??=` / `||=` / `&&=`          （Chrome 85）
 *   PropertyDefinition         —— class field                    （Chrome 72）
 *   PrivateIdentifier          —— `#priv`                        （Chrome 74）
 *   numeric separator `1_000`  ——                               （Chrome 75）
 *   BigIntLiteral              —— `1n`                          （Chrome 67）
 *   StaticBlock                —— `static {}`                   （Chrome 94）
 *
 * 前 3 类是本项目的真实风险面（源码里 825 处 `?.` / 1239 处 `??` / 5 处逻辑赋值）；
 * 后几类目前没有，列在这里是为了让将来引入它们时能被拦住。
 *
 * ── 语义：现代 chunk 才算数 ────────────────────────────────────────────
 *
 * Chromium 70 **原生支持 ES Module**（61+），所以现场设备实际加载的是
 * **现代 chunk**（`<script type="module">`），不是 `-legacy-` 那些（`nomodule`）。
 * 因此现代 chunk 是**必须**干净的；legacy chunk 一并检查（它们是打包好的
 * SystemJS 包装，若含超纲语法同样会解析失败）。
 *
 * 用法：`npm run build && npm run verify:chrome70`
 */

import { readdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { parse as parseJavaScript } from 'acorn'

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const assetsDir = path.join(rootDir, 'dist', 'assets')

/** chrome70 不认识的语法节点 → 人类可读的说明。 */
const VIOLATION_RULES = [
  {
    label: 'optional chaining `?.` (Chrome 80)',
    match: (node) => node.type === 'ChainExpression',
  },
  {
    label: 'nullish coalescing `??` (Chrome 80)',
    match: (node) => node.type === 'LogicalExpression' && node.operator === '??',
  },
  {
    label: 'logical assignment `??=` / `||=` / `&&=` (Chrome 85)',
    match: (node) =>
      node.type === 'AssignmentExpression' &&
      (node.operator === '??=' || node.operator === '||=' || node.operator === '&&='),
  },
  {
    label: 'class field (Chrome 72)',
    match: (node) => node.type === 'PropertyDefinition',
  },
  {
    label: 'private identifier `#x` (Chrome 74)',
    match: (node) => node.type === 'PrivateIdentifier',
  },
  {
    // 只认数字字面量：字符串字面量的 raw 里带下划线是常态，不能误报。
    label: 'numeric separator `1_000` (Chrome 75)',
    match: (node) =>
      node.type === 'Literal' &&
      typeof node.value === 'number' &&
      typeof node.raw === 'string' &&
      node.raw.includes('_'),
  },
  {
    label: 'BigInt literal `1n` (Chrome 67)',
    match: (node) => node.type === 'Literal' && typeof node.bigint === 'string',
  },
  {
    label: 'class static block (Chrome 94)',
    match: (node) => node.type === 'StaticBlock',
  },
]

/** 递归遍历 AST（acorn 不挂 parent 指针，所以是无环树，直接递归即可）。 */
function walk(node, visit) {
  if (!node || typeof node !== 'object') return
  if (Array.isArray(node)) {
    for (const item of node) walk(item, visit)
    return
  }
  if (typeof node.type !== 'string') return
  visit(node)
  for (const key of Object.keys(node)) {
    if (key === 'type' || key === 'start' || key === 'end' || key === 'loc') continue
    walk(node[key], visit)
  }
}

/** 解析一个文件；legacy chunk 是 SystemJS 包装，两种 sourceType 都试一遍。 */
function parseFile(code) {
  let lastError = null
  for (const sourceType of ['module', 'script']) {
    try {
      return parseJavaScript(code, { ecmaVersion: 'latest', sourceType, allowHashBang: true })
    } catch (error) {
      lastError = error
    }
  }
  return { parseError: lastError }
}

/** 找出一个文件里所有 chrome70 不认识的语法。 */
function findViolations(code) {
  const ast = parseFile(code)
  if (ast.parseError) return { parseError: ast.parseError, violations: new Map() }

  const violations = new Map()
  walk(ast, (node) => {
    for (const rule of VIOLATION_RULES) {
      if (!rule.match(node)) continue
      violations.set(rule.label, (violations.get(rule.label) ?? 0) + 1)
      break
    }
  })
  return { parseError: null, violations }
}

/**
 * CSS 侧：统计 `color-mix()` 是否都拿到了同属性回退声明。
 *
 * 回退的生效机制是「同属性、前一条是近似值、后一条是 color-mix，旧内核丢弃后者」，
 * 所以配对判据就是：含 color-mix 的声明，其前一条声明必须同名且不含 color-mix。
 * 压缩后的 CSS 里声明以 `;` 结尾、块以 `}` 收尾，据此回扫定位属性名。
 *
 * ⚠️ 配对成功**不等于**在该内核上一定生效：这套机制依赖「旧内核在**解析期**判定
 * color-mix 非法并丢弃整条声明」。这对普通属性成立，但对**自定义属性**不成立 ——
 * `--x: color-mix(...)` 的括号是配平的，旧内核会把它当作合法的 token 流接受，
 * 于是后一条（color-mix 那条）照样生效，回退永远轮不到；等到 `var(--x)` 被替换时
 * 才变成 invalid at computed-value time，结果退化成 `unset` 而不是回退值。
 * 本项目有 8 处 color-mix 写在自定义属性里（见 src/views/Portal.vue 等），
 * 那 8 处**必须在源码侧修**，本门禁只能证明"文本上配了回退"。
 */
function inspectCssColorMix(code) {
  let colorMixDeclarations = 0
  let paired = 0
  const unpaired = []

  const colorMixRe = /color-mix\(/g
  let match
  while ((match = colorMixRe.exec(code)) !== null) {
    colorMixDeclarations += 1
    // 从 color-mix( 往前找本条声明的属性名：回扫到最近的 `{` / `;` / `}`
    let start = match.index
    while (start > 0 && !'{};'.includes(code[start - 1])) start -= 1
    const declaration = code.slice(start, match.index)
    const colonIndex = declaration.indexOf(':')
    if (colonIndex <= 0) continue
    const property = declaration.slice(0, colonIndex).trim()

    // 再往前一条声明的范围
    let prevEnd = start - 1
    let prevStart = prevEnd
    while (prevStart > 0 && !'{};'.includes(code[prevStart - 1])) prevStart -= 1
    const previous = code.slice(prevStart, Math.max(prevEnd, prevStart))

    if (previous.startsWith(`${property}:`) && !previous.includes('color-mix(')) paired += 1
    else unpaired.push(property)
  }

  return { colorMixDeclarations, paired, unpaired }
}

/**
 * 只检查**本次构建**写出的文件。
 *
 * 为什么需要这道过滤：本仓库所在目录挂着一层文件同步 / 备份客户端，它会在 `dist/`
 * 里生成形如 `Login-DoQ8vekw 2.css` 的重复副本（同样的内容、旧的时间戳）。
 * 这些不是构建产物，却会让「color-mix 是否配到回退」这类断言误报失败 ——
 * 它们可能来自更早的一次构建，那时还没有回退注入。
 *
 * 判据用时间戳：Vite 会在构建开始时清空 outDir，随后一次性写出全部产物，
 * 所以本次构建的产物与 `dist/index.html` 的 mtime 只差毫秒级；遗留副本则明显更早。
 */
const BUILD_WINDOW_MS = 5 * 60 * 1000

function pickBuildOutputs(entries, extension, buildTimestamp) {
  const current = []
  const stale = []
  for (const name of entries) {
    if (!name.endsWith(extension)) continue
    const { mtimeMs } = statSync(path.join(assetsDir, name))
    if (Math.abs(mtimeMs - buildTimestamp) <= BUILD_WINDOW_MS) current.push(name)
    else stale.push(name)
  }
  return { current, stale }
}

function main() {
  let entries
  let buildTimestamp
  try {
    entries = readdirSync(assetsDir)
    buildTimestamp = statSync(path.join(rootDir, 'dist', 'index.html')).mtimeMs
  } catch {
    console.error(`[verify:chrome70] 找不到 ${assetsDir}，请先跑 npm run build。`)
    process.exit(2)
  }

  const js = pickBuildOutputs(entries, '.js', buildTimestamp)
  const cssFiles = pickBuildOutputs(entries, '.css', buildTimestamp).current
  const jsFiles = js.current
  if (jsFiles.length === 0) {
    console.error('[verify:chrome70] dist/assets 里没有 JS 产物。')
    process.exit(2)
  }
  for (const name of [...js.stale, ...pickBuildOutputs(entries, '.css', buildTimestamp).stale]) {
    console.warn(`[verify:chrome70] 跳过非本次构建产物：${name}`)
  }

  const modern = []
  const legacy = []
  for (const name of jsFiles) {
    ;(name.includes('-legacy-') ? legacy : modern).push(name)
  }

  let failed = false

  // ── 1. JS 语法 ──────────────────────────────────────────────────────
  const report = { modern: { violations: new Map(), parseErrors: [] }, legacy: { violations: new Map(), parseErrors: [] } }
  for (const [group, names] of [
    ['modern', modern],
    ['legacy', legacy],
  ]) {
    for (const name of names) {
      const filePath = path.join(assetsDir, name)
      if (statSync(filePath).size === 0) continue
      const code = readFileSync(filePath, 'utf8')
      const { parseError, violations } = findViolations(code)
      if (parseError) {
        report[group].parseErrors.push(`${name}: ${parseError.message}`)
        continue
      }
      for (const [label, count] of violations) {
        report[group].violations.set(label, (report[group].violations.get(label) ?? 0) + count)
      }
    }
  }

  console.log(`[verify:chrome70] 现代 chunk ${modern.length} 个 / legacy chunk ${legacy.length} 个`)
  console.log('[verify:chrome70] modern chunk 里 chrome70 不认识的语法：')
  if (report.modern.violations.size === 0 && report.modern.parseErrors.length === 0) {
    console.log('  （无）')
  } else {
    failed = true
    for (const [label, count] of report.modern.violations) console.log(`  ✗ ${label}: ${count} 处`)
    for (const message of report.modern.parseErrors) console.log(`  ✗ 解析失败 ${message}`)
  }
  console.log('[verify:chrome70] legacy chunk 里 chrome70 不认识的语法：')
  if (report.legacy.violations.size === 0 && report.legacy.parseErrors.length === 0) {
    console.log('  （无）')
  } else {
    failed = true
    for (const [label, count] of report.legacy.violations) console.log(`  ✗ ${label}: ${count} 处`)
    for (const message of report.legacy.parseErrors) console.log(`  ✗ 解析失败 ${message}`)
  }

  // ── 2. index.html 的 module / nomodule 成对 ─────────────────────────
  const html = readFileSync(path.join(rootDir, 'dist', 'index.html'), 'utf8')
  const moduleScripts = (html.match(/<script[^>]*type="module"[^>]*>/g) ?? []).length
  const nomoduleScripts = (html.match(/<script[^>]*nomodule[^>]*>/g) ?? []).length
  console.log(
    `[verify:chrome70] index.html: type="module" ${moduleScripts} 个 / nomodule ${nomoduleScripts} 个`,
  )
  if (nomoduleScripts === 0) {
    console.log('  ✗ 没有 nomodule 兜底脚本 —— 清单外老内核会白屏')
    failed = true
  }

  // ── 3. color-mix 回退配对 ───────────────────────────────────────────
  let colorMixTotal = 0
  let colorMixPaired = 0
  const colorMixUnpaired = []
  for (const name of cssFiles) {
    const code = readFileSync(path.join(assetsDir, name), 'utf8')
    if (!code.includes('color-mix(')) continue
    const result = inspectCssColorMix(code)
    colorMixTotal += result.colorMixDeclarations
    colorMixPaired += result.paired
    for (const property of result.unpaired) colorMixUnpaired.push(`${name}:${property}`)
  }
  console.log(`[verify:chrome70] CSS color-mix 声明 ${colorMixTotal} 处，配到回退 ${colorMixPaired} 处`)
  if (colorMixUnpaired.length > 0) {
    failed = true
    console.log(`  ✗ 未配到回退 ${colorMixUnpaired.length} 处（前 10）: ${colorMixUnpaired.slice(0, 10).join(', ')}`)
  }

  if (failed) {
    console.error('[verify:chrome70] 失败：产物在 Chrome 70 上不可用。')
    process.exit(1)
  }
  console.log('[verify:chrome70] 通过：产物在 Chrome 70 上可解析。')
}

main()
