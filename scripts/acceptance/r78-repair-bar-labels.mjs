#!/usr/bin/env node
/** SMT 主板维修看板：纵向柱值、大字号和表格普通字重的浏览器验收。 */
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { spawn } from 'node:child_process'
import { resolve } from 'node:path'
import { login, resolveChromium, resolvePlaywright, VIEWPORTS } from './lib.mjs'

const arg = (name, fallback = '') => process.argv.find(value => value.startsWith(`--${name}=`))?.slice(name.length + 3) ?? fallback
const SERVER_MODE = arg('server')
const PORT = Number(arg('port', '5332'))
const BASE = SERVER_MODE ? `http://127.0.0.1:${PORT}` : arg('base', process.env.ACC_BASE ?? 'http://127.0.0.1:5321').replace(/\/$/, '')
const OUT = resolve(arg('out', 'artifacts/r78-repair-bar-labels'))
const TAG = arg('tag', 'run')
const SCOPES = arg('viewports', '2k,fhd').split(',')
const ROUTE = arg('route', '/motherboard-repair?routeId=KBN16_HZ_MD3_TS&base=惠州&department=惠州SMT&workshop=三部SMT贴片车间&customerType=NORMAL')
const REGIONS = ['motherboard-repair-daily-trend', 'motherboard-repair-24h-trend', 'motherboard-repair-8h-trend']
mkdirSync(OUT, { recursive: true })

const HELPERS = `
  const REGIONS = ${JSON.stringify(REGIONS)}
  const collectCharts = () => {
    const app = document.querySelector('#app').__vue_app__
    const out = []
    const seen = new Set()
    const visit = (instance) => {
      if (!instance || seen.has(instance)) return
      seen.add(instance)
      if (instance.exposed && typeof instance.exposed.getInstance === 'function') {
        const chart = instance.exposed.getInstance()
        if (chart) {
          const dom = chart.getDom().closest('[data-visual-region]')
          const region = dom ? dom.getAttribute('data-visual-region') : ''
          if (REGIONS.includes(region)) out.push({ chart, region })
        }
        return
      }
      const walk = (vnode) => {
        if (!vnode) return
        if (Array.isArray(vnode)) return vnode.forEach(walk)
        if (vnode.component) visit(vnode.component)
        if (vnode.suspense) { walk(vnode.suspense.activeBranch); walk(vnode.suspense.ssContent) }
        walk(vnode.children)
      }
      walk(instance.subTree)
    }
    const walkRoot = (vnode) => {
      if (!vnode) return
      if (Array.isArray(vnode)) return vnode.forEach(walkRoot)
      if (vnode.component) visit(vnode.component)
      walkRoot(vnode.children)
    }
    walkRoot(app._instance ? app._instance.subTree : null)
    walkRoot(app._container && app._container._vnode)
    return out
  }
  const findOptionsHolder = () => {
    const app = document.querySelector('#app').__vue_app__
    let found = null
    const seen = new Set()
    const visit = (instance) => {
      if (!instance || seen.has(instance) || found) return
      seen.add(instance)
      const state = instance.setupState
      if (state && state.dailyRepairTrendOption && state.dailyRepairTrendOption.series) { found = state; return }
      const walk = (vnode) => {
        if (!vnode || found) return
        if (Array.isArray(vnode)) return vnode.forEach(walk)
        if (vnode.component) visit(vnode.component)
        if (vnode.suspense) { walk(vnode.suspense.activeBranch); walk(vnode.suspense.ssContent) }
        walk(vnode.children)
      }
      walk(instance.subTree)
    }
    const walkRoot = (vnode) => {
      if (!vnode) return
      if (Array.isArray(vnode)) return vnode.forEach(walkRoot)
      if (vnode.component) visit(vnode.component)
      walkRoot(vnode.children)
    }
    walkRoot(app._instance ? app._instance.subTree : null)
    walkRoot(app._container && app._container._vnode)
    return found
  };
`


