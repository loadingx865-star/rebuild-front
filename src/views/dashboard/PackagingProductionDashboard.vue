<script setup lang="ts">
/**
 * 中控看板-HMI
 *
 * 客户确认的固定版式：四楼贴片生产达成看板。
 * API 模式走 KBN-03 示例客户定制路由；Mock 模式保留 WebSocket 订阅。
 */
import { computed, nextTick, onMounted, onUnmounted, ref, useTemplateRef, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import type { ECharts, EChartsOptionType } from '@/plugins/echarts'
import BaseChart from '@/components/chart/BaseChart.vue'
import ScreenPixelTableLines from '@/components/chart/ScreenPixelTableLines.vue'
import TechHeader from '@/components/common/TechHeader.vue'
/* R61：字族的唯一来源（与「通用-中控」共用；新增文件，不在已过审闭包内）。 */
import { CHART_FONT_FAMILY } from '@/chart/chartTypography'
/*
 * R62：跳转消歧。两条依赖：
 *   · `fetchKbn01Routes` —— **真实**的 KBN-01 路由目录（带缓存与 inflight 去重），挂载时预热；
 *   · `centralLineBoardJump` —— 候选生成 + 消歧预检的共用实现（与「通用-中控」同一份）。
 */
import { fetchKbn01Routes } from '@/api/kbn01'
import type { Kbn01RouteOption } from '@/types/kbn01'
import { bindLineChartNavigation } from '@/utils/lineChartNavigation'
import {
  buildLineBoardCandidates,
  buildLineBoardSourceQuery,
  pickResolvedLineBoardQuery,
  resolveCentralLineProcessSection,
  resolveLineBoardTargetWorkshop,
  type LineBoardJumpQuery,
  type LineBoardOrgVariant,
} from '@/utils/centralLineBoardJump'
import DashboardSnapshotStatusBanner from '@/components/dashboard/DashboardSnapshotStatusBanner.vue'
import DashboardHeaderChrome from '@/components/dashboard/DashboardHeaderChrome.vue'
import { globalWSManager } from '@/websocket/globalManager'
import { isDashboardApiMode } from '@/api/dashboardMode'
import { fetchPackagingProductionSnapshot } from '@/api/legacyDashboardSnapshots'
import { useDashboardSnapshot } from '@/hooks/useDashboardSnapshot'
import { useDashboardSnapshotDisplay } from '@/composables/useDashboardSnapshotDisplay'
import { buildDashboardQuery } from '@/api/dashboardQuery'
import { applyDashboardSourceUpdatedAt, useDashboardHeaderChrome } from '@/composables/useDashboardHeaderChrome'
import { resolveValueAxisMaximum } from '@/chart/dashboardTheme'
import { accountSetLabelFromFactoryCode, displayKbn01BigLine } from '@/api/smtPortalFilters'
import { SMT_PROCESS_BACKEND_ROUTE_MAP } from '@/config/smtProduction'
import { resolveDashboardContext } from '@/config/smtLayoutProfiles'
import {
  getCentralControlDiscoveredWorkshops,
  normalizeCentralControlQuery,
  resolveCentralControlBigsscode,
} from '@/api/kbn03CentralControlPortalFilters'
import { fetchCentralControlWorkshops } from '@/api/kbn03CentralControlDiscovery'
/* R67（第 8 条）：看板内标题 = 车间筛选值原样（与「通用-中控」共用一份实现）。 */
import { resolveCentralControlBoardTitle } from '@/utils/centralBoardTitle'
/* R67（第 9 条）/ R68（#2）：柱色分档 = 图上「实际 vs 累计目标」，与右上角图例同口径。 */
import { resolveBarAchievementRate, resolveBarToneForRow } from '@/chart/centralBarTone'
/* R68（需求 3）：项目参数信息自动缓慢向下滚动 + 悬浮暂停。 */
import { useAutoScrollTable } from '@/composables/useAutoScrollTable'

const props = withDefaults(
  defineProps<{
    previewQuery?: Record<string, string>
  }>(),
  {
    previewQuery: () => ({}),
  },
)

interface WorkshopSummary {
  target: number
  actual: number
}

interface AchievementRow {
  lineCode: string
  target: number
  actual: number
  rate: number
}

interface ProjectParam {
  project: string
  lineCount: number
  uph: number
}

const boardColors = {
  axis: '#ffffff',
  text: '#ffffff',
  muted: '#d6d9e4',
  target: '#ffffff',
  actual: '#6fd3ad',
  // R55：达成率分档必须与屏内图例（legend-warning / legend-danger）同色，
  // 否则柱色与图例对不上（旧值 warning 是橙色、danger 是暗红，都与图例不一致）。
  warning: '#f1cf51',
  danger: '#fa8689',
  summaryTarget: '#73c7e3',
  summaryActual: '#70d2ad',
  grid: 'rgba(255, 255, 255, 0.1)',
  tooltipBg: 'rgba(34, 43, 70, 0.98)',
  tooltipBorder: 'rgba(255, 255, 255, 0.45)',
} as const

const CHART_BRIGHT_TEXT = '#eef7ff'
/*
 * R61（0928 第 2 / 7 条口径收口）：字族不再在本文件重复定义，改从
 * `src/chart/chartTypography.ts` 取（与「通用-中控」同一份）。
 * 该模块是新增文件、只被两块中控看板 import —— 已过审闭包零改动。
 *
 * ⚠️ 本看板**未**做「图内所有文字统一到同一字号」：0928 用户只对 HMI 提了「左上角汇总图横坐标字体放大」，
 * 而「各个图或表内的字体要统一」属「通用-中控」那份清单。
 *
 * R67（0929）修正了本段的两条旧结论（均已不再成立）：
 *   · 汇总图横坐标不再有自己的常量 —— 三张图的 x 轴统一成一个（第 3 / 5 条）；
 *   · 项目参数表的 27 / 22 / 21 三档不再是「保持不动」—— 需求 4 要求**主体与表头一致**，
 *     列头行 22 → 21；表名行（27，分区标题）与正文（21）不动。
 */
/*
 * R67（0929「中控看板-HMI」第 3 / 5 条）：**三张图的 x 轴标签统一到「项目参数信息主体」字号**。
 *
 * 用户口径：
 *   ③ 「各线体累计实时达成情况柱状图 x 轴线体与下方项目名字体大小与项目参数信息主体字体大小一致」
 *   ⑤ 「各图的横坐标上的字体过小」
 * 取值来源：`--cc-font-body`（21px）= 项目参数信息正文 —— 下一行 `CHART_BODY_FONT_SIZE` 说明为什么
 * 是 21 而不是 HMI 侧原来那三档（15 / 18 / 14）。
 *
 * ⚠️ 改前这里是**两个**常量（线体图 15 / 汇总图 18），正是第 ⑤ 条「各图大小不一」的成因；
 *    现在合并成一个，不要再按图拆开（R64 合并过「线体号 / 机型」两档，同一条道理）。
 *
 * R68（HMI #4）：**纵轴刻度也从 14 → 21**（= `--cc-font-body`）。
 *    用户口径：「当前年间汇总情况和各线体累计实时达成情况**字体与项目参数信息字体大小样式一致**」，
 *    而改前纵轴 14 / tooltip 12 均小于项目参数信息的 21 —— R67 只改了横轴，本轮补齐纵轴、tooltip 与值标签。
 */
const CHART_X_AXIS_FONT_SIZE = 21
const CHART_Y_AXIS_FONT_SIZE = 21
/**
 * 看板「主体内容」字号（= `--cc-font-body`）：项目参数信息正文、以及第 3 条要求对齐的柱状图 x 轴标签。
 *
 * ⚠️ 与 `src/styles/tech-theme.css` 的同名令牌同值。这里不读 CSS 变量：一是 ECharts 只吃数值，
 *    二是验收脚本按布局像素断言，读了反而多一层不确定。两处同时改的道理写在该令牌的注释里。
 */
const CHART_BODY_FONT_SIZE = CHART_X_AXIS_FONT_SIZE
/**
 * 坐标轴线的统一线宽（R67 第 2 条「柱状图 x 轴与 y 轴坐标线样式统一」）。
 *
 * 改前 x 轴写 `width: 1.2`、y 轴**不写 width**（取 ECharts 默认 1）—— 同屏两条轴线粗细不一，
 * 放大看就是「x 轴比 y 轴粗一点」。R67 把它收口成这一个常量，两个轴、两张图共用。
 *
 * R76（需求 2）：取值由 **1.2 → 1**。用户本轮要求「表的边框、图的 Y 轴、图的 X 轴一样的样式」，
 * 而表格边框是 CSS `border` —— **CSS 边框只能落到整数像素**（实测：`border: 1.2px` 在 Chrome 里
 * `getComputedStyle` 与占用宽度都回到 1px）。既然表侧只能是 1，坐标轴就必须降到 1
 * 才能让这三条线在源码与像素两个层面**都**是同一条：`1px solid #ffffff`。
 * ⚠️ 不再改回非整数值：那会让「表 = x 轴 = y 轴」这条断言在浏览器里永远无法成立。
 * ⚠️ CSS 侧的同名令牌是 `.fixed-hmi-board` 里的 `--cc-axis-line-width` / `--cc-axis-line-color`，
 *    两处必须同时改。
 */
const CHART_AXIS_LINE_WIDTH = 1
/** X/Y 轴共用纯白实线；显式锁定不透明度，保持颜色、粗细和亮度一致。 */
const CHART_AXIS_LINE_STYLE = {
  color: boardColors.axis,
  width: CHART_AXIS_LINE_WIDTH,
  opacity: 1,
  type: 'solid' as const,
}
const projectTableShellRef = ref<HTMLElement | null>(null)
const projectTableLinesReady = ref(false)
/**
 * R76：纵轴刻度间隔下限 = 1 —— **退化数据不再出现小数刻度**。
 *
 * 真实后端实测（`3号楼四楼生产达成看板（贴片）`，下半区 34S06~34S10 全为空）：
 * `resolveValueAxisMaximum([])` → `max = 1`，而 `.splitNumber = 5` → ECharts 给出 `0 / 0.2 / 0.4 / 0.6 / 0.8 / 1`
 * —— 对「全部为 0」的一块区域，小数刻度既读不出信息，还会把纵轴标签块宽得离谱（`0.2` 30.7px）。
 * 加 `minInterval: 1` 后刻度退成 `0 / 1`（两张线体图各自的标签也回到正常宽度）。
 * ⚠️ 两图 Y 轴对齐**不依赖**这条（已改为渲染后实测，见 `syncLineAxisAlignment`）；
 *    但请保留：没有它，空区会显示一串没意义的小数刻度。
 * ⚠️ 三张图都加（左上角汇总图在退化量级下同样会出 `0.25/0.5/0.75` 这种四段小数）。
 */
const Y_AXIS_MIN_INTERVAL = 1
/**
 * R68（HMI #1 / #4）：值标签统一到「柱外上方 + 亮白 + 21px」。
 *
 * 历史两组取值均已被本条需求作废（保留说明以防后人改回去）：
 *   · R48 / R51-③：柱内数值「颜色由亮白改深灰 `#3a3f45` + 字号放大 2 档」——
 *     那是为「标签在柱内」选的对比度方案；现在标签在柱体外，深灰在黑底上读不出来，
 *     改回亮白（原型 `central-hmi.jpg` 的汇总柱内数字本来就是白色）。
 *   · R58-②：线体柱 17→19 / 汇总柱 18→20——本轮统一到 `--cc-font-body`（21），不再分两档。
 */
const VALUE_LABEL_COLOR = '#ffffff'
/** R68：值标签图层的 series 名（验收脚本与单测据此拾取；不参与 HTML 图例）。 */
const VALUE_LABEL_SERIES_NAME = '值标签'
/** 柱状图 X 轴下方的机型副标题（R50 / R56）。
 *
 * R64（2026-09-29 用户口径）：「X 轴项目名字体与线体一致大小」。
 * 改前是**两档**（线体号 `code` 15px、机型 `model` 13px），现在两行字号**同一来源**。
 * ⚠️ 不要再拆回两个常量 —— 拆开正是这条需求产生的原因。
 * 颜色仍然两档（在产 `CHART_X_AXIS_MODEL_COLOR` / 未生产 `CHART_X_AXIS_IDLE_COLOR`），用户没要求改颜色。
 */
const CHART_X_AXIS_MODEL_COLOR = '#bcd3e8'
const CHART_X_AXIS_IDLE_COLOR = '#9aa6bb'
const IDLE_LINE_MODEL_LABEL = '未生产'
/**
 * 坐标轴末端的箭头大小。
 *
 * R52 原口径：「横纵轴箭头统一大小，并放大到与**纵轴刻度字号**等高」——当时纵轴是 14px。
 * R68 把纵轴字号提到 21 后**不再跟随**：箭头是**图形标记不是文字**，用户本轮的诉求是「字体一致」；
 * 跟随会把它一并放大到 21（一个可见的图形改动），而 R52 的本意是「不要太小」。
 * 保留 14 也与现状一致：R67 已把 x 轴标签提到 21，而 x 轴箭头一直是 14。
 * 如果产品要「箭头也等比放大」，只改这一个常量即可。
 */
const CHART_AXIS_ARROW_SIZE: [number, number] = [14, 14]
/** R51-①：左上角汇总柱宽放大一倍（92 → 184）。 */
const SUMMARY_BAR_WIDTH = 184
const LINE_BAR_WIDTH = 80
/**
 * R49 / R58-②：「累计目标」表示线加粗（3 → 6 → 12，再翻一倍）；
 * 宽度不用常量，取「各线体累计实时达成情况」两图柱子的 `barWidth`（`LINE_BAR_WIDTH`），保证与柱等宽。
 *
 * R61（0928「中控看板-HMI」第 1 条「累计目标杠太粗了」）：**高度 12 → 6**。
 * 宽度**保持**与柱等宽（`symbolSize: [barWidth, TARGET_MARKER_HEIGHT]`）—— 不能动：
 * 「与柱等宽」是 R49 / R59 两轮用户过审的契约（见 `docs/central-target-marker-width-20260928.md`），
 * 而「粗」在这个图形里对应的是高度，所以只压高度就能同时满足两轮要求。
 * 如 6px 仍偏粗，只需改这一个常量（已备 8px 与 6px 两版 2K 截图供比选）。
 */
const TARGET_MARKER_HEIGHT = 6
/**
 * R50 / R56：X 轴类目改成「线体编号 + 机型」两行，底部留白要能容纳第二行，
 * 否则机型行会被裁掉（原 38px 只够一行）。
 *
 * R67（x 轴字号 15 → 21）：56 → **49**。
 *
 * ⚠️ 这个数是**算出来的，不是拍的**：右下方那个面板里的「注：数据为开班截至…」
 *    靠 R53-②/R63 逐像素调到与**本图的横轴线**同线（实测 `noteAxisDelta = -4px`，验收容忍 ±6px）。
 *    而 `containLabel: true` 下，ECharts 会把轴线画在「grid 框底 − 标签块高」处：
 *
 *        轴线 y = 容器底 − `grid.bottom` − 标签块高
 *
 *    即 `grid.bottom` **和**标签块高都会平移轴线。字号 15 → 21 让标签块高从 52 → 59（+7），
 *    所以必须把 `grid.bottom` 同时减 7（56 → 49）才能把轴线钉回原位。
 *    （实测：只改字号不改此值时，2K 下轴线从 1335 跑到 1328，注释−轴线差从 −4 变 −11，超出容忍 11 > 6。）
 *
 * ⚠️ 反过来，**不要**为了把标签写得更大而改这里的值：那会连带把注释与轴线拆开。
 * ⚠️ 标签块高与数据无关（只跟字号/行高/margin 有关），所以四档视口下这个补偿是同一个数。
 */
const LINE_CHART_GRID_BOTTOM = 49
/** 双击柱子跳转的示例客户线体看板（路由 /line-body）；制程段/工段按当前中控车间推导（见 boardProcessSection）。 */
const LINE_BOARD_ROUTE_NAME = 'line-body'
const ACTUAL_SERIES_NAME = '实际达成'
/** R56：packaging_production 固定走示例客户定制参数组。 */
const PACKAGING_PARAM_GROUP_CODE = 'zkkbsscode'

/**
 * 中控车间发现下发的工段名 → 线体看板的工段键。
 *
 * 0927 用户口径「点线体应跳到**对应工段**的看板」：HMI-中控原先写死 `processSection='SMT'`，
 * 实测组装车间的线体（23F06）也被跳到「贴片」看板。中控侧其实自带权威工段
 * （车间发现 `processName`：实测 `2号楼三楼生产达成看板（组装）`→「组装」、
 * `三号楼四楼SMT(板测)`→「板测」；快照行也带 `processSectionName`，同一车间内一致），
 * 这里按后端表 `SMT_PROCESS_BACKEND_ROUTE_MAP` 的 `processName` 反查。
 * （表内「组装」与「维修」processName 同名，先命中「组装」；维修线由线体/车间判定，与本看板无关。）
 */
const PROCESS_SECTION_BY_BACKEND_NAME: Record<string, string> = (() => {
  const index: Record<string, string> = {}
  for (const [section, config] of Object.entries(SMT_PROCESS_BACKEND_ROUTE_MAP)) {
    if (config.processName && !(config.processName in index)) index[config.processName] = section
  }
  return index
})()

const normalizeBoardProcessSection = (name: unknown): string => {
  const token = String(name ?? '').trim()
  if (!token) return ''
  if (token in SMT_PROCESS_BACKEND_ROUTE_MAP) return token
  return PROCESS_SECTION_BY_BACKEND_NAME[token] || ''
}

const route = useRoute()
const router = useRouter()
const dataLoadedAt = ref<string | null>(null)

const workshopSummaryData = ref<WorkshopSummary>({
  target: 46248,
  actual: 68513,
})

const lineAchievementData = ref<AchievementRow[]>([
  { lineCode: '24S02', target: 3600, actual: 3676, rate: 102.1 },
  { lineCode: '24S03', target: 8200, actual: 7336, rate: 89.5 },
  { lineCode: '24S04', target: 9800, actual: 9512, rate: 97.1 },
  { lineCode: '24S05', target: 4500, actual: 4584, rate: 101.9 },
])

const projectParamsData = ref<ProjectParam[]>([
  { project: 'SOMALIAX', lineCount: 2, uph: 2500 },
  { project: 'P85', lineCount: 1, uph: 400 },
  { project: 'P10', lineCount: 2, uph: 1500 },
  { project: 'A041', lineCount: 1, uph: 0 },
  { project: 'SOMALIAAL', lineCount: 3, uph: 2500 },
  { project: 'SOMALIAA', lineCount: 2, uph: 900 },
  { project: 'O17', lineCount: 1, uph: 480 },
])

const lineStatusData = ref<AchievementRow[]>([
  { lineCode: '24S06', target: 8000, actual: 8080, rate: 100.2 },
  { lineCode: '24S07', target: 4700, actual: 4292, rate: 91.3 },
  { lineCode: '24S09', target: 8200, actual: 8227, rate: 100.3 },
  { lineCode: '24S13', target: 22500, actual: 22806, rate: 101.4 },
])

/** R53-①：项目参数信息固定显示 5 行 —— 不足 5 行补空行，超过 5 行在表格内滚动。 */
const VISIBLE_PROJECT_PARAM_ROWS = 5

interface ProjectParamRow {
  key: string
  project: string
  lineCount: string
  uph: string
}

const projectParamRows = computed<ProjectParamRow[]>(() => {
  const rows = projectParamsData.value.map((item, index) => ({
    key: `${item.project}-${index}`,
    project: item.project,
    lineCount: String(item.lineCount),
    uph: String(item.uph),
  }))
  while (rows.length < VISIBLE_PROJECT_PARAM_ROWS) {
    rows.push({ key: `__empty-${rows.length}`, project: '', lineCount: '', uph: '' })
  }
  return rows
})

const projectTableScrollable = computed(
  () => projectParamsData.value.length > VISIBLE_PROJECT_PARAM_ROWS,
)

/**
 * R68（需求 3）：项目参数信息**自动缓慢向下滚动**，鼠标悬浮暂停；**向下滚动时表头保持透明**。
 *
 * - 速度 12px/s ≈ 78px 行高 6.5s 一行（「缓慢」）；容器不可滚（真实后端常见 3~5 条项目）时不动作。
 * - 表头透明度：R67 曾用「滚动时才恢复实色带」折中，但用户本轮明确「向下滚动时，表头也要透明」
 *   → 去掉那条状态类，**永远透明**（`.project-table thead th` 只有 `background: transparent`）。
 */
const projectTableViewportRef = useTemplateRef<HTMLElement>('projectTableViewportRef')
/* ⚠️ 滚动目标是**正文视口**（`.project-table-viewport`），不是外层 shell —— 表头在 shell 里固定不动。 */
useAutoScrollTable({ container: projectTableViewportRef, speedPxPerSecond: 12 })

/**
 * R67（第 9 条）：柱色分档**必须参照右上角图例**（`累计目标 / 实际≥100% / 90%~100% / 实际≤90%`），
 * 所以取值一律用图上画出来的那两个数（柱子=`actual`、白线=`target`），而不是后端那个
 * 分母不同的「时间达成率」。目标 ≤ 0（图上不画白线）时才退回后端达成率。
 *
 * 实测反例（真实后端）：23F05 柱子 1422 比白线 1470 **矮**，后端 `achievementRate` 却是 101.57 → 改前显示**绿色**；
 * 24S03 柱子 877 / 白线 5440，后端 11.96 → 红色（两者恰好一致）。
 * 详见 `src/chart/centralBarTone.ts` 的模块注释。
 */
const getRate = (item: AchievementRow) =>
  resolveBarAchievementRate({ actual: item.actual, target: item.target, fallbackRate: item.rate })

/**
 * R55：按右上角图例分档 —— >=100% 绿、90% < 达成率 < 100% 黄、<=90% 红。
 * 边界注意：恰好 90% 走红色分支（与图例「实际≤90%」一致）。
 * R67：分档函数收口到 `centralBarTone.ts`（唯一真值 + 单测）。
 * R68（#2）：改用 `resolveBarToneForRow` —— 多一条「累计目标为 0 属于实际大于目标 → 用实际≥100% 颜色」。
 */
const getBarColor = (item: AchievementRow) => {
  const tone = resolveBarToneForRow({ actual: item.actual, target: item.target, fallbackRate: item.rate })
  if (tone === 'success') return boardColors.actual
  if (tone === 'warning') return boardColors.warning
  return boardColors.danger
}

/**
 * 目标标识线（R49）：加粗一倍、拉长到与柱子等宽。
 * 目标为 0 的线体（未生产）不画标识线，否则会在基线位置留下一条无意义的白色短线。
 *
 * R67（第 6 条的前置修正）：改成**逐项 `symbolSize`**，不再 `filter()` 过滤数组 ——
 * 过滤会让 scatter 的 `dataIndex` 与 `rows` 错位，双击白线时会跳到**另一条线体**。
 * 「目标 0 不画线」的效果由 `symbolSize: [0, 0]` 给出（与「通用-中控」同口径）。
 */
const createTargetMarkerSeries = (rows: AchievementRow[], barWidth: number) => ({
  name: '累计目标',
  type: 'scatter' as const,
  data: rows.map((item) => ({
    value: [item.lineCode, item.target],
    symbolSize: item.target > 0 ? [barWidth, TARGET_MARKER_HEIGHT] : [0, 0],
  })),
  symbol: 'rect',
  symbolSize: [barWidth, TARGET_MARKER_HEIGHT],
  z: 5,
  itemStyle: { color: boardColors.target },
})

// 目标标记和实际柱必须共享同一个 category 槽位。
// 不要按达成率拆成多个 bar series：business-dark 会规范化负 barGap，导致不同状态的柱体左右偏移。
const createActualSeries = (rows: AchievementRow[], barWidth: number) => ({
  name: ACTUAL_SERIES_NAME,
  type: 'bar' as const,
  data: rows.map((item) => ({
    value: item.actual,
    itemStyle: {
      color: getBarColor(item),
      borderRadius: [2, 2, 0, 0],
    },
  })),
  barWidth,
  barMaxWidth: barWidth,
  z: 3,
  /* R68（需求 1）：值标签已移到独立的「值标签」图层（`z=6`，在目标标记 5 之上），
     这里不再挂 `label` —— 挂在柱体上时图层比白线低，白线会压在数字上。 */
})

/**
 * R68（需求 1，与「通用-中控」同一套做法）：值标签独立成层。
 *
 * 用户口径：「当柱状图值标签与累计目标出现重叠时，值标签优先级高于累计目标，值标签置于上方」。
 * 两件事一起做才成立：
 *   ① **层序**：标签必须在目标标记之上（本系列 `z = 6` > 标记的 5 > 柱体的 3）；
 *   ② **位置**：锚点取 `max(实际, 累计目标)` + `position: 'top'` —— 目标高于柱顶时，
 *      标签会整体抬到目标线之上，而不是正好坐在白条上。
 *
 * 同时满足 R68 需求 4（「字体与项目参数信息字体大小样式一致」）：
 * 字号 19 → {@link CHART_BODY_FONT_SIZE}（21）、颜色由柱内深灰 `#3a3f45` 改为与项目参数信息同色的亮白
 * `#fff`（原来是「柱内 + 深灰」那套 R48 取值，现在标签在柱体**外面**，必须用亮色才涀得住深色背景）。
 *
 * ⚠️ 不能用 `symbol: 'none'` / `symbolSize: 0`：ECharts 会把整个图形元素当不存在，**连标签一起不画**
 *    （通用侧实测过，见该文件的注释）。用 1px 方点 + 透明填充。
 * ⚠️ `silent: true`：不抢鼠标事件（柱体双击跳转、native dblclick 兑底都不受影响）。
 */
const createValueLabelSeries = (rows: AchievementRow[]) => ({
  name: VALUE_LABEL_SERIES_NAME,
  type: 'scatter' as const,
  data: rows.map((item) => ({
    value: [item.lineCode, Math.max(Number(item.actual) || 0, Number(item.target) || 0)],
    /* 标签文字要显示的是**实际值**，不是锚点值。ECharts 会把整个 data 项透传给 formatter。 */
    labelValue: Number(item.actual) || 0,
  })),
  symbol: 'rect',
  symbolSize: [1, 1],
  itemStyle: { color: 'transparent' },
  z: 6,
  silent: true,
  label: {
    show: true,
    position: 'top' as const,
    distance: 5,
    color: '#ffffff',
    fontFamily: CHART_FONT_FAMILY,
    fontSize: CHART_BODY_FONT_SIZE,
    fontWeight: 400,
    textShadowColor: 'rgba(4, 14, 32, 0.92)',
    textShadowBlur: 3,
    formatter: (params: unknown) => {
      const item = params as { data?: { labelValue?: number } }
      const value = item?.data?.labelValue
      return Number.isFinite(value) ? String(value) : ''
    },
  },
})

/**
 * 后端 `lines[]` 每条都带 projectTag / projectCode（当前生产机型），但
 * `PackagingProductionViewModel` 的公开类型没有声明 `project`（运行时确实存在：
 * `fetchPackagingProductionSnapshot` 用 `{ ...row }` 原样透传）。这里只读不改，
 * 等共享 api 类型补上 `project?: string` 后可以去掉这层窄化。
 */
const readLineProject = (value: unknown): string => {
  if (!value || typeof value !== 'object') return ''
  const project = (value as { project?: unknown }).project
  return typeof project === 'string' ? project.trim() : ''
}

/**
 * R50 / R56：柱状图 X 轴类目 = 线体编号 + 机型两行；未生产的线体不显示机型，直接显示「未生产」。
 * 用 axisLabel.formatter + rich，让两行各自有独立的字号与颜色（`interval: 0` 保证所有线体都画出）。
 */
const createLineCategoryLabelFormatter =
  (rows: AchievementRow[]) =>
  (value: string, index: number): string => {
    const project = readLineProject(rows[index])
    const style = project ? 'model' : 'modelIdle'
    return `{code|${value}}\n{${style}|${project || IDLE_LINE_MODEL_LABEL}}`
  }

/**
 * R76（需求 2）：右侧「上/下」两张线体图的 Y 轴 x 必须一致。
 *
 * 成因：两图共用同一套 option（`grid.left` 基值 + `containLabel: true`），而 `containLabel: true` 下
 *
 *     轴线 x = 容器左 + `grid.left` + **纵轴标签块宽** + `axisLabel.margin`
 *
 * 标签块宽 = 最宽刻度文字 + margin，而「最宽的是哪个刻度」**不可预测**：
 *   · 字体数字不等宽（实测 `0` 12.6px / `1` 8.42px / `2` 比 `5` 宽）→ 最宽刻度未必是最大刻度；
 *   · ECharts 的刻度集合由数据决定（`max = 1` 时它会给出 `0.2/0.4/0.6/0.8/1` 这种小数刻度）。
 * 真实后端实测踩过两次（都不是「理论风险」）：
 *   · `3号楼四楼生产达成看板（贴片）` 下半区全空 → `max = 1` → 小数刻度最宽 `0.2`（30.7px）→ **错开 22.32px**；
 *   · 同一路由，把刻度收成整数后 → 最宽的是 `0`（12.6px）而不是 `1`（8.42px）→ **仍错开 4.18px**。
 * 结论：**不要用「估标签宽」的办法**（估字体、估刻度集合都会漏），改成**渲染后实测**：
 *
 *   ① 两图先按 `left = 56` 渲染；
 *   ② 量出各自的 `gridRect.x` → 标签块宽 `block_i = gridRect.x − left_i`（`left_i` 是本模块自己算的）；
 *   ③ 取 `reserve = max(block_upper, block_lower)`，两图各自 `left_i = 56 + (reserve − block_i)`；
 *   ④ 于是 `gridRect.x_i = left_i + block_i = 56 + reserve` —— **两图恒等，且与字体/刻度集合无关**。
 *
 * ⚠️ 为什么不会来回抖：`block` 只跟刻度文字有关，与 `left` 无关 —— 第二轮量出来的 `block` 与第一轮相同，
 *    `syncLineAxisAlignment()` 会直接返回（差值 < 0.5px 视为收敛）。
 * ⚠️ 只补偿线体图这一对，**不把左上角汇总图**算进来（它在自己的面板里，且数据一变就带着别人一起动）。
 * ⚠️ 量测要等 BaseChart 把 option 真正 `setOption` 之后（它内部 `await nextTick()`），所以用 `requestAnimationFrame`。
 */
type LineAxisKey = 'upper' | 'lower'
/** `grid.left` 基值 —— 与 R67/R68 的版式一致（改它会整体平移两图的绘图区）。 */
const LINE_AXIS_LEFT_BASE = 56
/** 渲染后实测的纵轴标签块宽（canvas px，含 `axisLabel.margin`）。初值 0 表示「还没量过」。 */
const lineAxisLabelBlocks = ref<Record<LineAxisKey, number>>({ upper: 0, lower: 0 })
/** containLabel 会按当前类目标签行数挪动 X 轴，渲染后补偿到左右共同的基准线。 */
const lineAxisGridBottom = ref<Record<LineAxisKey, number>>({
  upper: LINE_CHART_GRID_BOTTOM,
  /* 下排 X 轴上移到左侧项目参数表的固定底边框。 */
  lower: 65,
})

/**
 * Y 轴刻度文字的垂直锚点。
 *
 * 2026-11-05 现场问题：柱状图最顶层 Y 轴刻度文字被窗口上边缘截掉半截。
 * 成因：轴最大值刻度画在绘图区顶线上，而刻度文字默认**垂直居中**，上半截
 * 必然落到画布外面；本看板这套 grid 里 `containLabel: true` 实测也不会为顶部
 * 刻度预留高度（实测 gridTop 仍是 0）。
 *
 * 用户口径（2026-11-05）：「不能把图表整体下移，只能把 label 下移」——所以
 * **不动 `grid.top`**（保持 0，绘图区高度与柱体位置与原稿逐像素一致），
 * 只把刻度文字改成顶部对齐：文字框顶边贴住刻度点，整块文字落在绘图区之内。
 *
 * 注意：本看板的 `splitLine` 全部关闭（刻度文字旁边没有可见网格线），
 * 统一下移半行高不会有「文字与网格线错位」的观感。
 */
const Y_AXIS_LABEL_VERTICAL_ALIGN = 'top' as const

/** 这一次渲染该用的 `grid.left`：把「比最宽标签窄」的那部分补回来（见上方长注释）。 */
const lineAxisGridLeft = (key: LineAxisKey): number => {
  const blocks = lineAxisLabelBlocks.value
  const reserve = Math.max(blocks.upper, blocks.lower)
  return LINE_AXIS_LEFT_BASE + Math.max(0, reserve - blocks[key])
}

const rowsAxisMaximum = (rows: AchievementRow[]): number =>
  resolveValueAxisMaximum(rows.flatMap((item) => [item.target, item.actual]))

const createLineAchievementOption = (
  rows: AchievementRow[],
  gridLeft = LINE_AXIS_LEFT_BASE,
  gridBottom = LINE_CHART_GRID_BOTTOM,
): EChartsOptionType => {
  const axisMax = rowsAxisMaximum(rows)
  return {
  backgroundColor: 'transparent',
  suppressEmptyGraphic: true,
  /* R71：根 `textStyle` 也收口到 21（改前是共享预设的 12）—— 虽然可渲染文字都显式给了字号，
     但留着 12 会让「本面板内不存在小于 21 的字号」这条不变量无法断言。 */
  textStyle: { fontSize: CHART_BODY_FONT_SIZE },
  animationDuration: 300,
  animationDurationUpdate: 260,
  tooltip: {
    trigger: 'axis',
    confine: true,
    axisPointer: { type: 'shadow' },
    backgroundColor: boardColors.tooltipBg,
    borderColor: boardColors.tooltipBorder,
    textStyle: { color: boardColors.text, fontSize: CHART_BODY_FONT_SIZE },
    formatter: (params: unknown) => {
      const items = Array.isArray(params) ? params : [params]
      const index = Number((items[0] as { dataIndex?: number })?.dataIndex ?? 0)
      const row = rows[index]
      if (!row) return ''
      return `${row.lineCode}<br/>累计目标：${row.target}<br/>实际达成：${row.actual}<br/>达成率：${getRate(row).toFixed(1)}%`
    },
  },
  grid: {
    /*
     * 2026-11-05：顶部刻度被画布边缘截断的问题**不改这里**——用户要求「不能把图表整体
     * 下移」，所以 `top` 保持 0（绘图区/柱体位置与原稿一致），改由 Y 轴刻度文字顶部对齐
     * 解决，见 `Y_AXIS_LABEL_VERTICAL_ALIGN` 的注释。
     */
    top: 0,
    right: 28,
    bottom: gridBottom,
    /* R76：两图的 `left` 由渲染后实测的标签块宽算出来（见 `lineAxisGridLeft`）。 */
    left: gridLeft,
    containLabel: true,
  },
  xAxis: {
    type: 'category',
    data: rows.map((item) => item.lineCode),
    axisTick: { show: false },
    axisLine: {
      /* R67（第 2 条）：x 轴与 y 轴线宽统一取 `CHART_AXIS_LINE_WIDTH`（改前 y 轴没写 width）。 */
      lineStyle: CHART_AXIS_LINE_STYLE,
      symbol: ['none', 'arrow'],
      symbolSize: CHART_AXIS_ARROW_SIZE,
    },
    axisLabel: {
      color: CHART_BRIGHT_TEXT,
      fontFamily: CHART_FONT_FAMILY,
      fontSize: CHART_X_AXIS_FONT_SIZE,
      /* R67：margin 12 → 8、行高 20 → 24 —— 两行 21px 标签共 8 + 24×2 = 56px，
         与 `LINE_CHART_GRID_BOTTOM` 一起构成轴线位置（见该常量的注释：它已 56 → 49）。 */
      margin: 8,
      interval: 0,
      // 覆盖 business-dark 的自动避让，确保线体号和项目名始终显示。
      hideOverlap: false,
      formatter: createLineCategoryLabelFormatter(rows),
      rich: {
        code: {
          color: CHART_BRIGHT_TEXT,
          fontFamily: CHART_FONT_FAMILY,
          fontSize: CHART_X_AXIS_FONT_SIZE,
          fontWeight: 'bold',
          /* R67：行高随字号（R64 定的 20 是给 15px 用的，21px 会贴在一起）。 */
          lineHeight: 24,
        },
        model: {
          color: CHART_X_AXIS_MODEL_COLOR,
          fontFamily: CHART_FONT_FAMILY,
          /* R64：与线体号（`code`）同字号、同行高。 */
          fontSize: CHART_X_AXIS_FONT_SIZE,
          lineHeight: 24,
        },
        modelIdle: {
          color: CHART_X_AXIS_IDLE_COLOR,
          fontFamily: CHART_FONT_FAMILY,
          /* R64：与线体号（`code`）同字号、同行高。 */
          fontSize: CHART_X_AXIS_FONT_SIZE,
          lineHeight: 24,
        },
      },
    },
  },
  yAxis: {
    type: 'value',
    min: 0,
    max: axisMax,
    splitNumber: 5,
    /*
     * R76：见 `Y_AXIS_MIN_INTERVAL` —— 退化整区（max = 1）不要出 `0.2/0.4/…` 这种小数刻度。
     */
    minInterval: Y_AXIS_MIN_INTERVAL,
    axisLine: {
      show: true,
      symbol: ['none', 'arrow'],
      symbolSize: CHART_AXIS_ARROW_SIZE,
      /* R67（第 2 条）：与 x 轴同宽。 */
      lineStyle: CHART_AXIS_LINE_STYLE,
    },
    axisTick: { show: false },
    axisLabel: {
      color: CHART_BRIGHT_TEXT,
      fontFamily: CHART_FONT_FAMILY,
      fontSize: CHART_Y_AXIS_FONT_SIZE,
      /* 顶部对齐：最顶层刻度整块落在绘图区内，不再被画布上边缘截半截。 */
      verticalAlign: Y_AXIS_LABEL_VERTICAL_ALIGN,
    },
    splitLine: { show: false, lineStyle: { color: boardColors.grid } },
  },
  series: [
    createTargetMarkerSeries(rows, LINE_BAR_WIDTH),
    createActualSeries(rows, LINE_BAR_WIDTH),
    /* R68（#1）：值标签在最上层（`z=6` > 标记 5 > 柱 3）。 */
    createValueLabelSeries(rows),
  ],
}
}

const workshopSummaryOption = computed<EChartsOptionType>(() => {
  const { target, actual } = workshopSummaryData.value
  const axisMax = resolveValueAxisMaximum([target, actual])
  return {
  backgroundColor: 'transparent',
  suppressEmptyGraphic: true,
  /* R71：同线体图，根 `textStyle` 收到 21。 */
  textStyle: { fontSize: CHART_BODY_FONT_SIZE },
  animationDuration: 300,
  tooltip: {
    trigger: 'item',
    confine: true,
    backgroundColor: boardColors.tooltipBg,
    borderColor: boardColors.tooltipBorder,
    textStyle: { color: boardColors.text, fontSize: CHART_BODY_FONT_SIZE },
    formatter: (params: unknown) => {
      const item = params as { name?: string; value?: number }
      return `${item.name ?? ''}<br/>${Number(item.value ?? 0).toLocaleString()} PCS`
    },
  },
  // 收紧左侧留白；刻度文字宽度仍由 containLabel 自动预留。
  // 下移底部基准后，渲染后的 X 轴与右侧上排图由统一对齐逻辑校准。
  // 2026-11-05：顶部 Y 刻度截断改由刻度文字顶部对齐解决，`top` 保持 0（不下移图表）。
  grid: { top: 0, right: 26, bottom: 60, left: 8, containLabel: true },
  xAxis: {
    type: 'category',
    data: ['累计目标', '累计产出'],
    axisTick: { show: false },
    axisLine: {
      /* R67（第 2 条）：与线体图、y 轴同一条线宽。 */
      lineStyle: CHART_AXIS_LINE_STYLE,
      symbol: ['none', 'arrow'],
      symbolSize: CHART_AXIS_ARROW_SIZE,
    },
    axisLabel: {
      color: CHART_BRIGHT_TEXT,
      fontFamily: CHART_FONT_FAMILY,
      /* R61：15 → 18。
         R67（第 5 条「各图的横坐标字体过小」）：18 → `CHART_BODY_FONT_SIZE`（= 21），
         与线体图 x 轴、项目参数信息主体同档 —— 「各图」不再分档。 */
      fontSize: CHART_BODY_FONT_SIZE,
      margin: 12,
    },
  },
  yAxis: {
    type: 'value',
    min: 0,
    max: axisMax,
    splitNumber: 4,
    /* R76：与两张线体图同一个可读性口径（只影响退化数据，正常量级下 minInterval=1 不生效）。 */
    minInterval: Y_AXIS_MIN_INTERVAL,
    axisLine: {
      show: true,
      symbol: ['none', 'arrow'],
      symbolSize: CHART_AXIS_ARROW_SIZE,
      /* R67（第 2 条）：与 x 轴同宽。 */
      lineStyle: CHART_AXIS_LINE_STYLE,
    },
    axisTick: { show: false },
    axisLabel: {
      color: CHART_BRIGHT_TEXT,
      fontFamily: CHART_FONT_FAMILY,
      fontSize: CHART_Y_AXIS_FONT_SIZE,
      /* 顶部对齐：最顶层刻度整块落在绘图区内，不再被画布上边缘截半截。 */
      verticalAlign: Y_AXIS_LABEL_VERTICAL_ALIGN,
    },
    splitLine: { show: false },
  },
  series: [
    {
      name: '当前车间汇总',
      type: 'bar',
      barWidth: SUMMARY_BAR_WIDTH,
      barMaxWidth: SUMMARY_BAR_WIDTH,
      data: [
        { value: workshopSummaryData.value.target, itemStyle: { color: boardColors.summaryTarget } },
        { value: workshopSummaryData.value.actual, itemStyle: { color: boardColors.summaryActual } },
      ],
      label: {
        show: true,
        position: 'inside',
        /* R68（#4）：与项目参数信息同色同字号（原型里汇总柱内数字本来就是白色）。 */
        color: VALUE_LABEL_COLOR,
        fontFamily: CHART_FONT_FAMILY,
        fontSize: CHART_BODY_FONT_SIZE,
        fontWeight: 600,
      },
    },
  ],
}
})

/**
 * R56：后端快照只下发「有 projectTag 的线体」（示例客户定制参数组 `zkkbsscode` 的过滤行为），
 * 所以参数组里未生产的线体在 `lines[]` 中根本不存在。参数组的全量线体清单只出现在
 * KBN-03 的车间发现接口里（`ssCodes`，与 C# `GetSSCode` 同源）。
 * 这里**只读调用**既有接口：优先 Portal 已经写入的发现缓存（正常从 Portal 进入时命中），
 * 缓存为空（直连全屏）时才发一次请求；两者都拿不到就退回快照线体，行为与改动前一致。
 */
const paramGroupLineCodes = ref<string[]>([])
/** 当前中控车间发现记录（号以推工段、标题）；未匹配到时为 null。 */
const boardWorkshop = ref<ParamGroupWorkshop | null>(null)

const dashboardQuerySnapshot = computed(() => buildDashboardQuery(route.query, props.previewQuery))

const paramGroupQueryKey = computed(() => {
  const query = dashboardQuerySnapshot.value
  return [
    String(query.accountSet || ''),
    String(query.department || ''),
    String(query.workshop || ''),
    String(query.routeId || ''),
  ].join('\u0000')
})

/** 路由 id 形如 `kbn03-hz-smt-demoCustomer~<segcode>`，后半段是车间 segcode，用它精确锁定车间。 */
const segcodeFromRouteId = (query: Record<string, unknown>): string => {
  const routeId = String(query.routeId || '').trim()
  const separator = routeId.indexOf('~')
  return separator >= 0 ? routeId.slice(separator + 1).trim() : ''
}

/**
 * 车间发现结果的最小读取面。
 * `getCentralControlDiscoveredWorkshops` 的公开类型只声明了 segcode/paramCode/processName，
 * 但 Portal 写缓存时放的就是 `fetchCentralControlWorkshops` 的完整对象（带 ssCodes），
 * 所以这里声明成可选字段来读取，不修改共享 api 文件。
 */
interface ParamGroupWorkshop {
  segcode?: string
  paramCode?: string
  processName?: string
  ssCodes?: string
}

const matchDiscoveryWorkshop = (
  options: readonly ParamGroupWorkshop[],
  segcode: string,
  workshopValue: string,
): ParamGroupWorkshop | null => {
  if (segcode) {
    const bySegcode = options.find((item) => String(item.segcode || '').trim() === segcode)
    if (bySegcode) return bySegcode
  }
  if (workshopValue) {
    // 车间下拉的取值可能是展示名（paramCode），也可能是 segcode，两种都认。
    const byParamCode = options.find((item) => String(item.paramCode || '').trim() === workshopValue)
    if (byParamCode) return byParamCode
    const bySegcode = options.find((item) => String(item.segcode || '').trim() === workshopValue)
    if (bySegcode) return bySegcode
  }
  return null
}

let paramGroupRequestId = 0

/**
 * 看板内标题（h1）—— R67（需求 8）：**看板标题名称显示为对应筛选车间名称**。
 *
 * 改前本处是 `⟨paramCode 去掉末尾后缀⟩ + 生产达成看板`，遇到 `paramCode` 自带
 * 「生产达成看板」且不在末尾的车间（如 `3号楼四楼生产达成看板（板测）`）会拼成
 * `3号楼四楼生产达成看板（板测）生产达成看板` —— 正是用户点名的那一串。
 * 现在直接取 discovery 的 `paramCode` 原值（= 车间下拉的展示值），见
 * `src/utils/centralBoardTitle.ts` 的模块注释（含用户给的正/反例与真实数据对照）。
 */
const DEFAULT_BOARD_TITLE = '2号楼四楼（贴片）生产达成看板'
const boardTitle = computed(() => {
  const query = dashboardQuerySnapshot.value
  const scopedQuery = normalizeCentralControlQuery(query)
  const bigsscode = resolveCentralControlBigsscode(scopedQuery.accountSet, scopedQuery.department)
  if (!bigsscode) return DEFAULT_BOARD_TITLE
  const matched = matchDiscoveryWorkshop(
    getCentralControlDiscoveredWorkshops(bigsscode, PACKAGING_PARAM_GROUP_CODE),
    segcodeFromRouteId(query),
    String(query.workshop || '').trim(),
  )
  return resolveCentralControlBoardTitle({
    workshopParamCode: matched?.paramCode,
    workshopValue: query.workshop,
    fallback: DEFAULT_BOARD_TITLE,
  })
})

const syncParamGroupLineCodes = async (throwOnError = false): Promise<void> => {
  const query = dashboardQuerySnapshot.value
  const scopedQuery = normalizeCentralControlQuery(query)
  const bigsscode = resolveCentralControlBigsscode(scopedQuery.accountSet, scopedQuery.department)
  if (!bigsscode) {
    paramGroupLineCodes.value = []
    boardWorkshop.value = null
    return
  }

  const requestId = ++paramGroupRequestId
  let options: ParamGroupWorkshop[] = getCentralControlDiscoveredWorkshops(
    bigsscode,
    PACKAGING_PARAM_GROUP_CODE,
  )
  if (options.length === 0) {
    try {
      options = await fetchCentralControlWorkshops(bigsscode, PACKAGING_PARAM_GROUP_CODE)
    } catch (error) {
      if (throwOnError) throw error
      options = []
    }
  }
  if (requestId !== paramGroupRequestId) return

  const matched = matchDiscoveryWorkshop(
    options,
    segcodeFromRouteId(query),
    String(query.workshop || '').trim(),
  )
  boardWorkshop.value = matched ?? null
  paramGroupLineCodes.value = String(matched ? matched.ssCodes || '' : '')
    .split(',')
    .map((code) => code.trim())
    .filter(Boolean)
}

/** 当前看板的工段（线体看板的跳转目标工段）——来自中控车间发现的 `processName`。 */
const boardProcessSection = computed(() => normalizeBoardProcessSection(boardWorkshop.value?.processName))

/**
 * 点击发生在车间发现请求完成之前时，`boardWorkshop` 还没有值。
 * 此时从当前车间筛选值识别工段；无法识别则交给点击线体的业务台账解析，
 * 避免把包装、组装线体默认带到贴片。
 */
const resolveHmiProcessSection = (): string => {
  if (boardProcessSection.value) return boardProcessSection.value
  const workshop = String(dashboardQuerySnapshot.value.workshop ?? '').trim()
  const normalizedWorkshop = workshop.replace(/[（）()]/g, '')
  const knownSections: Array<[string, string]> = [
    ['板测', 'TEST'],
    ['组装', '组装'],
    ['维修', '维修'],
    ['预组', '预组段'],
    ['二检', '二测'],
    ['包装', '包装'],
    ['贴片', 'SMT'],
    ['SMT', 'SMT'],
  ]
  return knownSections.find(([label]) => normalizedWorkshop.includes(label))?.[1] ?? ''
}

/** 快照行索引：有行的线体=已生产（带机型），没有行=未生产。 */
const snapshotLineRows = computed(() => {
  const index = new Map<string, AchievementRow>()
  for (const row of [...lineAchievementData.value, ...lineStatusData.value]) {
    const lineCode = String(row.lineCode || '').trim()
    if (lineCode && !index.has(lineCode)) index.set(lineCode, row)
  }
  return index
})

/**
 * R50 / R56：柱状图类目 = 「参数组全部线体」∩「快照线体」的并集，顺序以参数组为准，
 * 快照里多出来的线体追加在后面（避免参数组缺失时丢数据）。
 */
const allLineRows = computed<AchievementRow[]>(() => {
  const index = snapshotLineRows.value
  const orderedCodes: string[] = []
  const seen = new Set<string>()
  for (const code of paramGroupLineCodes.value) {
    const lineCode = code.trim()
    if (!lineCode || seen.has(lineCode)) continue
    seen.add(lineCode)
    orderedCodes.push(lineCode)
  }
  for (const lineCode of index.keys()) {
    if (seen.has(lineCode)) continue
    seen.add(lineCode)
    orderedCodes.push(lineCode)
  }
  return orderedCodes.map((lineCode) => {
    const row = index.get(lineCode)
    return row ? row : { lineCode, target: 0, actual: 0, rate: 0 }
  })
})

const lineSplitIndex = computed(() => Math.max(1, Math.ceil(allLineRows.value.length / 2)))
const upperLineRows = computed(() => allLineRows.value.slice(0, lineSplitIndex.value))
const lowerLineRows = computed(() => allLineRows.value.slice(lineSplitIndex.value))

const lineAchievementOption = computed(() =>
  createLineAchievementOption(upperLineRows.value, lineAxisGridLeft('upper'), lineAxisGridBottom.value.upper),
)
const lineStatusOption = computed(() =>
  createLineAchievementOption(lowerLineRows.value, lineAxisGridLeft('lower'), lineAxisGridBottom.value.lower),
)

interface LineChartHandle {
  getInstance: () => ECharts | null
}

const upperLineChartRef = ref<LineChartHandle | null>(null)
const lowerLineChartRef = ref<LineChartHandle | null>(null)

const chartInstanceOf = (target: unknown): ECharts | null => {
  if (!target || typeof target !== 'object') return null
  const handle = target as LineChartHandle
  return typeof handle.getInstance === 'function' ? handle.getInstance() : null
}

/**
 * 读「绘图区」在画布里的矩形（grid 的渲染框）。
 *
 * ⚠️ ECharts 的类型声明把 `getModel()` 标为 private（运行时可用，且从 ECharts 5 至今未变）。
 * 这里用**窄化的只读面**包一层，并在外面 `try/catch` —— 将来 ECharts 改了内部结构，
 * 结果是「回到未对齐的旧版面」（门禁会直接抓），而不是白屏。
 */
interface GridRectReader {
  getModel: () => {
    getComponent: (name: string) => { coordinateSystem: { getRect: () => { x: number; width: number } } }
  }
}

const readGridRect = (chart: ECharts): { x: number; width: number } | null => {
  try {
    const rect = (chart as unknown as GridRectReader).getModel().getComponent('grid').coordinateSystem.getRect()
    return rect && Number.isFinite(rect.x) && Number.isFinite(rect.width) ? rect : null
  } catch {
    return null
  }
}

/**
 * 渲染后实测两图的标签块宽，变了就回写（触发下一次渲染 = 对齐后的版面）。
 *
 * ⚠️ 自限：同一代（一次数据变更）里最多回写 `LINE_AXIS_SYNC_MAX_ATTEMPTS` 次 ——
 * 理论上两步就收敛（见上方长注释），这个计数只是堵「几何量不准导致来回抖」的极端情况，
 * 避免变成每帧一次 `setOption` 的 rAF 风暴。
 */
const syncLineAxisAlignment = (): void => {
  if (lineAxisSyncAttempts > LINE_AXIS_SYNC_MAX_ATTEMPTS) return
  lineAxisSyncAttempts += 1
  const targets: { key: LineAxisKey; chart: ECharts | null }[] = [
    { key: 'upper', chart: chartInstanceOf(upperLineChartRef.value) },
    { key: 'lower', chart: chartInstanceOf(lowerLineChartRef.value) },
  ]
  const measured: Partial<Record<LineAxisKey, number>> = {}
  for (const { key, chart } of targets) {
    if (!chart) return
    const rect = readGridRect(chart)
    /* 未渲染 / 容器被隐藏（Portal 缩略图）时时序不确定，下次再来。 */
    if (!rect || !(rect.width > 0) || rect.x <= 0) return
    const block = rect.x - lineAxisGridLeft(key)
    /* 标签块宽只可能是几十像素；越界说明量到了旧状态或异常布局，直接放弃这一轮。 */
    if (!Number.isFinite(block) || block < 0 || block > 400) return
    measured[key] = Math.round(block * 100) / 100
  }
  const next = { upper: measured.upper ?? 0, lower: measured.lower ?? 0 }
  const previous = lineAxisLabelBlocks.value
  /* 收敛判据：两图实测块宽都没变（< 0.5px）就不回写，避免多一轮无意义渲染。 */
  if (Math.abs(next.upper - previous.upper) < 0.5 && Math.abs(next.lower - previous.lower) < 0.5) return
  lineAxisLabelBlocks.value = next
}

const scheduleLineAxisAlignment = (): void => {
  if (typeof window === 'undefined') return
  if (axisAlignmentFrame) return
  axisAlignmentFrame = window.requestAnimationFrame(() => {
    axisAlignmentFrame = 0
    syncLineAxisAlignment()
  })
}

let axisAlignmentFrame = 0

/** 同一代（一次数据变更）里允许的对齐回写次数 —— 见 `syncLineAxisAlignment` 的自限说明。 */
const LINE_AXIS_SYNC_MAX_ATTEMPTS = 4
let lineAxisSyncAttempts = 0


/*
 * 触发时机：挂载后一次 + 每次两图 option 变化（数据刷新）后一次。
 * ⚠️ 用 rAF 而不是 `nextTick`：BaseChart 内部是 `await nextTick()` 之后才真正 `setOption`，
 *    同一轮微任务里量到的是**旧版面**。
 * ⚠️ 每次都重置尝试计数（新一代数据 = 给足收敛次数）。
 */
watch([lineAchievementOption, lineStatusOption], () => {
  lineAxisSyncAttempts = 0
  scheduleLineAxisAlignment()
})

/**
 * R47 + R58-①：线体看板的「制造部」字段就是账套（Portal 的 ACCOUNT_SET_FIELD_KEY_BY_DASHBOARD
 * `.hmi_line_dashboard = 'department'`），与中控看板的账套同义；两边 `base` 同义。
 *
 * ⚠️ 但**取值口径不同**（0927 实测）：中控看板的 `accountSet` 可能是业务源库名
 * （如 `惠州制造三部库`），而线体看板组织维度只认 KBN-01 路由的账套**统称**
 * （如 `惠州-制造-制造一部【二期2&3楼】`）。直接透传库名会让 `filterSmtRoutesByOrg`
 * 命中 0 条 → 回落「线体 + kanbanType」全局匹配 → 实测
 * `ROUTE_NOT_FOUND：线体 23F06 匹配到 4 条授权路由，请补充基地/制造部/车间后重试`（新标签页「加载失败」）。
 *
 * 因此这里按中控 route 的 `bigsscode` 还原统称（复用既有 `accountSetLabelFromFactoryCode`），
 * 再退 `department` / `accountSet`。实测 23F06 用统称可唯一解析到
 * `kbn01-hz-md3~FA3~23F06~SMT`。
 *
 * ⚠️ 不再传 `workshop`：中控车间的取值是 `tblsysparam.ParamCode`（如
 * `2号楼三楼生产达成看板（组装）`），与线体看板车间维度（`二期三楼组装车间` / `FA3`）不是同一词表，
 * 传了反而会把组织维度过滤打空（实测同样回落到 4 条歧义）。**必须后端补车间映射后才可传**。
 */
// 挂载时缓存路由目录；点击时同步使用已有结果，未就绪则由目标页面解析。
const kbn01Routes = ref<readonly Kbn01RouteOption[] | null>(null)
onMounted(() => {
  void fetchKbn01Routes()
    .then((result) => { kbn01Routes.value = result.data ?? null })
    .catch(() => undefined)
})

/**
 * R62：跳转 query 的**候选序列**（从最具体到最宽松）。
 *
 * 与「通用-中控」共用 `src/utils/centralLineBoardJump.ts` 的生成与消歧逻辑，只有两处不同：
 *   · 客户固定为「示例客户」（本看板就是示例客户定制）；
 *   · 组织维度取自 `dashboardQuerySnapshot` 而不是 route.query。
 *
 * R62 新增的第一档是 **`workshop = boardWorkshop.segcode`** —— 现场报错
 * 「线体 34S01 匹配到 4 条授权路由」就是「同基地同账套下同一条线体存在于多个车间」，
 * 只能靠车间维度消歧。
 *
 * ⚠️ 上面那段「不传 `workshop`」的旧结论不是错，而是**当时传错了值**：
 *   当时传的是中控的 `paramCode`（`2号楼三楼生产达成看板（组装）`），它永远匹配不到 KBN-01 的车间。
 *
 * ⚠️ 示例客户（`zkkbsscode`）车间的 `segcode` 是 **GUID**，不是 TBLSEG 车间码：
 *   它只用于这里「筛选出候选路由」的尝试（匹配不到就回落，不改变结果），
 *   **不能**写进目标 URL。最终 URL 的 `workshop` 由已解析 KBN-01 路由的
 *   `segDesc`/`segcode` 回填（见 `openLineBoardForLine` 的 `resolveLineBoardTargetWorkshop`），
 *   否则线体看板-HMI 会显示 GUID，并把线体候选过滤为空。
 */
const buildLineBoardQueryCandidates = (
  lineCode: string,
  processSection: string,
): LineBoardJumpQuery[] => {
  const query = dashboardQuerySnapshot.value
  const scopedQuery = normalizeCentralControlQuery(query)
  const base = String(query.base || '').trim()
  const bigsscode = resolveCentralControlBigsscode(scopedQuery.accountSet, scopedQuery.department)
  const canonicalDepartment = bigsscode ? accountSetLabelFromFactoryCode(bigsscode) : ''
  const department = String(
    canonicalDepartment || scopedQuery.department || scopedQuery.accountSet || '',
  ).trim()
  const workshop = String(boardWorkshop.value?.segcode ?? '').trim()
  /* R63：来源账套 → 线体看板侧的**大线**（与「通用-中控」同一份实现，见那边的 `resolveLineBoardBigLine` 注释）。 */
  const bigLine = bigsscode ? displayKbn01BigLine(bigsscode) : ''

  const variants: LineBoardOrgVariant[] = []
  if (workshop) {
    variants.push({ label: '基地+账套+车间', base, department, workshop })
  }
  variants.push({ label: '基地+账套', base, department })
  // R63 关键一档：账套统称在线体看板 department 维度里往往不存在，大线一定在。
  if (bigLine && bigLine !== department) {
    if (workshop) variants.push({ label: '基地+大线+车间', base, department: bigLine, workshop })
    variants.push({ label: '基地+大线', base, department: bigLine })
  }
  if (workshop) variants.push({ label: '仅车间', workshop })
  variants.push({ label: '无组织维度' })

  const sourceQuery = buildLineBoardSourceQuery(query, workshop)
  return buildLineBoardCandidates({
    customers: ['示例客户'],
    processSection,
    lineCode,
    orgVariants: [{ label: '当前完整筛选', ...sourceQuery }, ...variants],
  })
}

/**
 * 恢复早期版本：点击回调内同步生成目标 URL 并直接打开新标签页。
 * 路由目录未预热或暂时无法唯一消歧时，仍把候选筛选参数交给线体看板页面处理，
 * 不先打开 about:blank 占位页。
 */
let lastOpenedLineHref = ''
let lastOpenedLineAt = 0
const openLineBoardForLine = (lineCode: string): void => {
  const processSection = resolveCentralLineProcessSection(
    lineCode,
    resolveHmiProcessSection(),
    boardWorkshop.value?.segcode,
  )
  if (!processSection) return
  if (!resolveDashboardContext({ customer: '示例客户', processSection, line: lineCode })) return
  const picked = pickResolvedLineBoardQuery(
    kbn01Routes.value,
    buildLineBoardQueryCandidates(lineCode, processSection),
  )
  if (!picked) return
  /*
   * 车间取目标 KBN-01 路由的 TBLSEG 名称（如「南昌组装车间」），不能把来源
   * zkkbsscode 的 `segcode` 直接带过去 —— 示例客户参数组下它是 GUID
   * （如 `0b35ed31-…`），线体看板-HMI 的车间候选里没有这个值，会把线体列表过滤空。
   * 路由目录未就绪时删除该参数，由目标页面按基地/账套/线体自行解析。
   */
  const targetWorkshop = resolveLineBoardTargetWorkshop(kbn01Routes.value, picked.query.routeId)
  const query = {
    ...picked.query,
    ...buildLineBoardSourceQuery(dashboardQuerySnapshot.value, targetWorkshop),
  }
  if (!targetWorkshop) delete query.workshop
  const href = new URL(
    router.resolve({ name: LINE_BOARD_ROUTE_NAME, query }).href,
    window.location.href,
  ).href
  const now = Date.now()
  if (href === lastOpenedLineHref && now - lastOpenedLineAt < 700) return
  lastOpenedLineHref = href
  lastOpenedLineAt = now
  window.open(href, '_blank', 'noopener')
}

/**
 * ECharts 图形命中路径（R47）。
 *
 * R67（需求 6）：不再限定 `seriesName === 实际达成`，**任何 series / x 轴标签命中都算** ——
 * 未生产线体的柱体没有面积，现场要的就是「双击这条线体的柱位也跳」。
 *
 * ⚠️ 放开 `seriesName` 的前提是**逐项 `symbolSize`**：改前「累计目标」用的是 `filter()` 过的数组，
 *    scatter 的 `dataIndex` 与 `rows` 错位，一旦允许点它就会跳到**另一条线体**；
 *    本轮的 `createTargetMarkerSeries` 已改成逐项 `[barWidth, HEIGHT] / [0, 0]`，错位隐患消除。
 * ⚠️ 空柱位/轴下编号这条路径本来就收不到事件，由 bindLineChartNavigation 的容器点击监听处理。
 */
const openLineDashboard = (rows: AchievementRow[], params: unknown): void => {
  if (!params || typeof params !== 'object') return
  const event = params as { componentType?: unknown; dataIndex?: unknown }
  if (typeof event.dataIndex !== 'number') return
  const fromSeries = event.componentType === 'series'
  const fromCategoryLabel = event.componentType === 'xAxis'
  if (!fromSeries && !fromCategoryLabel) return
  const row = rows[event.dataIndex]
  const lineCode = String(row ? row.lineCode : '').trim()
  if (!lineCode) return
  void openLineBoardForLine(lineCode)
}

const lineChartDblClickHandlers = new Map<ECharts, (params: unknown) => void>()
const lineChartHostClickCleanups = new Map<ECharts, () => void>()

const bindLineChartDblClick = (chart: ECharts | null, rows: AchievementRow[]): void => {
  if (!chart) return
  lineChartHostClickCleanups.get(chart)?.()
  lineChartHostClickCleanups.set(chart, bindLineChartNavigation(chart, rows, (line) => { void openLineBoardForLine(line) }))
  const previous = lineChartDblClickHandlers.get(chart)
  if (previous) {
    chart.off('click', previous)
    chart.off('dblclick', previous)
  }
  const handler = (params: unknown) => openLineDashboard(rows, params)
  chart.on('click', handler)
  chart.on('dblclick', handler)
  lineChartDblClickHandlers.set(chart, handler)
}

/** 行集合每次重算都是新数组，handler 闭包捕获了 rows，必须重新绑定。 */
const syncLineChartDblClickBindings = (): void => {
  const upper = chartInstanceOf(upperLineChartRef.value)
  const lower = chartInstanceOf(lowerLineChartRef.value)
  bindLineChartDblClick(upper, upperLineRows.value)
  bindLineChartDblClick(lower, lowerLineRows.value)
}

watch([upperLineRows, lowerLineRows], () => {
  void nextTick(syncLineChartDblClickBindings)
})

watch(paramGroupQueryKey, () => {
  void syncParamGroupLineCodes()
}, { immediate: true })

const handleDataUpdate = (data: {
  workshopSummary?: WorkshopSummary
  lineAchievement?: AchievementRow[]
  projectParams?: ProjectParam[]
  lineStatus?: AchievementRow[]
  sourceUpdatedAt?: string
}) => {
  applyDashboardSourceUpdatedAt(dataLoadedAt, data.sourceUpdatedAt)
  if (data.workshopSummary) workshopSummaryData.value = data.workshopSummary
  if (data.lineAchievement) lineAchievementData.value = data.lineAchievement
  if (data.projectParams) projectParamsData.value = data.projectParams
  if (data.lineStatus) lineStatusData.value = data.lineStatus
}

const apiMode = isDashboardApiMode()
const apiSnapshot = useDashboardSnapshot(
  (refreshOptions) => fetchPackagingProductionSnapshot(buildDashboardQuery(route.query, props.previewQuery), refreshOptions),
  {
    enabled: apiMode,
    getSourceUpdatedAt: (data) => data.sourceUpdatedAt,
  },
)
const apiDisplay = useDashboardSnapshotDisplay(apiSnapshot, {
  enabled: apiMode,
  hasRows: () => Boolean(apiSnapshot.data.value?.lineAchievement.length),
})
const {
  showExitFullscreen,
  exitToPortal,
  loadedAtSource,
  dataLoadedDateParts,
  dataLoadedTimeLabel,
  dataLoadedStale,
  staleMinutesLabel,
} = useDashboardHeaderChrome({
  apiMode,
  apiSnapshot,
  localLoadedAt: dataLoadedAt,
})

if (apiMode) {
  workshopSummaryData.value = { target: 0, actual: 0 }
  lineAchievementData.value = []
  projectParamsData.value = []
  lineStatusData.value = []
}

watch(apiSnapshot.data, (data) => {
  if (!data) return
  applyDashboardSourceUpdatedAt(dataLoadedAt, data.sourceUpdatedAt)
  workshopSummaryData.value = data.workshopSummary
  lineAchievementData.value = data.lineAchievement
  projectParamsData.value = data.projectParams
  lineStatusData.value = data.lineStatus
})

onMounted(() => {
  applyDashboardSourceUpdatedAt(dataLoadedAt)
  void nextTick(syncLineChartDblClickBindings)
  if (!apiMode) {
    globalWSManager.subscribe('dashboard:packaging_production:data', handleDataUpdate)
    globalWSManager.send({
      type: 'subscribe',
      subscriptionKeys: ['dashboard:packaging_production:data'],
    })
  }
})

/* R76：首帧也要对一次（数据到达后 option 会再变，watch 会补第二次）。 */
onMounted(scheduleLineAxisAlignment)

onUnmounted(() => {
  if (!apiMode) globalWSManager.unsubscribe('dashboard:packaging_production:data', handleDataUpdate)
  lineChartDblClickHandlers.forEach((handler, chart) => {
    chart.off('click', handler)
    chart.off('dblclick', handler)
  })
  lineChartDblClickHandlers.clear()
  lineChartHostClickCleanups.forEach((cleanup) => cleanup())
  lineChartHostClickCleanups.clear()
})
</script>

<template>
  <div class="tech-dashboard fixed-hmi-board" data-ui-version="hmi-legacy-fixed" data-dashboard-visual="packaging-production-fixed">
    <div class="dashboard-container">
      <TechHeader class="reference-header" height="112px" side-width="320px" right-width="440px" :tech-title="boardTitle" reference-contract>
        <template #right>
          <DashboardHeaderChrome
            :date-parts="dataLoadedDateParts"
            :time-label="dataLoadedTimeLabel"
            :loaded-at="loadedAtSource"
            :stale="dataLoadedStale"
            :stale-minutes="staleMinutesLabel"
            :show-exit-fullscreen="showExitFullscreen"
            @exit-fullscreen="exitToPortal"
          >
            <template #trailing>
              <img class="customer-logo" src="/customer-mark.svg" alt="示例客户" />
            </template>
          </DashboardHeaderChrome>
        </template>
      </TechHeader>

      <DashboardSnapshotStatusBanner
        v-if="apiDisplay.showBanner.value"
        :status="apiDisplay.status.value"
        :refresh-count="apiSnapshot.refreshCount.value"
        :warming-retry-count="apiSnapshot.warmingRetryCount.value"
        :last-updated-at="apiSnapshot.lastUpdatedAt.value"
        @retry="apiDisplay.retryLoading" @cancel="apiDisplay.cancelLoading" @close="apiDisplay.closeLoading"
      />

      <main class="reference-main">
        <section class="reference-panel summary-panel" aria-labelledby="summary-title">
          <h2 id="summary-title">当前车间汇总情况</h2>
          <div class="chart-container">
            <BaseChart screen-pixel-axes visual-preset="business-dark" :option="workshopSummaryOption" />
          </div>
        </section>

        <section class="reference-panel project-panel" aria-labelledby="project-title">
          <div
            ref="projectTableShellRef"
            class="project-table-shell"
            :class="{ 'project-table-shell--scrollable': projectTableScrollable, 'has-screen-pixel-lines': projectTableLinesReady }"
            data-detail-row-snap="managed"
            data-fixed-body-rows="5"
          >
            <!--
              R68（需求 3）：表头与正文**拆成两张表**，只让正文那张在 `project-table-viewport` 里滚。

              为什么必须拆：表头要「滚动时也透明」（用户原话）而自动滚动会让表格**一直处于滚动中**；
              若继续用 `position: sticky` + 透明背景，滚上来的正文文字会**从表头文字下面穿过**
              （2K 实测截图：`SOMALIAX 2 2500` 与表头 `项目 线体数 UPH` 完全叠在一起）。
              两张表用同一套 `table-layout: fixed` + 同一组列宽百分比，列线严格对齐。
            -->
            <!--
              R70：两张表必须共用**同一份列宽定义**。`table-layout: fixed` 只认「首行单元格」的宽度，
              而表头表首行是 `colspan=3` 的标题行 → 表头被**均分成三等份**（实测 271.77/271.77/271.80），
              正文表首行是普通 `<td>` → 用的是 36/32/32（实测 293.52/260.89/260.92），
              于是**列线错开最大 21.75px**（用户报「行列间隔线与表头不对齐」）。
              固定布局下 `<col>` 的优先级最高，所以两张表各挂一份同样的 colgroup 就能钉死列宽。
            -->
            <table class="project-table project-table--head">
              <colgroup class="project-table-cols">
                <col /><col /><col />
              </colgroup>
              <thead>
                <tr><th id="project-title" colspan="3">项目参数信息</th></tr>
                <tr><th>项目</th><th>线体数</th><th>UPH</th></tr>
              </thead>
            </table>
            <!--
              ⚠️ `data-detail-row-snap="managed"` 是**必须的**：共享的 `useDetailTableRowSnap` 会自动接管
              「`overflow-y: auto` 且含 `<table>`」的容器，并回写 inline `flex: 0 0 auto` / `height` ——
              实测会把本视口的 flex 从 `1 1 auto` 改成 `0 0 auto`（高度退化成内容高，自动滚动失效）。
              本仓库既有写法：用这个 data 属性跳过自动挂载（R60 也是这么处理外层 shell 的）。
            -->
            <div ref="projectTableViewportRef" class="project-table-viewport" data-detail-row-snap="managed">
              <table class="project-table project-table--body">
                <colgroup class="project-table-cols">
                  <col /><col /><col />
                </colgroup>
                <tbody>
                  <tr v-for="item in projectParamRows" :key="item.key">
                    <td>{{ item.project }}</td>
                    <td>{{ item.lineCount }}</td>
                    <td>{{ item.uph }}</td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>
          <ScreenPixelTableLines :host="projectTableShellRef" :color="CHART_AXIS_LINE_STYLE.color" @ready="projectTableLinesReady = $event" />
          <p class="project-note">注：数据为开班截至当前时刻数据，每3分钟刷新一次</p>
        </section>

        <section class="reference-panel line-panel line-panel--top" aria-labelledby="line-achievement-title">
          <div class="line-panel-heading">
            <h2 id="line-achievement-title">各线体累计实时达成情况</h2>
            <div class="reference-legend" aria-label="达成状态图例">
              <span><i class="legend-target" />累计目标</span>
              <span><i class="legend-dot legend-success" />实际≥100%</span>
              <span><i class="legend-dot legend-warning" />90%~100%</span>
              <span><i class="legend-dot legend-danger" />实际≤90%</span>
            </div>
          </div>
          <div class="chart-container">
            <BaseChart ref="upperLineChartRef" screen-pixel-axes visual-preset="business-dark" :option="lineAchievementOption" />
          </div>
        </section>

        <section class="reference-panel line-panel line-panel--bottom" aria-label="下半区线体累计实时达成情况">
          <div class="chart-container">
            <BaseChart ref="lowerLineChartRef" screen-pixel-axes visual-preset="business-dark" :option="lineStatusOption" />
          </div>
        </section>
      </main>
    </div>
  </div>
</template>

<style scoped>
.fixed-hmi-board {
  /*
   * R61：令牌收口。`--dash-font-title` / `--dash-font-header` 改前是本文件与
   * 「通用-中控」各写一份的字面量；现在唯一真值在 `src/styles/tech-theme.css` 的 `--cc-font-*`，
   * 这里保留原名作为本文件内部别名。
   */
  --dash-font-title: var(--cc-font-title, 40px);
  --dash-font-header: var(--cc-font-header, 24px);
  /*
   * R63（「中控看板-HMI」第 1 条）：看板头高度与「中控看板（通用）」对齐。
   * 本轮主文档：`docs/central-hmi-header-bg-20260929.md`（含改前/改后实测、回滚方式）。
   * ⚠️ 本文件里还有**另一个会话**的 `R63`（线体跳转「大线」消歧，`buildLineBoardQueryCandidates`/
   *    `displayKbn01BigLine`）—— 与本轮的看板头/背景/透明面板**不是同一件事**，两边各自成立、互不覆盖。
   * 通用侧 = `TechHeader height="112px"`（`CentralControlDashboard.vue`），实测 `offsetHeight` = 112。
   * 这里做成**唯一真值令牌**，三处消费它：
   *   ① `.dashboard-container` 的 `grid-template-rows`（Portal 预览态 = grid）；
   *   ② `.reference-header` 的 `height` + `flex-basis`（大屏直连 = `production-2k` 的 flex 列）；
   *   ③ 快照状态浮层的 `top`（它默认写死 `70px`，是为旧头部高度校准的）。
   */
  --hmi-header-height: 112px;
  /* 图表标题统一下移，12 画布 px 在 FHD 下约为 9 屏幕 px。 */
  --hmi-panel-title-offset: 12px;
  /*
   * R63 第 2 条：取消原来的整块填充色 `#2d3758`，换成与「中控看板（通用）」一致的背景图。
   * 兜底底色取通用侧同值 `#010913`（图未加载时仍是深底，不会闪白）。
   */
  --hmi-background: #010913;
  /*
   * R63 第 3 条：主体区域容器（`.reference-panel`）的空白区域透明 —— 不再铺 `rgba(51,63,98,.72)`，
   * 让底层的 `dashboard-bg.png` 透出来（与通用侧 `--facade-panel: transparent` 同口径）。
   */
  --hmi-panel: transparent;
  /*
   * R76（需求 2）：「表的边框、图的 Y 轴、图的 X 轴」要同一条线。
   * 图内坐标轴的唯一真值是本文件顶部的 `boardColors.axis`（#ffffff）与
   * `CHART_AXIS_LINE_WIDTH`（1）；CSS 读不到 JS 常量，所以在作用域里镜像成同名令牌。
   * ⚠️ 两处必须同时改：改 JS 常量不改这里 → 图是 1px、表是别的值。
   * ⚠️ 这里必须是**整数**像素：CSS `border` 不支持分数（实测 `1.2px` 被取整回 1px），
   *    所以坐标轴常量也一并定在 1（见 `CHART_AXIS_LINE_WIDTH` 的注释）。
   * ⚠️ 改前表线是 `1px solid rgba(255, 255, 255, 0.72)` —— **比轴线暗**（同屏看就是两种线），
   *    这才是用户报「边框样式没和 Y 轴对齐」的实际观感来源。
   */
  --cc-axis-line-width: 1px;
  --cc-axis-line-color: #ffffff;
  position: relative;
  width: 100%;
  height: 100%;
  overflow: hidden;
  /*
   * R63 第 2 条：背景填充色 → 背景图。
   * 口径与通用侧 `.tech-dashboard.central-control-facade` 完全一致：
   * `background-color:#010913` + `url('/dashboard-bg.png')` + `cover` + `center` + `no-repeat`。
   * ⚠️ 必须用**展开属性**：`.tech-dashboard`（`tech-theme.css`）用 `background` 简写铺了 3 层渐变，
   *    只写 `background-image` 会留下它的底色，只写 `background` 会盖掉本行下面的长注释块。
   * ⚠️ 不用通用侧那两个 `!important`：本文件的作用域选择器（`.fixed-hmi-board[data-v-*]`）
   *    已经赢过 `.tech-dashboard`，加 `!important` 只会让后人更难覆盖。
   * ⚠️ `background-size/-position/-repeat` 都是 Chrome 1+ 属性，无兼容风险。
   */
  background-color: var(--hmi-background);
  background-image: url('/dashboard-bg.png');
  background-size: cover;
  background-position: center;
  background-repeat: no-repeat;
  color: #fff;
  padding-top: 12px;
}

/*
 * R63：快照状态浮层（`DashboardSnapshotStatusBanner`）自带 `top: 70px` —— 那是给**旧头部**
 * （实测 71.19px）校准的「从看板头下沿开始盖住主体区」。头部改成 112px 后，若不管它，
 * 浮层的半透明底色（`rgba(1,9,19,.72)`）会盖住头部下沿 42px，右上角日期/数据加载时间被压暗。
 * 这里只在本看板作用域内把它拉回头部下沿（不改共享组件 —— 它在已过审闭包 144 文件里）。
 * ⚠️ 选择器写成 `.dashboard-container > .snapshot-loading-overlay`：共享件自己的
 *    `.snapshot-loading-overlay[data-v-*]` 也是 (0,2,0)，同权重看源码顺序 —— 不可靠；
 *    多一层类名拿到 (0,3,0)，确定性胜出。
 * ⚠️ 必须带 `:not(.is-full-bleed)`：共享件的全屏态（`top:0`）是 (0,2,0)，会被上面那条
 *    无条件盖掉。本看板当前没传 `fullBleed`，但留着这个口子，将来开关一打开就是错位置。
 */
.fixed-hmi-board :deep(.dashboard-container > .snapshot-loading-overlay:not(.is-full-bleed)) {
  top: var(--hmi-header-height, 112px);
}

.dashboard-container {
  display: grid;
  width: 100%;
  height: 100%;
  /*
   * R53-②：页脚注释已移入左侧「项目参数信息」面板内，这里去掉原来的 24px 页脚行。
   * R63：头部行 88 → `--hmi-header-height`（112px，与「中控看板」一致）。
   * ⚠️ 只改这里有**一半是白改**：大屏直连路由下 `.dashboard-container` 被
   *    `ScreenLayout.vue` 的 `[data-canvas-profile='production-2k'] … { display:flex; flex-direction:column }`
   *    改成 flex 列，grid 行高整条失效（实测：模板写 88px 时头部实测只有 71.19px = 内容自然高度）——
   *    所以真正定高的是 `.reference-header` 自己的 `height/flex-basis`。
   *    Portal 预览态（不走 `ScreenLayout`）仍是 grid，本行在那里生效；两处都给 112px 才一致。
   */
  grid-template-rows: var(--hmi-header-height, 112px) minmax(0, 1fr);
  padding: 0 12px;
  box-sizing: border-box;
}

.reference-header {
  box-sizing: border-box;
  flex: 0 0 var(--hmi-header-height, 112px);
}

.customer-logo {
  /* R57：按比例放大（52 → 64），仍小于表头 88px 行高，且靠右排在文字之后，不会压到左侧文字。 */
  flex: 0 0 auto;
  width: 64px;
  height: 64px;
  object-fit: contain;
  /* R67（需求 1）：与左侧 MANUFACTURING OPS LOGO 一起下移 5px（理由见 `.reference-brand`）。 */
  transform: translateY(5px);
}

.reference-main {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  grid-template-rows: minmax(0, 1fr) minmax(0, 1fr);
  min-width: 0;
  min-height: 0;
  height: 100%;
  overflow: hidden;
  padding-top: 10px;
  box-sizing: border-box;
}

.reference-panel {
  min-width: 0;
  min-height: 0;
  overflow: hidden;
  /* 图表横纵外框与表格边框、X/Y 坐标轴共用 1px 白色线条。 */
  border: var(--cc-axis-line-width, 1px) solid var(--cc-axis-line-color, #ffffff);
  background: var(--hmi-panel);
  box-sizing: border-box;
}

.reference-panel h2 {
  margin: 0;
  color: #fff;
  /* R54：模块标题放大 2 个字号（21 → 23）。R61：数值入全局令牌，取值不变。 */
  /* R71：与表内「项目参数信息」标题（27px）一致 —— 见 `--cc-font-hmi-panel-title` 的注释（含原型实测）。 */
  font-size: var(--cc-font-hmi-panel-title, 27px);
  line-height: 1.2;
  font-weight: 700;
  text-align: center;
}

.summary-panel {
  display: flex;
  grid-column: 1;
  grid-row: 1;
  flex-direction: column;
  padding: 14px 14px 8px;
}

.summary-panel h2 {
  flex: 0 0 32px;
  /* R54：标题居中显示在坐标轴上方（原为左对齐）。 */
  text-align: center;
}

.project-panel {
  display: flex;
  flex-direction: column;
  grid-column: 1;
  grid-row: 2;
  align-items: stretch;
  justify-content: flex-start;
  /*
   * R53-②：注释文字要与右侧下半区柱状图的横轴在同一条线上。
   * 下半区图 grid.bottom = LINE_CHART_GRID_BOTTOM(56) + 两行类目文字(20+18) + margin(12)，
   * 轴线画布 y ≈ 1335；注释行高 22，本值让轴线落在文字竖直中心。
   * 画布固定 2560×1440 且 CSS px = 画布 px，所以用固定值即可，不需要媒体查询。
   * 实测量（2560×1440）：轴线 1335，注释中心 1337 —— 相差 2px，肉眼即一条线。
   */
  /*
   * R63：头部由 71.19 → 112px 后，主体两行各矮 20.4px、第 2 行顶边下移 20.4px；
   * 而右下柱图的横向轴线是**贴屏底**定位的（`grid.bottom` 56 + 类目两行），不随头部变化。
   * 注释在流内、位置只由「行顶边 + 上内边距 + 表高 + 注释间距」决定，所以必须把这三项收回到
   * 原来的绝对值上，否则注释会掉到轴线下方 ~20px（R53-② 的「注释与轴线同线」被打断）。
   * 实测量（2560×1440，改动前）：第 2 行顶边 760.59、表顶 772.59、表底 1319.59、注释框 1325.59–1347.59，
   * 轴线在画布 y = 1335（截图逐行扫描亮度峰值验证）。
   * R63 取值：12 → 0（本行）与 6 → 0（`--project-note-gap`），注释框回到 1328–1350、中心 1339，
   * 与轴线相差 4px（改动前 1.6px）—— 这是流内布局在 112px 头部下的最近解，见验收脚本断言。
   */
  padding: 0 14px var(--project-note-axis-offset);
  --project-note-axis-offset: 92px;
  /* R60：表格容器（547px）与注释之间的间距。R63：6 → 0（见上）。 */
  --project-note-gap: 0px;
  /*
   * R58-③（0927 用户口径：固定五行完整可见 + 行高一致 + 表头固定 + 超出可滑动）：
   * **行高只由这一个变量给出**，`thead th` 与 `tbody td` 共用（CDP 量二者高度必须相等）。
   * 7 行（标题行 + 列头行 + 5 行正文）× 78px + 1px 折叠边框 = 547px，就是容器的固定高度，
   * 详见 `.project-table-shell` 的 `height` 注释。
   */
  --project-table-row-height: 78px;
  --project-table-visible-rows: 7; /* 2 行表头 + 固定 5 行正文 */
}

/*
 * R53-① / R58-③：固定 5 行 —— 不足 5 行由空行补齐；超过 5 行则本容器内滚动。
 * 滚动条常驻但默认透明，鼠标移入才显形（Chrome 70 支持 ::-webkit-scrollbar）。
 * 表头（标题行 + 列头行）用 sticky 固定在容器顶部，滚动时只滚正文。
 * 不滚动时用 `overflow-y: hidden`：容器高度是布局取整值，保持 `auto` 会冒出一条 1px 的假滚动条。
 *
 * R60（用户反馈「第五行数据的底部线条缺失」）：本容器高度改由**本表自己给定**，
 * 不再交给行吸附 composable 回写（容器标了 `data-detail-row-snap="managed"` / `data-fixed-body-rows="5"`）。
 * 原因：composable 的公式只算「表头（2×78）+ 5 行×78 = 546px」，
 * 而 `border-collapse: collapse` 的表格首行顶边、末行底边各在行盒外占 0.5px，
 * 7 行实际占 7×78+1 = **547px** —— 回写的 inline `height/max-height/min-height` 会把末行底边框裁掉 0.5px。
 * 实测（2560×1440、注入 7 条项目参数）：容器内高 547，第 5 行底边完整可见；
 * 「≤ 5 行」分支同样 547（表刚好铺满，`overflow-y:hidden` 不出假滚动条）。
 */
/*
 * R68（需求 3）：表头固定在容器顶部，**只有正文那一张表在内部滚动**。
 *
 * 高度账（两处折叠边框 +1）：表头 2 行 `78×2 + 1 = 157`，正文视口 `78×5 + 1 = 391`
 *   → 总 `78 × 7 + 2 = 548`。R60 的「第 5 行底边框必须完整可见」因此仍然成立
 *   （视口 391 = 5 行 + 1px 折叠边框，无溢出、无假滚动条）。
 */
.project-table-shell {
  display: flex;
  flex: 0 0 auto;
  width: 100%;
  flex-direction: column;
  height: calc(
    var(--project-table-row-height) * var(--project-table-visible-rows, 7) + 2px
  );
  max-height: calc(
    var(--project-table-row-height) * var(--project-table-visible-rows, 7) + 2px
  );
  overflow: hidden;
}

.project-table--head {
  flex: 0 0 auto;
}

/* 表头与正文的交界只留一条线：正文首行的上边框去掉，保留下方表格的底边框。 */
.project-table--body tbody tr:first-child td {
  border-top: 0;
}

.project-table-viewport {
  flex: 1 1 auto;
  min-height: 0;
  overflow-y: auto;
  overflow-x: hidden;
}

/*
 * R70（用户口径）：**滚动条隐藏** —— 表格本来就一直自动上下滚动，不需要可见滚动条。
 *
 * 改前是「常驻但透明、鼠标移入显形」；现在整条隐藏（鼠标滚轮/触控板照常可滚，
 * 自动滚动照常在鼠标移出后继续）。
 *
 * ⚠️ 隐藏滚动条还有一个**布局副作用**，正是本轮要的：Windows/Linux 的经典滚动条会占
 *    约 15px 内容宽 → 正文表比表头表窄 15px → 列线再错开 15px。隐藏后两者等宽。
 * ⚠️ `::-webkit-scrollbar` 是 WebKit/Blink 专有伪元素（Chrome 70 支持），
 *    `display: none` 与 `width: 0` 双写以覆盖两种实现路径。
 */
.project-table-viewport::-webkit-scrollbar {
  display: none;
  width: 0;
  height: 0;
}

/*
 * R53-② / R60：注释与右侧下半区柱状图的横轴同线。（轴线画布 y≈1335，注释行高 22 → 注释框 1325–1347。）
 *
 * R60：注释**保持在流内**，只在固定高度的表格容器之后加 `--project-note-gap`：
 *  - 表格容器两个分支现在恒为 547px，所以「>5 行可滚动」与「≤ 5 行」下注释落在同一 y（R53-② 的调校值）；
 *    修好之前「可滚动」分支的容器被行吸附回写成 546px，注释会跟着上移 6.4px、与横轴错位；
 *  - 留在流内 → 面板被状态横幅压矮时，注释只会**跟着往下走**（落进 padding 留白带），
 *    不会反过来盖住第 5 行。（试过绝对定位：面板矮 20px 时注释会压到第 5 行单元格上，实测重叠 14px。）
 */
.project-note {
  flex: 0 0 auto;
  margin: var(--project-note-gap) 0 0;
  color: #fff;
  font-size: 15px;
  line-height: 22px;
  white-space: nowrap;
}

.project-table {
  width: 100%;
  /*
   * R58-③：整表高度 = 行数 × 行高（`height: auto`）。
   * ⚠️ 不能用 `height: 100%`：容器比内容高时，浏览器只会把多余高度摊给正文行，
   * 表头 78px / 正文 79.1px 就不一致了（实测过）。固定 5 行本身已完整可见。
   */
  height: auto;
  table-layout: fixed;
  border-collapse: collapse;
  color: #fff;
  /* R53-③：表格文字与数值等比例放大（正文 14 → 21）。
     R67（需求 4）：统一到 `--cc-font-body` 令牌（值仍是 21，**不改值**，只是收口 + 给表头共用）。 */
  font-size: var(--cc-font-body, 21px);
  font-variant-numeric: tabular-nums;
}

/* R58-③：行高单一来源，表头行与正文行同高。 */
.project-table th,
.project-table td {
  height: var(--project-table-row-height);
  /* R76（需求 2）：与图内坐标轴同色同宽（令牌的说明见 `.fixed-hmi-board`）。 */
  border: var(--cc-axis-line-width, 1px) solid var(--cc-axis-line-color, #ffffff);
  padding: 0 8px;
  text-align: center;
  white-space: nowrap;
  line-height: 1.2;
}

.project-table thead tr:first-child th {
  font-size: 27px;
}

.project-table thead tr:nth-child(2) th {
  /* R67（需求 4「项目参数信息主体区域字体与表头字体大小保持一致」）：
     列头行 22 → 与正文同一个令牌（21）。改前表头比正文高 1px，是同一张表内的两档。
     ⚠️ 表名行（`tr:first-child` 27px）是**分区标题**不是列头，维持 R54 过审值不动。 */
  font-size: var(--cc-font-body, 21px);
}

.project-table tbody td {
  padding-top: 0;
  padding-bottom: 0;
}

/*
 * R58-③：标题区固定表头（两行都粘住）。`box-shadow` 补回 border-collapse 下粘住单元格丢失的底边线。
 *
 * R67（需求 7）：背景 `#313d5f` → **transparent**（与主体一致）。
 * R68（需求 3）：**永远透明** —— 用户明确「向下滚动时，表头也要透明」，
 *   而本轮同时上了自动滚动（一直处于「滚动中」），所以 R67 那个「滚动时才恢复实色带」的折中被去掉。
 *   ⚠️ 已知残留观感：两行表头是 `position: sticky`，滚上来的正文文字会从表头文字下方经过。
 *     这是用户明确指定的效果（保留表头位置 + 不要背景）；若要不重叠，只能用「表头随内容一起滚走」的方案，
 *     那会改变 R58-③ 已过审的「滚动时表头固定」交互，需产品裁定（已记录在 R68 文档）。
 *
 * 历史备注（R63 复核）：旧注释说 `#313d5f` 是「面板底色叠在画布底色上的合成色」——
 * 那个推导在面板透明化后已失效（现已不用该色值）。
 */
.project-table thead th {
  position: sticky;
  z-index: 2;
  background: transparent;
}

.project-table thead tr:first-child th {
  top: 0;
}

.project-table thead tr:nth-child(2) th {
  top: var(--project-table-row-height);
  /* R76：补回粘住层丢失的底边线，同样取坐标轴令牌（同色同宽）。 */
  box-shadow: inset 0 calc(0px - var(--cc-axis-line-width, 1px)) 0 var(--cc-axis-line-color, #ffffff);
}

/* Keep border geometry for layout; the screen layer uses the same physical pixels as chart axes. */
.has-screen-pixel-lines .project-table th,
.has-screen-pixel-lines .project-table td {
  border-color: transparent;
  box-shadow: none;
}

/*
 * R70：列宽的**唯一真值**（表头表与正文表共用一份 colgroup）。
 * 固定布局下 `<col>` 的宽度优先级高于任何单元格的 width，所以两份 colgroup 一挂，
 * 列线天然对齐（改前表头表首行是 colspan 标题行 → 被均分，与正文表错开 21.75px）。
 * ⚠️ 不要再把列宽写回 `th:nth-child(n)` / `td:nth-child(n)`：两处并存正是错位的成因。
 */
.project-table-cols col:nth-child(1) {
  width: 36%;
}

.project-table-cols col:nth-child(2) {
  width: 32%;
}

.project-table-cols col:nth-child(3) {
  width: 32%;
}

.line-panel {
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  border-left: 0;
}

.line-panel--top {
  grid-column: 2 / span 2;
  grid-row: 1;
}

.line-panel--bottom {
  grid-column: 2 / span 2;
  grid-row: 2;
  border-top: 0;
}

/* 仅保留 HMI 外框，移除相邻区域之间的内部分隔线。 */
.summary-panel,
.project-panel {
  border-right: 0;
}

.project-panel {
  border-top: 0;
}

.summary-panel,
.line-panel--top {
  border-bottom: 0;
}

.line-panel-heading {
  position: relative;
  display: flex;
  flex: 0 0 48px;
  align-items: center;
  /* R54：标题居中显示在坐标轴上方 —— 用绝对定位把图例移出流，避免图例把标题挤偏。 */
  justify-content: center;
  padding: 0 18px;
}

.line-panel-heading h2 {
  flex: 0 1 auto;
  text-align: center;
}

.summary-panel h2,
.line-panel-heading h2 {
  transform: translateY(var(--hmi-panel-title-offset, 12px));
}

.reference-legend {
  position: absolute;
  top: 50%;
  right: 18px;
  display: flex;
  transform: translateY(-50%);
  align-items: center;
  gap: 15px;
  color: #eef7ff;
  /* R68（需求 4）：图例文字也属于「各线体累计实时达成情况」这块，与项目参数信息同字号（21）。 */
  font-size: var(--cc-font-body, 21px);
  white-space: nowrap;
}

.reference-legend span {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

.legend-target {
  width: 16px;
  height: 4px;
  background: #fff;
}

.legend-dot {
  width: 12px;
  height: 12px;
  border-radius: 50%;
}

.legend-success {
  background: #6fd3ad;
}

.legend-warning {
  background: #f1cf51;
}

.legend-danger {
  background: #fa8689;
}

.chart-container {
  flex: 1;
  min-width: 0;
  min-height: 0;
}

.chart-container :deep(.base-chart) {
  width: 100%;
  height: 100%;
}
</style>
