#!/usr/bin/env node
/**
 * R65 视觉验收 fixture（合成数据）：零缺陷看板 + 在制工单查询看板（通用）。
 *
 * 为什么需要它：这两块看板**在 Mock 模式里没有快照数据**
 * （`src/api/mock/handlers/dashboards.ts` 对未补齐的看板故意返回 404/501），
 * 而真实后端需要口令 —— 没有 fixture 就「无从先量后改」，也没法留下可复现的截图证据。
 *
 * 做法（与已入库的 `scripts/start-kbn10-visual-fixture.mjs` 同款）：
 * 起一个只答 `/api/v1/dashboards/{code}/routes[...]` 的 HTTP 服务，
 * 让**非 Mock** 的 dev server / preview 把 `/api` 反代过来。
 *
 * ⚠️ 数据是**脱敏合成**的，只用于几何与视觉验收，不是真实产线数据。
 *
 * 单独启动：
 *   node scripts/acceptance/r65-visual-fixture.mjs                # 127.0.0.1:8099
 *   VITE_DEV_PROXY_TARGET=http://127.0.0.1:8099 npx vite --port 5220 --strictPort
 *
 * 作为模块（验收脚本里直接起，见 `r65-zero-defect-workorder.mjs`）：
 *   import { startR65FixtureServer } from './r65-visual-fixture.mjs'
 *   const server = await startR65FixtureServer(8099)
 *
 * 两个 routeId 的用途：
 *   · `FIXTURE_ZD_SHORT` —— 常规工序名（SPI1_A…）→ 触发「让宽给时段格」规则
 *   · `FIXTURE_ZD_LONG`  —— 超长工序名 → 该规则必须被拒绝（工序名不得被截断）
 */
import { createServer } from 'node:http'

const PORT = Number(process.env.R65_FIXTURE_PORT ?? 8099)

/* ------------------------------------------------------------------ 零缺陷看板 */

/**
 * 时段数：与真实班次一致（10 分钟一格、一个班 ~55 格）。
 * ⚠️ 必须够多（> 可视格数 ~47），否则表格本来就不满宽，「余量并入工序名列」这个场景复现不出来。
 *
 * R68：后端会按「节拍」筛选返回不同粒度的快照（`fetchZeroDefectSnapshot` 会**校验粒度**：
 * 请求 5 分钟但拿到 10 分钟数据 → 503「正在等待原生时段快照」）。所以 fixture 也必须按
 * `?taktMinutes=` 切换粒度，否则复现不出「切 5 分钟后时段列变多」的现场（用户 0930 第三轮报的溢出就发生在那里）。
 */
function buildZdBuckets(stepMinutes) {
  // 一个班 ~9h10m：10 分钟 → 55 格（既有口径）；5 分钟 → 110 格。
  const count = stepMinutes === 5 ? 110 : 55
  return Array.from({ length: count }, (_, index) => {
    const minutes = 13 * 60 + index * stepMinutes
    return {
      startTime: Math.floor(minutes / 60) * 100 + (minutes % 60),
      displayColumn: `${String(Math.floor(minutes / 60) % 24).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`,
    }
  })
}

const zdBuckets = buildZdBuckets(10)

const zdCellsFor = (buckets, maintainAtIndex = 7) => (seed) =>
  buckets.map((bucket, index) => ({
    displayColumn: bucket.displayColumn,
    passNum: Math.max(0, seed + (index % 5) - 2),
    goodQty: Math.max(0, seed + (index % 5) - 2),
    maintainTime: index === maintainAtIndex ? 1 : 0,
  }))

const zdCells = zdCellsFor(zdBuckets)
/**
 * 「节拍达成数」表专用：**一个维护格都不给** ——
 * 这样 R69 门禁就能用一条干净的断言锁死「时段数据格不得按列位整列透明」：
 * 旧实现会把最新时段列（表头最左列）的 8 个格全变成 `threshold-cell-transparent`，数一下就报红。
 */
const zdBeatCells = zdCellsFor(zdBuckets, -1)

