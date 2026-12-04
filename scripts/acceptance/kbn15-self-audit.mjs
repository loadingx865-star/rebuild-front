import { createRequire } from 'node:module'

const require = createRequire('/Users/developer/Documents/0客户文档/longqi/soft/realtime-dashboard/package.json')
const { chromium } = require('/Users/developer/Documents/ppt/work/node_modules/playwright')
const exe = '/Users/developer/Library/Caches/ms-playwright/chromium_headless_shell-1217/chrome-headless-shell-mac-arm64/chrome-headless-shell'

const base = process.argv[2] || 'http://127.0.0.1:5199'
const mode = process.argv[3] || '明细版'
const browser = await chromium.launch({ executablePath: exe })
const page = await browser.newPage({ viewport: { width: 2560, height: 1440 } })
await page.goto(`${base}/login`, { waitUntil: 'domcontentloaded' })
await page.evaluate(() => localStorage.setItem('mioc-auth-snapshot', JSON.stringify({ token: 'mock', scopeSelected: true, activeScope: {}, userProfile: { displayName: 'Mock', permissions: [] } })))
await page.goto(`${base}/board-test-status?routeId=hz~23T05&mode=${encodeURIComponent(mode)}`, { waitUntil: 'domcontentloaded' })
await page.waitForTimeout(2600)

const out = await page.evaluate(() => {
  const report = {}

  // 1) 岗位资源超长 → 省略号 + title 悬浮全称
  const modelCell = document.querySelector('.board-test-status-table tbody tr td.model-name')
  if (modelCell) {
    const original = modelCell.textContent
    const longName = '23T05U1_MBT01_超长岗位资源名称_ABCDEFGH'
    modelCell.textContent = longName
    modelCell.setAttribute('title', longName)
    const style = getComputedStyle(modelCell)
    report.modelName = {
      textOverflow: style.textOverflow,
      overflow: style.overflow,
      whiteSpace: style.whiteSpace,
      clientWidth: modelCell.clientWidth,
      scrollWidth: modelCell.scrollWidth,
      title: modelCell.getAttribute('title'),
      nextColumnOverflow: (() => {
        const next = modelCell.nextElementSibling
        if (!next) return null
        return { text: next.textContent.trim(), scrollWidth: next.scrollWidth, clientWidth: next.clientWidth }
      })(),
    }
    modelCell.textContent = original
  }

  // 2) 测试状态 20 格：空在左、最新在右
  const squares = [...document.querySelectorAll('.board-test-status-table tbody tr')][0]
    ?.querySelectorAll('.history-squares .square')
  if (squares && squares.length) {
    const classes = [...squares].map((node) => node.className.replace('square ', ''))
    report.history = {
      count: squares.length,
      firstEmptyIndex: classes.findIndex((name) => name.includes('square-empty')),
      lastEmptyIndex: classes.reduce((acc, name, index) => (name.includes('square-empty') ? index : acc), -1),
      firstFilledIndex: classes.findIndex((name) => !name.includes('square-empty')),
      lastFilledIndex: classes.reduce((acc, name, index) => (!name.includes('square-empty') ? index : acc), -1),
    }
  }

  // 3) 使用率分档类
  report.usageRates = [...document.querySelectorAll('.board-test-status-table tbody tr')]
    .slice(0, 8)
    .map((row) => {
      const cells = [...row.querySelectorAll('td')]
      const rf = cells[9]
      const thimble = cells[10]
      return {
        rf: { text: rf?.textContent.trim(), cls: rf?.className, color: rf ? getComputedStyle(rf).color : null },
        thimble: { text: thimble?.textContent.trim(), cls: thimble?.className, color: thimble ? getComputedStyle(thimble).color : null },
      }
    })

  // 4) 当班人员卡片
  report.staff = [...document.querySelectorAll('.detail-staff-card')].map((card) => {
    const copy = card.querySelector('.detail-staff-copy')
    const photo = card.querySelector('img, .personnel-photo-fallback')
    const rect = (el) => { if (!el) return null; const r = el.getBoundingClientRect(); return { w: Math.round(r.width), h: Math.round(r.height) } }
    return {
      card: rect(card),
      copy: rect(copy),
      photo: rect(photo),
      photoFit: photo ? getComputedStyle(photo).objectFit : null,
      lines: [...copy.children].map((child) => `${child.tagName}:${child.textContent.trim()}`),
      wrapped: [...copy.children].map((child) => child.scrollWidth > child.clientWidth + 1),
    }
  })

  // 5) 良率环：名称与数值都在环内画布上（canvas 尺寸 + 是否存在 figcaption）
  report.gauge = {
    canvas: [...document.querySelectorAll('.yield-gauge-card canvas')].map((node) => {
      const r = node.getBoundingClientRect()
      return { w: Math.round(r.width), h: Math.round(r.height) }
    }),
    figcaptionCount: document.querySelectorAll('.yield-gauge-card figcaption').length,
  }

  // 6) 工单编号两行
  const orderCell = document.querySelector('.detail-orders-body-table tbody tr td.work-order-no')
  if (orderCell) {
    report.workOrder = {
      text: orderCell.textContent.trim(),
      lines: Math.round(orderCell.scrollHeight / Number.parseFloat(getComputedStyle(orderCell).lineHeight)),
      clientWidth: orderCell.clientWidth,
      scrollWidth: orderCell.scrollWidth,
      whiteSpace: getComputedStyle(orderCell).whiteSpace,
    }
  }

  // 7) 文档级横向溢出
  report.docOverflowX = document.documentElement.scrollWidth - document.documentElement.clientWidth
  report.tableWidths = [...document.querySelectorAll('.board-test-status-table')].map((table) => ({
    table: Math.round(table.getBoundingClientRect().width),
    wrapper: Math.round(table.parentElement.getBoundingClientRect().width),
  }))
  return report
})

await browser.close()
console.log(JSON.stringify(out, null, 1))
