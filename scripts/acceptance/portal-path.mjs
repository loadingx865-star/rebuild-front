#!/usr/bin/env node
/**
 * Portal 路径验收（压缩构建 dist + /api 反代 127.0.0.1:8080）。
 *
 * 为什么需要它：直连 URL 覆盖不到 Portal 的筛选级联、记忆与确认流程
 * （docs/issues-20260926.md §5 第 8 条明确要求「走 Portal 交互，非直连 URL」）。
 *
 * 流程：/portal → 展开分类 → 点侧栏看板 → 筛选面板按 DOM 顺序为每个下拉选第一个
 * 非空选项（自动处理级联依赖）→ 点「确认」→ 等内嵌预览渲染 → 采集指标 + 截图。
 *
 * 用法：
 *   ACC_USER=admin ACC_PASS=*** node scripts/acceptance/portal-path.mjs \
 *     --base=http://127.0.0.1:4180 --out=artifacts/portal-acceptance \
 *     [--boards=stencil-status,smt-material-deduction] [--viewports=2k] [--dump-sidebar]
 */

import {
  arg,
  baseUrl,
  collectMetrics,
  ensureDir,
  launch,
  login,
  outDir,
  selectSpecs,
  selectViewports,
  writeReport,
} from './lib.mjs'

const BASE = baseUrl()
const OUT = ensureDir(outDir('portal-acceptance'))
const SETTLE_MS = Number(arg('settle', '2500'))
const BOARD_BUDGET_MS = Number(arg('board-budget', '120000'))
/**
 * `--mock`：对 Mock 构建（`VITE_DATA_SOURCE=mock` 的 dist）跑 Portal 路径。
 * 必需的原因：Mock 的路由由 axios adapter **在浏览器内**应答，不会产生真实 network response，
 * `login()` 里的 `page.waitForResponse` 必然 30s 超时（实测）。Mock 模式改用 localStorage 注入登录态，
 * 与 scripts/acceptance/kbn15-issues.mjs 的 `--mock` 分支同一套做法。
 */
const MOCK = arg('mock', '') === 'true' || process.argv.includes('--mock')

async function dumpSidebar(page) {
  await page.goto(`${BASE}/portal`, { waitUntil: 'domcontentloaded' })
  await page.waitForSelector('.category-btn', { timeout: 30000 })
  const categories = await page.$$eval('.category-btn', (nodes) =>
    nodes.map((node) => node.querySelector('.category-name')?.textContent?.trim() ?? ''),
  )
  const tree = []
  for (const name of categories) {
    const items = await page.evaluate((target) => {
      const section = [...document.querySelectorAll('.category-section')].find(
        (node) => node.querySelector('.category-btn .category-name')?.textContent?.trim() === target,
      )
      const button = section?.querySelector('.category-btn')
      if (button && !button.classList.contains('active')) button.click()
      return null
    }, name)
    void items
    await page.waitForTimeout(200)
    // 只收本分类自己的列表：其它分类展开后也会渲染 .dashboard-list，必须按 section 限定。
    const names = await page.evaluate((target) => {
      const section = [...document.querySelectorAll('.category-section')].find(
        (node) => node.querySelector('.category-btn .category-name')?.textContent?.trim() === target,
      )
      return [...(section?.querySelectorAll('.dashboard-list .dashboard-link .dashboard-name') ?? [])].map(
        (node) => node.textContent?.trim() ?? '',
      )
    }, name)
    const collapsed = await page.evaluate((target) => {
      const section = [...document.querySelectorAll('.category-section')].find(
        (node) => node.querySelector('.category-btn .category-name')?.textContent?.trim() === target,
      )
      const button = section?.querySelector('.category-btn')
      if (button && button.classList.contains('active')) button.click()
    }, name)
    void collapsed
    await page.waitForTimeout(120)
    tree.push({ category: name, items: names })
  }
  return tree
}

/** 筛选面板刚打开时选项往往还在异步加载（真实 routes / 级联），先等首个启用字段有选项。 */
async function waitForFilterOptions(page, timeoutMs = 45000) {
  return page
    .waitForFunction(
      () => {
        // 就绪判据必须落在**控件容器**上，不能要求行里有 input：候选型字段渲染成
        // `div.combobox-input-display`（没有 input），`row.querySelector('input')` 恒为 null，
        // 会就绪判断永远为 false。
        const rows = [...document.querySelectorAll('.filter-panel .scope-row')]
        if (rows.length === 0) return true
        return rows.some((row) => {
          const combos = [...row.querySelectorAll('.combobox, .multi-combobox')]
          const hasEnabledCombo = combos.some((node) => !node.classList.contains('is-disabled'))
          const select = row.querySelector('select.scope-input')
          const hasEnabledSelect = !!select && !select.disabled
          if (!hasEnabledCombo && !hasEnabledSelect) return false
          // optionsLoading 时组件会渲染 .combobox-loading / .multi-combobox__loading
          return !row.querySelector('.combobox-loading, .multi-combobox__loading')
        })
      },
      null,
      { timeout: timeoutMs, polling: 500 },
    )
    .then(() => true)
    .catch(() => false)
}