const MEASURE = `(() => {
  ${HELPERS}
  return collectCharts().map(({ chart, region }) => {
    const model = chart.getModel()
    const labels = []
    model.getSeries().filter(series => series.subType === 'bar').forEach(series => {
      const data = series.getData()
      for (let index = 0; index < data.count(); index++) {
        const bar = data.getItemGraphicEl(index)
        const text = bar?.getTextContent()
        if (!text || text.ignore) continue
        const rect = text.getBoundingRect().clone()
        const matrix = text.getComputedTransform()
        if (matrix) rect.applyTransform(matrix)
        const shape = data.getItemLayout(index)
        labels.push({ value: series.getRawValue(index), text: String(text.style.text), fontSize: text.style.fontSize,
          rotation: text.rotation, x: rect.x, y: rect.y, w: rect.width, h: rect.height,
          barCenter: shape.x + shape.width / 2, baseline: shape.y })
      }
    })
    const option = chart.getOption()
    return { region, labels, axes: [...option.xAxis, ...option.yAxis].map(axis => axis.axisLabel.fontSize),
      lines: option.series.filter(series => series.type === 'line').map(series => ({ width: series.lineStyle.width, fontSize: series.label.fontSize })),
      bars: option.series.filter(series => series.type === 'bar').map(series => ({ fontSize: series.label.fontSize, rotate: series.label.rotate })) }
  })
})()`

const inject = (dailyGroups, hourlyGroups, axisMax) => `(() => {
  ${HELPERS}
  const holder = findOptionsHolder()
  if (!holder) return { ok: false }
  const rewrite = (option, groups, max) => {
    let i = 0
    const series = option.series.map((item) => (item.type === 'bar' ? { ...item, data: groups[i++] || groups[0] } : item))
    return { ...option, series, yAxis: option.yAxis.map((axis, k) => (k === 0 ? { ...axis, min: 0, max } : axis)) }
  }
  holder.dailyRepairTrendOption = rewrite(holder.dailyRepairTrendOption, ${JSON.stringify(dailyGroups)}, ${axisMax})
  if (holder.hourlyRepairRateOption) holder.hourlyRepairRateOption = rewrite(holder.hourlyRepairRateOption, ${JSON.stringify(hourlyGroups)}, ${axisMax})
  if (holder.hourlyRepair8hOption) holder.hourlyRepair8hOption = rewrite(holder.hourlyRepair8hOption, ${JSON.stringify(hourlyGroups)}, ${axisMax})
  return { ok: true }
})()`


