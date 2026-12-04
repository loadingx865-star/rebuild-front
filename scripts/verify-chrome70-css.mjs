/**
 * 门禁：核对 `dist/` 产物里每一条「flex 容器 + gap」规则都拿到了旧内核兜底，
 * 且兜底本身在旧内核上是**活的**。
 *
 * ── 为什么需要它 ────────────────────────────────────────────────────────
 *
 * flex 布局的 `gap` 要 Chrome 84，而现场最低内核是 Chrome 70（QQ 浏览器 QB10）。
 * 兜底由 `scripts/vite-flex-gap-fallback.mjs` 在 `generateBundle` 阶段算出来，
 * 写进 **HTML 内联 `<style id="rs-flex-gap-fallback">`**（不过任何 CSS 压缩通道）。
 * 但那是**插件**，插件失效的方式全是静默的：
 *
 *   · 别人把 `viteFlexGapFallback()` 从 `vite.config.ts` 的 plugins 里删掉；
 *   · 某个上游改动让产物里的 `display:flex` 变成别的写法；
 *   · 选择器里出现 `::`、`flex-wrap`、嵌套 `clamp()` 等被插件主动跳过的形态。
 *
 * 2026-09-29 的现场复测就是因为**两条断言不够硬**而漏过去的，所以这里额外钉两条：
 *
 *   1. **不许出现 `html.no-flex-gap html …`**
 *      —— 本项目大量全局主题规则本身以 `html ` 开头，前置开关会拼出「html 的后代是 html」，
 *      该选择器**永远匹配不到任何元素**。现场实测：主 CSS 里 3 条兜底规则里有 2 条是这样死的。
 *   2. **兜底不得含 `:is(`**（需 Chrome 88）。`:is()` 一律在生成期展开成并列选择器；
 *      `:-webkit-any(...)`（lightningcss 给 `:is()` 生成的别名，Chrome 15+ 可用）允许保留。
 *
 * ⚠️ 判据是「产物里有对应兜底规则且形态可用」，不是「视觉正确」。
 * 视觉仍要在真机 / 浏览器里看一眼（`scripts/acceptance/legacy-render-sim.mjs`）。
 *
 * 用法：`npm run build && npm run verify:chrome70`
 */

import { readdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import postcss from 'postcss'
import {
  buildFallbackSelector,
  buildFlexContext,
  createFlexContext,
  FLEX_GAP_STYLE_ID,
  mergeFlexContext,
  resolveMainAxisGap,
  shouldProcess,
  splitTopLevelCommas,
} from './vite-flex-gap-fallback.mjs'

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const distDir = path.join(rootDir, 'dist')
const assetsDir = path.join(distDir, 'assets')

/**
 * 只检查**本次构建**写出的文件。
 *
 * 与 verify-chrome70-syntax.mjs 同因：仓库所在目录挂着一层文件同步 / 备份客户端，
 * 会在 `dist/` 里生成形如 `Login-DoQ8vekw 2.css`、`index 2.html` 的重复副本（旧时间戳、老内容），
 * 那些不是本次构建产物，会把断言搅成随机红。
 */
const BUILD_WINDOW_MS = 5 * 60 * 1000

function pickBuildOutputs() {
  let entries
  let buildTimestamp
  try {
    entries = readdirSync(assetsDir)
    buildTimestamp = statSync(path.join(distDir, 'index.html')).mtimeMs
  } catch {
    console.error(`[verify:chrome70:css] 找不到 ${assetsDir}，请先跑 npm run build。`)
    process.exit(2)
  }

  const current = []
  const stale = []
  for (const name of entries) {
    if (!name.endsWith('.css')) continue
    const { mtimeMs } = statSync(path.join(assetsDir, name))
    if (Math.abs(mtimeMs - buildTimestamp) <= BUILD_WINDOW_MS) current.push(name)
    else stale.push(name)
  }
  return { current, stale }
}

function collectSelectors(root) {
  const selectors = new Set()
  root.walkRules((rule) => {
    if (rule.type !== 'rule') return
    for (const part of splitTopLevelCommas(rule.selector || '')) selectors.add(part.trim())
  })
  return selectors
}

function fail(message) {
  console.error(`\n[verify:chrome70:css] ✗ ${message}\n`)
  process.exit(1)
}

function main() {
  const { current, stale } = pickBuildOutputs()
  if (current.length === 0) fail('dist/assets 里没有 CSS 产物。')
  for (const name of stale) {
    console.warn(`[verify:chrome70:css] 跳过非本次构建产物：${name}`)
  }

  // ── 1. 取出 HTML 里的内联兜底块 ────────────────────────────────────────
  const html = readFileSync(path.join(distDir, 'index.html'), 'utf8')
  const styleMatch = new RegExp(
    `<style id="${FLEX_GAP_STYLE_ID}">([\\s\\S]*?)</style>`,
  ).exec(html)
  if (!styleMatch) {
    fail(
      `dist/index.html 里没有 <style id="${FLEX_GAP_STYLE_ID}">。\n` +
        '  说明 viteFlexGapFallback() 没挂上、或没算出任何兜底。\n' +
        '  没有它，Chrome < 84 上所有 flex gap 会塌成 0。',
    )
  }
  const inlineCss = styleMatch[1]
  if (!inlineCss.trim()) fail('内联兜底块是空的。')

  // ── 2. 内联块自身必须是「旧内核能解析、且不会被合并改写」的形态 ──────────
  if (/:is\(/.test(inlineCss)) {
    fail('内联兜底块里出现了 `:is(` —— 需 Chrome 88，旧内核会整条丢弃。')
  }
  // `:-webkit-any(...)` 在 Chrome 70/73 上**可用**（Chrome 15+）：它来自 lightningcss 为 `:is()`
  // 自动生成的别名副本，保留反而更好（不丢特异性）。只复核它内部的逗号没被误切。
  if (/html\.no-flex-gap\s+html(?![a-z0-9_-])/i.test(inlineCss)) {
    fail(
      '内联兜底块里出现了 `html.no-flex-gap html …` —— ' +
        '`html` 不可能是 `html` 的后代，这条规则永远匹配不到元素（现场复测实测的正是这一种）。',
    )
  }

  const inlineRoot = postcss.parse(inlineCss, { from: undefined })
  const fallbackSelectors = collectSelectors(inlineRoot)

  // ── 3. 逐个容器核对兜底是否存在 ────────────────────────────────────────
  const missing = []
  const skipped = []
  let containers = 0
  let mergedForms = 0

  const parsed = []
  const sharedContext = createFlexContext()
  for (const name of current) {
    const code = readFileSync(path.join(assetsDir, name), 'utf8')
    const root = postcss.parse(code, { from: undefined })
    parsed.push({ name, code, root })
    if (code.includes('display:')) mergeFlexContext(sharedContext, buildFlexContext(root))
  }

  for (const { name, code, root } of parsed) {
    const flexContext = mergeFlexContext(buildFlexContext(root), sharedContext)

    // 同一类死选择器也可能出现在别的 CSS 产物里（各自独立生成过历史版本），一并抓出来。
    if (/html\.no-flex-gap\s+html(?![a-z0-9_-])/i.test(code)) mergedForms += 1

    root.walkRules((rule) => {
      if (rule.type !== 'rule') return
      if (!shouldProcess(rule)) return
      const resolved = resolveMainAxisGap(rule, flexContext)
      if (!resolved) return

      if (resolved.skipped) {
        skipped.push({ file: name, selector: rule.selector, reason: resolved.skipped })
        return
      }

      containers += 1
      const expected = buildFallbackSelector(rule.selector, resolved.parts)
      if (!expected) {
        skipped.push({ file: name, selector: rule.selector, reason: 'unsupported-pseudo' })
        containers -= 1
        return
      }
      const allPresent = splitTopLevelCommas(expected)
        .map((part) => part.trim())
        .every((part) => fallbackSelectors.has(part))
      if (!allPresent) {
        missing.push({ file: name, container: rule.selector, expected })
      }
    })
  }

  for (const item of skipped) {
    console.warn(
      `[verify:chrome70:css] 手工关注（插件主动跳过）${item.file} :: ${item.selector} :: ${item.reason}`,
    )
  }

  if (mergedForms > 0) {
    console.warn(
      `[verify:chrome70:css] ⚠ ${mergedForms} 个 CSS 产物里仍有历史形态的 ` +
        '`html.no-flex-gap html …` 规则（已不再由本插件生成，见产物来源）。',
    )
  }

  if (missing.length > 0) {
    console.error(`\n[verify:chrome70:css] ✗ ${missing.length} 条「flex 容器 + gap」没有旧内核兜底：`)
    for (const item of missing.slice(0, 40)) {
      console.error(`  · ${item.file}\n      容器：${item.container}\n      期望：${item.expected}`)
    }
    if (missing.length > 40) console.error(`  … 其余 ${missing.length - 40} 条省略`)
    console.error('\n  说明：这些规则在 Chrome < 84 上 gap 会塌成 0。\n')
    process.exit(1)
  }

  if (containers === 0) {
    fail(
      '产物里一条「flex 容器 + gap」都没找到 —— 这与源码统计（231 条）不符，' +
        '说明判定逻辑或产物形态已经变了，请人工复核。',
    )
  }

  // `no-dvh` 兜底写在组件 scoped 样式里（`Portal-*.css` 等），不在 HTML 内联块里。
  const hasNoDvhRule = parsed.some(({ code }) => /html\.no-dvh\s/.test(code))
  if (!hasNoDvhRule) {
    fail(
      'CSS 产物里没有 `html.no-dvh` 兜底规则 —— ' +
        '`.portal-container` / `.dashboard-layout` / 登录页在 Chrome < 108 上会比可见区高一截。',
    )
  }

  const inlineKb = (inlineCss.length / 1024).toFixed(1)
  console.log(
    `[verify:chrome70:css] ok：${current.length} 个 CSS 产物，` +
      `${containers} 条 flex gap 容器全部配到兜底（内联块 ${fallbackSelectors.size} 条选择器 / ${inlineKb} KB），` +
      `${skipped.length} 条按规则跳过（已在上面逐条列出）。`,
  )
}

main()