/**
 * 可点开候选列表的控件种类（都能用「点开下拉 → 点选项」填值）。
 * `display` = `div#filter-field-KEY.combobox-input-display`（不可输入展示层，不弹软键盘）。
 */
const OPTION_PICKER_KINDS = new Set(['display', 'combobox', 'multi'])

/**
 * 在浏览器里按行读筛选字段，返回可序列化数据（kind / id / value / disabled）。
 *
 * kind 分流的原因：候选型字段渲染成 `div.combobox-input-display`，**没有 input**，
 * `input#filter-field-KEY` 只存在于可输入字段上。id 若只取 `select?.id || input?.id`，
 * display 字段会取到空串被 `continue` 跳过 → 必填项填不满 → 确认按钮 disabled → 看板不渲染。
 * 同理 value 也要读展示层 span 文本，否则每次轮询都把它当成空字段重复挑选。
 *
 * kind：
 *   `display`  候选型展示层 `div.combobox-input-display`（不弹键盘）
 *   `combobox` 仍可输入的 Combobox（searchable / allowInput）
 *   `multi`    MultiCombobox（含 filterable 的 input 变体）
 *   `select`   原生 `select.scope-input`
 *   `input`    真实文本 / 数字 / 日期 input
 *   `checkbox` 勾选开关
 */
function readFieldRowsInPage() {
  const text = (node) => (node?.textContent ?? '').replace(/\s+/g, ' ').trim()
  return [...document.querySelectorAll('.filter-panel .scope-row')].map((row) => {
    const combo = row.querySelector('.combobox')
    const multi = row.querySelector('.multi-combobox')
    const select = row.querySelector('select.scope-input')
    const input = row.querySelector('input')
    // 展示层（Combobox.vue `useScrollDisplay` 分支）：span 文本既是提示也是当前值，
    // 靠容器上的 `is-placeholder` 分流；`title` 放的是当前值，不能当提示读。
    const display = row.querySelector('.combobox-input-display')
    const displayText = text(display?.querySelector('.combobox-input-display-text'))
    const isDisplayPlaceholder = !!display?.classList.contains('is-placeholder')
    const multiValue = multi?.querySelector('.multi-combobox__value')
    const isMultiPlaceholder = !!multiValue?.classList.contains('is-placeholder')
    const multiText = text(multiValue)

    let kind = 'input'
    if (display) kind = 'display'
    else if (multi) kind = 'multi'
    else if (combo) kind = 'combobox'
    else if (select) kind = 'select'
    else if (input?.type === 'checkbox') kind = 'checkbox'

    let value = ''
    if (kind === 'display') value = isDisplayPlaceholder ? '' : displayText
    else if (kind === 'multi') {
      // filterable 变体（`searchable` 的多选）没有 `.multi-combobox__value` span，
      // 已选值在 `input.multi-combobox__input` 上（`inputDisplayValue`）。
      if (multiValue) value = isMultiPlaceholder ? '' : multiText
      else if (input) value = (input.value ?? '').trim()
    } else if (kind === 'select') value = (select?.value ?? '').trim()
    else if (input) value = (input.value ?? '').trim()

    return {
      // `display?.id` 兜底是本次修复的关键：展示层没有 input。
      id: select?.id || input?.id || display?.id || '',
      kind,
      value,
      disabled:
        !!combo?.classList.contains('is-disabled') ||
        !!multi?.classList.contains('is-disabled') ||
        !!select?.disabled ||
        !!input?.disabled,
      label: text(row.querySelector('.scope-label')).slice(0, 30),
    }
  })
}

async function emptyFieldTargets(page, skip = []) {
  const rows = await page.evaluate(readFieldRowsInPage)
  const out = []
  for (const row of rows) {
    if (row.disabled) continue
    if (!row.id || skip.includes(row.id)) continue
    // 已有值（含 display 型的当前值）不再重挑，避免每轮把同一个字段再点一遍。
    if (row.value) continue
    // 真实文本框 / 只读展示 / 勾选开关没有候选可点：不进目标列表，免得白等 300ms/个
    // 把预算耗光。
    if (!OPTION_PICKER_KINDS.has(row.kind) && row.kind !== 'select') continue
    out.push({ id: row.id, kind: row.kind, label: row.label })
  }
  return out
}