/** `long` = 用超长工序名压「工序名称列能不能让宽」的护栏；`stepMinutes` = 快照时段粒度（5/10）。 */
function zeroDefectPayload(long, stepMinutes = 10) {
  const buckets = stepMinutes === 5 ? buildZdBuckets(5) : zdBuckets
  const beatCells = stepMinutes === 5 ? zdCellsFor(buckets, -1) : zdBeatCells
  const detailCells = stepMinutes === 5 ? zdCellsFor(buckets) : zdCells
  const name = long
    ? (prefix, index) => `${prefix}${String(index + 1).padStart(2, '0')}-超长工序名称`
    : (prefix, index) => `${prefix}${index + 1}_A`
  return {
    components: {
      summary: {
        overview: {
          mocode: 'MO-20260930-ZERO-DEFECT',
          sscode: '24S01',
          itemCode: 'ITEM-DEMO-2026-09',
          itemName: '零缺陷看板验收样例',
          totalInput: 1280,
          totalOutput: 1216,
          mustInput: 1320,
          inputGap: -40,
          outputGap: -104,
          standCycleTime: 42,
          cycleTimeSnCount: 2,
          workHours: 10,
          lineUph: 160,
          repairTimelyRate: 96.8,
        },
        hourlyChart: Array.from({ length: 12 }, (_, index) => ({
          bucket: `${String(8 + index).padStart(2, '0')}:00`,
          inputQty: 100 + index * 3,
          outputQty: 96 + index * 3,
        })),
        ttMetrics: {
          thresholds: { upph: 160, min: 24, max: 29, large: 35, maxcount: 2 },
          summary: { avge: '96.8%', sumFty: '99.3%', ngqty: 8, sumok: 1216, lxok: 15, dtmax: '1.2%', cqy: '99.3%', sumdt: 6 },
          timeBuckets: buckets,
          moList: [{ mocode: 'MO-20260930-ZERO-DEFECT', achievementRatePercent: '96.8%' }],
          ttProcesses: Array.from({ length: 8 }, (_, index) => ({
            opcode: name('SPI', index),
            cells: beatCells(26 + index),
          })),
          dtProcesses: Array.from({ length: 6 }, (_, index) => ({
            opcode: name('AOI', index),
            monitorDevice: `AOI-${index + 1}`,
            lossQty: index + 1,
            dtPercent: `${((index + 1) / 10).toFixed(2)}%`,
            cells: detailCells(index % 2),
          })),
          fpyProcesses: Array.from({ length: 6 }, (_, index) => ({
            opcode: name('FPY', index),
            defectQty: index,
            ftyPercent: `${(99.9 - index / 10).toFixed(2)}%`,
            cells: detailCells(index % 3),
          })),
        },
        sourceUpdatedAt: '2026-09-30T02:00:00Z',
      },
    },
  }
}

const zeroDefectRoutes = [
  { routeId: 'FIXTURE_ZD_SHORT', factoryCode: 'LCT_MESSMT', department: '惠州SMT', workshop: '制造六部', process: 'SMT四楼', sscode: '24S01', shiftCode: 'DAY' },
  { routeId: 'FIXTURE_ZD_LONG', factoryCode: 'LCT_MESSMT', department: '惠州SMT', workshop: '制造六部', process: 'SMT四楼', sscode: '24S02', shiftCode: 'DAY' },
]

/* ------------------------------------------------------- 在制工单查询看板（通用） */

/** 12 行，刻意覆盖 生产中 / 预警(48~60h) / 超期(>standardTime) 三档 → 环图三段都有值。 */
const woRows = [
  ['MO-2026-1001', 'REDMI-N13', '22F01', '张三', 'ITEM-A001', 3000, 2500, 2300, 2100, 30, 48],
  ['MO-2026-1002', 'REDMI-N13', '22F02', '李四', 'ITEM-A002', 3000, 2400, 2180, 2000, 52, 60],
  ['MO-2026-1003', 'POCO-X6', '22F03', '王五', 'ITEM-A003', 1800, 1760, 1600, 1500, 64, 60],
  ['MO-2026-1004', 'REDMI-N13', '22F05', '赵六', 'ITEM-A004', 2600, 2320, 2100, 1900, 40, 72],
  ['MO-2026-1005', 'POCO-X6', '22F06', '钱七', 'ITEM-A005', 3000, 2820, 2620, 2400, 58, 72],
  ['MO-2026-1006', 'MI-14C', '23F01', '孙八', 'ITEM-A006', 3200, 3120, 2984, 2800, 46, 72],
  ['MO-2026-1007', 'MI-14C', '23F02', '周九', 'ITEM-A007', 3200, 3300, 3200, 3000, 78, 72],
  ['MO-2026-1008', 'MI-14C', '23F03', '吴十', 'ITEM-A008', 3600, 3700, 3300, 3100, 82, 72],
  ['MO-2026-1009', 'REDMI-N13', '23F05', '郑一', 'ITEM-A009', 3600, 3400, 3200, 3000, 36, 60],
  ['MO-2026-1010', 'REDMI-N13', '23F06', '冯二', 'ITEM-A010', 3600, 3520, 3300, 3100, 54, 60],
  ['MO-2026-1011', 'POCO-X6', '24S02', '陈三', 'ITEM-A011', 4200, 4100, 3900, 3700, 68, 60],
  ['MO-2026-1012', 'POCO-X6', '24S03', '褚四', 'ITEM-A012', 4200, 2600, 2400, 2200, 20, 72],
].map(([mocode, matModel, sscode, username, itemCode, moPlanQty, moInputQty, mesCompleteQty, endQty, elapsedHours, standardTime]) => ({
  mocode,
  matModel,
  sscode,
  username,
  itemCode,
  segCode: 'SMT',
  segName: 'SMT',
  processSection: 'SMT',
  workOrderType: 'normal',
  moStatus: '生产中',
  moPlanQty,
  moInputQty,
  mesCompleteQty,
  outputQty: Math.max(0, mesCompleteQty - 2),
  moUninputQty: moPlanQty - moInputQty,
  wipQty: moInputQty - Math.max(0, mesCompleteQty - 2),
  endQty,
  mdate: '20261010',
  mtime: '080000',
  isProductionOnSun: '1',
  elapsedHours,
  standardTime,
}))