const { chromium } = resolvePlaywright()
if (SERVER_MODE === 'dist' && !existsSync('dist-mock/index.html')) throw new Error('缺少 dist-mock/index.html')
const server = SERVER_MODE === 'dist' ? spawn('node', ['server.cjs'], {
  env: { ...process.env, PORT: String(PORT), DIST_DIR: 'dist-mock', BACKEND_URL: 'http://127.0.0.1:9' }, stdio: 'ignore',
}) : null
const browser = await chromium.launch({ executablePath: resolveChromium() })
const report = []
try {
  if (server) {
    const deadline = Date.now() + 60_000
    while (true) {
      try { if ((await fetch(BASE)).ok) break } catch { /* server starting */ }
      if (Date.now() > deadline) throw new Error('server 启动超时')
      await new Promise(resolve => setTimeout(resolve, 250))
    }
  }
  for (const scope of SCOPES) {
    assert.ok(VIEWPORTS[scope], `未知视口 ${scope}`)
    const context = await browser.newContext({ viewport: VIEWPORTS[scope], deviceScaleFactor: 1 })
    // Mock authentication is local to this browser context.
    if (!process.env.ACC_USER || !process.env.ACC_PASS) await context.addInitScript(() => localStorage.setItem('mioc-auth-snapshot', JSON.stringify({
      token: 'repair-font-mock', tokenExpiresAt: new Date(Date.now() + 86400000).toISOString(), scopeSelected: true,
      activeScope: {}, userProfile: { account: 'repair-font-mock', displayName: 'Mock', allowedScopes: { factories: [], workshops: [], lines: [], shifts: [] } },
    })))
    const page = await context.newPage()
    if (process.env.ACC_USER && process.env.ACC_PASS) await login(page, BASE, process.env.ACC_USER, process.env.ACC_PASS)
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    await page.goto(`${BASE}${ROUTE}`, { waitUntil: 'domcontentloaded' })
    await page.waitForSelector('canvas')
    await page.waitForFunction(() => document.querySelector('.tech-table tbody td'))
    await page.waitForTimeout(1200)
    const tables = await page.locator('.tech-table').evaluateAll(tables => tables.map(table => [...table.querySelectorAll('th, td')].map(cell => ({
      size: parseFloat(getComputedStyle(cell).fontSize), weight: getComputedStyle(cell).fontWeight,
    }))))
    assert.equal(tables.length, 2)
    assert.ok(tables.every(cells => cells.length > 0 && cells.every(cell => cell.size >= 18 && cell.size <= 24 && cell.weight === '400')), '表头、ALL 和普通正文都应使用放大字号与普通字重')
    const scenarios = [
      { name: 'normal' },
      { name: 'short', groups: [[2, 1, 3, 1, 2, 1, 3, 2], [1, 1, 2, 1, 1, 1, 2, 1], [0, 1, 0, 1, 0, 0, 1, 0]], max: 10 },
      { name: 'zero', groups: Array.from({ length: 3 }, () => Array(8).fill(0)), max: 100 },
    ]
    for (const scenario of scenarios) {
      if (arg('scenarios', 'all') !== 'all' && !arg('scenarios').split(',').includes(scenario.name)) continue
      if (scenario.groups) {
        const injected = await page.evaluate(inject(scenario.groups, scenario.groups.slice(0, 2), scenario.max))
        if (!injected.ok) {
          if (SERVER_MODE !== 'dist') throw new Error('缺少开发模式图表状态')
          process.stdout.write(`SKIP ${scope} ${scenario.name}: 生产构建不暴露 setupState\n`)
          continue
        }
        await page.waitForTimeout(700)
      }
      const charts = await page.evaluate(MEASURE)
      assert.equal(charts.length, await page.locator('.section-card[data-surface="analysis"]').count())
      for (const chart of charts) {
        assert.ok(chart.labels.length > 0, `${chart.region} 数值标签完整显示`)
        assert.ok(chart.bars.every(bar => bar.fontSize === 26 && bar.rotate === 90))
        assert.ok(chart.axes.every(size => size >= 20), '坐标轴文字放大')
        assert.ok(chart.lines.every(line => line.width >= 3 && line.fontSize >= 20), '折线加粗与修复率标签放大')
        for (const label of chart.labels) {
          assert.ok(Math.abs(Math.abs(label.rotation) - Math.PI / 2) < 0.01, '实际标签应旋转 90 度')
          assert.ok(Math.abs(label.x + label.w / 2 - label.barCenter) < 2, '标签对应各自柱体')
          assert.ok(label.y + label.h <= label.baseline + 1, '标签不得越过横轴')
        }
        for (let i = 0; i < chart.labels.length; i++) {
          for (let j = i + 1; j < chart.labels.length; j++) {
            const a = chart.labels[i], b = chart.labels[j]
            assert.ok(!(a.x < b.x + b.w - 1 && b.x < a.x + a.w - 1 && a.y < b.y + b.h - 1 && b.y < a.y + a.h - 1), `柱值标签重叠：${a.text}/${b.text}`)
          }
        }
      }
      await page.screenshot({ path: `${OUT}/${TAG}-${scope}-${scenario.name}.png` })
      report.push({ scope, scenario: scenario.name, charts, tables })
      process.stdout.write(`PASS ${scope} ${scenario.name}: 26px 纵向柱值、无重叠、表格普通字重\n`)
    }
    if (arg('mutations', '0') === '1' && scope === SCOPES[0]) {
      for (const type of ['bar', 'line']) {
        await page.evaluate(`(() => {
          ${HELPERS}
          collectCharts().forEach(({chart}) => {
            const option = chart.getOption()
            chart.setOption({series: option.series.map(series => series.type === '${type}'
              ? (series.type === 'bar' ? {...series, label: {...series.label, fontSize: 22}}
                : {...series, lineStyle: {...series.lineStyle, width: 2}}) : series)})
          })
        })()`)
        await page.waitForTimeout(120)
        const broken = await page.evaluate(MEASURE)
        assert.ok(broken.length > 0)
        assert.throws(() => {
          if (type === 'bar') assert.ok(broken.every(chart => chart.bars.every(bar => bar.fontSize === 26)))
          else assert.ok(broken.every(chart => chart.lines.every(line => line.width >= 3)))
        }, undefined, `恢复旧${type}配置应被识别`)
      }
      process.stdout.write('PASS 旧22px柱值和2px折线分别被反向验证捕获\n')
    }
    assert.deepEqual(errors, [])
    await context.close()
  }
} finally {
  await browser.close()
  server?.kill()
  writeFileSync(`${OUT}/report-${TAG}.json`, JSON.stringify(report, null, 2))
}