/** 选一个字段的第一个非空选项；返回最终值（无选项/失败返回 null）。 */
async function pickFirstOption(page, target) {
  const row = page.locator('.filter-panel .scope-row').filter({ has: page.locator(`#${CSS_ESCAPE(target.id)}`) }).first()
  if ((await row.count()) === 0) return null
  if (target.kind === 'select') {
    return page
      .evaluate((id) => {
        const select = document.getElementById(id)
        if (!select) return null
        const option = [...select.options].find((item) => item.value && item.value.trim())
        if (!option) return null
        select.value = option.value
        select.dispatchEvent(new Event('change', { bubbles: true }))
        return option.value
      }, target.id)
      .catch(() => null)
  }
  // 真实文本框没有候选列表可点，无法在此处填值。
  if (target.kind === 'input') return null
  const isMulti = target.kind === 'multi'
  const optionSelector = isMulti ? '.multi-combobox__option' : '.combobox-option'
  // display 型没有 input，但展示层 div 自带 `.combobox-input` 类，点它同样能开下拉（handleDisplayClick）。
  const controlSelector = isMulti ? '.multi-combobox__control' : '.combobox-input, .combobox-caret'
  await row.locator(controlSelector).first().click({ timeout: 6000 }).catch(() => {})
  const option = row.locator(optionSelector).first()
  const appeared = await option
    .waitFor({ state: 'visible', timeout: 4500 })
    .then(() => true)
    .catch(() => false)
  if (!appeared) {
    await page.keyboard.press('Escape').catch(() => {})
    return null
  }
  const text = ((await option.textContent()) ?? '').trim()
  await option.click({ timeout: 6000 }).catch(() => {})
  if (isMulti) {
    await page.keyboard.press('Escape').catch(() => {})
    await page.locator('.filter-panel .panel-heading').click({ timeout: 5000 }).catch(() => {})
  }
  await page.waitForTimeout(350)
  return text || '(option)'
}

function CSS_ESCAPE(value) {
  // 字段 id 形如 filter-field-accountSet，不含 CSS 特殊字符；保险起见统一转义。
  return String(value).replace(/[^a-zA-Z0-9_-]/g, (char) => `\\${char}`)
}

/** 按 DOM 顺序为每个空字段选第一个选项；级联会重新启用下游字段，故循环多轮。
 *  `deadlineAt` 是硬时限：选项永远出不来的字段（后端 503 未回、字段无候选）会吃满预算，
 *  必须在循环内部就跳出，否则单个看板能把整轮验收拖成几十分钟。 */
async function fillFilterPanel(page, rounds = 4, deadlineAt = Infinity) {
  const chosen = []
  for (let round = 0; round < rounds; round += 1) {
    if (Date.now() > deadlineAt) break
    const skip = []
    let progressed = false
    for (let pass = 0; pass < 3; pass += 1) {
      if (Date.now() > deadlineAt) break
      const targets = await emptyFieldTargets(page, skip)
      if (targets.length === 0) break
      let passProgressed = false
      for (const target of targets) {
        if (Date.now() > deadlineAt) break
        const value = await pickFirstOption(page, target)
        if (value) {
          chosen.push({ field: target.id, label: target.label, kind: target.kind, value })
          passProgressed = true
          progressed = true
        } else if (OPTION_PICKER_KINDS.has(target.kind)) {
          skip.push(target.id)
        }
        await page.waitForTimeout(300)
      }
      if (!passProgressed) break
    }
    if (!progressed) break
  }
  return chosen
}