const workOrderPayload = {
  components: {
    workOrderWip: {
      segments: [{ segCode: 'SMT', segName: 'SMT' }],
      rows: woRows,
    },
  },
  sourceUpdatedAt: '2026-09-30T02:00:00Z',
}

const workOrderRoutes = [
  { routeId: 'FIXTURE_WO_1', factoryCode: 'LCT_MESSMT', department: '惠州SMT', workshop: 'SMT', process: 'SMT四楼', sscode: '22F01', shiftCode: 'DAY' },
]

/* ---------------------------------------------------------------------- 服务 */

export function createR65FixtureServer() {
    return createServer((request, response) => {
    const url = new URL(request.url ?? '/', `http://${request.headers.host ?? '127.0.0.1'}`)
    const json = (status, body) => {
      response.writeHead(status, { 'content-type': 'application/json; charset=utf-8' })
      response.end(JSON.stringify(body))
    }
    const dashboardCode = decodeURIComponent(url.pathname.split('/')[4] ?? '')
    if (process.env.R65_FIXTURE_VERBOSE === '1') {
      console.log(`[r65-fixture] ${request.method} ${url.pathname}${url.search}`)
    }

    if (request.method === 'GET' && /\/api\/v1\/dashboards\/[^/]+\/routes$/.test(url.pathname)) {
      if (dashboardCode === 'ZERO_DEFECT') return json(200, zeroDefectRoutes)
      if (dashboardCode === 'WORK_ORDER_WIP_GENERAL') return json(200, workOrderRoutes)
      return json(404, { code: 404, message: `fixture 没有 ${dashboardCode} 的 routes` })
    }

    const snapshot = url.pathname.match(/\/api\/v1\/dashboards\/([^/]+)\/routes\/([^/]+)\/snapshot$/)
    if (request.method === 'GET' && snapshot) {
      const code = decodeURIComponent(snapshot[1])
      const routeId = decodeURIComponent(snapshot[2])
      if (code === 'ZERO_DEFECT') {
        const stepMinutes = url.searchParams.get('taktMinutes') === '5' ? 5 : 10
        return json(200, zeroDefectPayload(routeId.includes('LONG'), stepMinutes))
      }
      if (code === 'WORK_ORDER_WIP_GENERAL') return json(200, workOrderPayload)
      return json(404, { code: 404, message: `fixture 没有 ${code} 的快照` })
    }

    return json(404, { code: 404, message: `fixture 未实现：${url.pathname}` })
  })
}

/** 起一个 fixture 服务并返回 `{ server, port, url }`（端口占用会抛错，便于验收脚本早失败）。 */
export function startR65FixtureServer(port = PORT) {
  const server = createR65FixtureServer()
  return new Promise((resolvePromise, rejectPromise) => {
    server.once('error', rejectPromise)
    server.listen(port, '127.0.0.1', () => {
      resolvePromise({ server, port, url: `http://127.0.0.1:${port}` })
    })
  })
}

if (process.argv[1] && process.argv[1].endsWith('r65-visual-fixture.mjs')) {
  startR65FixtureServer().then(({ url }) => {
    console.log(`[r65-fixture] listening on ${url}`)
  })
}