async function runBoard(page, state, spec, viewport) {
  const dialogsStart = state.dialogs.length
  const apiStart = state.apiErrors.length
  const consoleStart = state.consoleErrors.length
  const startedAt = Date.now()
  const budgetExceeded = () => Date.now() - startedAt > BOARD_BUDGET_MS
  await page.setViewportSize({ width: viewport.width, height: viewport.height })
  await page.goto(`${BASE}/portal`, { waitUntil: 'domcontentloaded' })
  await page.waitForSelector('.category-btn', { timeout: 30000 })

  const clicked = await page.evaluate((name) => {
    const categories = [...document.querySelectorAll('.category-btn')]
    for (const category of categories) {
      const hasTarget = [...document.querySelectorAll('.dashboard-list .dashboard-link')].some(
        (link) => link.querySelector('.dashboard-name')?.textContent?.trim() === name,
      )
      if (hasTarget) return true
    }
    return false
  }, spec.portalName)

  // 逐个分类展开后找到目标看板并点击
  const categories = await page.$$eval('.category-btn', (nodes) =>
    nodes.map((node) => node.querySelector('.category-name')?.textContent?.trim() ?? ''),
  )
  let selected = false
  for (const category of categories) {
    await page.evaluate((target) => {
      const button = [...document.querySelectorAll('.category-btn')].find(
        (node) => node.querySelector('.category-name')?.textContent?.trim() === target,
      )
      if (button && !button.classList.contains('active')) button.click()
    }, category)
    await page.waitForTimeout(150)
    selected = await page.evaluate((name) => {
      const link = [...document.querySelectorAll('.dashboard-list .dashboard-link')].find(
        (node) => node.querySelector('.dashboard-name')?.textContent?.trim() === name,
      )
      if (!link) return false
      link.click()
      return true
    }, spec.portalName)
    if (selected) break
  }

  let filterValues = []
  let panelSeen = false
  let optionsSeen = false
  let overBudget = false
  if (selected) {
    panelSeen = await page
      .waitForSelector('.filter-panel .scope-row', { timeout: 20000 })
      .then(() => true)
      .catch(() => false)
    if (panelSeen) {
      optionsSeen = await waitForFilterOptions(page, 15000)
      filterValues = await fillFilterPanel(page, 4, startedAt + BOARD_BUDGET_MS * 0.6)
      if (budgetExceeded()) overBudget = true
      // 确认按钮在选项加载中 / 必填未选时是 disabled，点不动；等它可用再点（带硬时限）。
      await page
        .waitForFunction(
          () => {
            const button = document.querySelector('.filter-panel .panel-footer .btn-primary')
            return !!button && !button.disabled
          },
          null,
          { timeout: 10000, polling: 500 },
        )
        .catch(() => {})
      await page.click('.filter-panel .panel-footer .btn-primary', { timeout: 8000 }).catch(() => {})
    }
  }

  await page
    .waitForFunction(
      () => !!document.querySelector('.portal-dashboard-container .tech-dashboard') || !!document.querySelector('.dashboard-error'),
      null,
      { timeout: Math.max(8000, BOARD_BUDGET_MS - (Date.now() - startedAt)), },
    )
    .catch(() => {})
  await page.waitForTimeout(SETTLE_MS)
  const metrics = await collectMetrics(page, '.portal-dashboard-container')
  // Portal 确认后会把确认过的 query 写进 sessionStorage；用它生成该看板的权威直连 URL。
  const session = await page
    .evaluate(() => {
      const raw = sessionStorage.getItem('realtime-dashboard.portal-preview-session')
      if (!raw) return null
      try {
        return JSON.parse(raw)
      } catch {
        return null
      }
    })
    .catch(() => null)
  // ⚠️ sessionStorage 里的预览会话是**跨看板持久**的：某个看板确认失败时，它仍保留着
  // **上一个成功看板**的 query。若不校验归属，就会把「扣料的 query」当成「中控的权威 query」写进
  // direct-urls.json（本轮真实踩到：14/18 个看板被污染）。所以必须同时满足：
  //   ① 会话归属看板 === 当前看板；② 当前看板确实渲染出内容（data/empty）。
  const sessionDashboardCode = session?.confirmedDashboardCode ?? null
  const sessionBelongsToBoard = !!sessionDashboardCode && sessionDashboardCode === spec.portalCode
  const renderedOk = metrics.root && !(metrics.failureMarkers ?? []).length
  const confirmedQuery = sessionBelongsToBoard && renderedOk ? session.confirmedPreviewQuery ?? null : null
  const directUrl = confirmedQuery ? `${spec.path}?${new URLSearchParams(confirmedQuery).toString()}` : null
  const screenshot = `${OUT}/${spec.id}-${viewport.name}.png`
  await page.screenshot({ path: screenshot, fullPage: false }).catch(() => {})
  return {
    id: spec.id,
    reviewed: !!spec.reviewed,
    viewport: viewport.name,
    portalName: spec.portalName,
    sidebarFound: clicked,
    selected,
    panelSeen,
    optionsSeen,
    overBudget,
    sessionDashboardCode,
    sessionBelongsToBoard,
    filterValues,
    confirmedQuery,
    directUrl,
    metrics,
    dialogs: state.dialogs.slice(dialogsStart).slice(0, 6),
    apiErrors: state.apiErrors.slice(apiStart).slice(0, 12),
    consoleErrors: state.consoleErrors.slice(consoleStart).slice(0, 12),
    screenshot,
  }
}

function isUsable(result) {
  return result.metrics.root && !result.metrics.errorText && result.metrics.textLength > 400
}

async function main() {
  const account = process.env.ACC_USER ?? 'admin'
  const password = process.env.ACC_PASS
  if (!MOCK && !password) throw new Error('ACC_PASS 未设置（口令只从环境变量读取）')
  const { browser, page, state } = await launch()
  let token = 'mock-token'
  let loginStatus = 200
  let displayName = 'Mock'
  if (MOCK) {
    await page.goto(`${BASE}/login`, { waitUntil: 'domcontentloaded' })
    await page.evaluate(() => window.localStorage.setItem('mioc-auth-snapshot', JSON.stringify({
      token: 'mock-token', scopeSelected: true, activeScope: {}, userProfile: { displayName: 'Mock', permissions: [] },
    })))
  } else {
    const session = await login(page, BASE, account, password ?? '')
    token = session.token
    loginStatus = session.loginStatus
    displayName = session.displayName
  }
  const specs = selectSpecs()
  const viewports = selectViewports()

  if (process.argv.includes('--dump-sidebar')) {
    const tree = await dumpSidebar(page)
    writeReport(OUT, 'sidebar.json', { base: BASE, tokenLength: token.length, tree })
    console.log(JSON.stringify(tree, null, 2))
    await browser.close()
    return
  }

  const results = []
  const retries = Number(arg('retries', '0'))
  const retryWaitMs = Number(arg('retry-wait', '6000'))
  for (const viewport of viewports) {
    for (const spec of specs) {
      let result = null
      const boardStartedAt = Date.now()
      for (let attempt = 0; attempt <= retries; attempt += 1) {
        result = await runBoard(page, state, spec, viewport)
        const warming = result.apiErrors.some((item) => item.status === 503 || item.status === 429)
        if (isUsable(result) && !warming) break
        if (attempt === retries) break
        // 重试也要受总时限约束，避免个别看板占满整轮验收时间。
        if (Date.now() - boardStartedAt > BOARD_BUDGET_MS) break
        await page.waitForTimeout(retryWaitMs)
      }
      result.elapsedMs = Date.now() - boardStartedAt
      result.budgetExceeded = result.overBudget || result.elapsedMs > BOARD_BUDGET_MS
      results.push(result)
      const flag = isUsable(result) ? 'OK ' : 'BAD'
      console.log(
        `${flag} ${result.id.padEnd(26)} ${viewport.name.padEnd(5)} ${String(Math.round(result.elapsedMs / 1000)).padStart(4)}s panel=${String(result.panelSeen).padEnd(5)} options=${String(result.optionsSeen).padEnd(5)} fields=${String(result.filterValues.length).padEnd(3)} text=${String(result.metrics.textLength).padEnd(6)} canvas=${String(result.metrics.canvases).padEnd(3)} ${result.dialogs.length ? 'DIALOG=' + result.dialogs[0].slice(0, 40) : ''}`,
      )
    }
  }

  writeReport(OUT, 'report.json', {
    generatedAt: new Date().toISOString(),
    mode: 'portal',
    base: BASE,
    loginStatus,
    displayName,
    results,
  })
  // 供直连验收复用的「看板 → 权威 query」映射（只收录归属正确且确实渲染成功的）
  writeReport(OUT, 'direct-urls.json', {
    generatedAt: new Date().toISOString(),
    base: BASE,
    note: '只收录 sessionHTML 归属当前看板且渲染成功的 query；失败的看板不写（避免跨看板污染）',
    urls: Object.fromEntries(results.filter((item) => item.directUrl).map((item) => [item.id, item.directUrl])),
    rejected: results
      .filter((item) => !item.directUrl)
      .map((item) => ({ id: item.id, sessionDashboardCode: item.sessionDashboardCode, reason: item.stateReason })),
  })
  await browser.close()
  console.log(`\n报告：${OUT}/report.json`)
  const bad = results.filter((item) => !isUsable(item))
  console.log(
    `总计 ${results.length} 次采集，异常 ${bad.length} 次` +
      (bad.length ? `：${bad.map((item) => `${item.id}/${item.viewport}`).join(', ')}` : ''),
  )
  // 有异常必须非 0 退出：此前本脚本「报异常但 exit 0」，在 CI/编排里会被读成绿灯
  // （2026-09-28 实测：KBN-04 在 Mock 下被 canConfirmKbn04Filters 拦下、metrics.root=false，
  //  脚本却返回 0）。与兄弟脚本（kbn15-issues / reviewed-closure / board-dom-parity）保持一致。
  if (bad.length) process.exitCode = 1
}

main().catch((error) => {
  console.error('Portal 路径验收失败：', error)
  process.exitCode = 1
})
