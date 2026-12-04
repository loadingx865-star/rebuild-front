export type DashboardLoadingPhase =
  | 'init'
  | 'connecting'
  | 'loading_meta'
  | 'fetching_data'
  | 'warming_up'
  | 'processing'
  | 'complete'

export type LoadingTimelineStepStatus = 'pending' | 'active' | 'done'

export interface LoadingTimelineStep {
  id: string
  label: string
  status: LoadingTimelineStepStatus
}

export interface DashboardLoadingMachineInput {
  enabled: boolean
  sessionStartedAt: number
  now: number
  isWarming: boolean
  isQueueBusy: boolean
  completionMode: 'none' | 'processing' | 'complete'
}

export interface DashboardLoadingMachineSnapshot {
  phase: DashboardLoadingPhase
  progress: number
  label: string
  hint: string
  timeline: LoadingTimelineStep[]
}

const phaseOrder: DashboardLoadingPhase[] = [
  'init', 'connecting', 'loading_meta', 'fetching_data', 'warming_up', 'processing', 'complete',
]

/** 阶段只决定文案 / 时间线 / 配色，**不再限制进度上限**。 */
const phaseLabels: Record<DashboardLoadingPhase, string> = {
  init: '初始化',
  connecting: '正在连接数据服务...',
  loading_meta: '正在加载看板配置...',
  fetching_data: '正在获取实时数据...',
  warming_up: '数据正在初始化',
  processing: '正在渲染看板...',
  complete: '数据加载完成',
}

/**
 * 期望总加载时长：15s。
 *
 * 进度按**时间锚点**连续推进，而不是「每个阶段涨到上限后停住」：
 *   · 0–15s 按锚点线性插值，段速度逐段递减但始终 > 0，不会出现卡在 30%/65% 的等待感；
 *   · 15s 时到 94%，之后进入超时缓行区，缓慢逼近 99% —— 数据没到之前**永远不显示 100%**；
 *   · 100% 只由真实数据到达后的 processing/complete 收尾动画触发。
 */
export const DASHBOARD_EXPECTED_LOADING_MS = 15_000
const OVERRUN_START_PROGRESS = 94
const OVERRUN_ASYMPTOTE = 99
const OVERRUN_TAU_MS = 6_000

/**
 * 15s 内的进度锚点 `[毫秒, 百分比]`。
 *
 * 速度表（%/s）：13.3 → 12 → 11.4 → 10 → 8.7 → 7.5 → 6 → 5 → 4 → 2.7。
 * 前段快速起步让用户立刻看到变化，后段逐渐放慢，但**任何一段都不会归零**。
 * 锚点之间是线性插值，速度只在锚点处变化；100ms tick + CSS width 过渡负责抹平折点。
 *
 * 兼容性：只是普通数组 + Math.exp，Chrome 70 原生支持，无需 polyfill。
 */
const progressAnchors: ReadonlyArray<readonly [number, number]> = [
  [0, 0],
  [300, 4],
  [900, 11],
  [1_500, 18],
  [2_500, 28],
  [4_000, 41],
  [6_000, 56],
  [8_000, 68],
  [10_000, 78],
  [12_000, 86],
  [15_000, 94],
]

/** 完成收尾：processing 用 220ms 吞掉剩余进度，complete 再用 320ms 落到 100%。 */
const PROCESSING_TARGET = 98
const PROCESSING_EASE_MS = 220
const COMPLETE_TARGET = 100
const COMPLETE_EASE_MS = 320

/** 早期阶段的判定阈值，与进度锚点前 2s 的分段对齐。 */
const CONNECTING_AT_MS = 300
const LOADING_META_AT_MS = 900
const FETCHING_DATA_AT_MS = 2_000

const timelineDefinitions = [
  { id: 'connect', label: '连接服务' },
  { id: 'meta', label: '加载配置' },
  { id: 'fetch', label: '获取实时数据' },
  { id: 'render', label: '完成渲染' },
] as const

function phaseIndex(phase: DashboardLoadingPhase) {
  return phaseOrder.indexOf(phase)
}

function resolvePhase(input: DashboardLoadingMachineInput): DashboardLoadingPhase {
  if (!input.enabled) return 'init'
  if (input.completionMode === 'complete') return 'complete'
  if (input.completionMode === 'processing') return 'processing'
  if (input.isWarming) return 'warming_up'
  const elapsed = Math.max(0, input.now - input.sessionStartedAt)
  if (elapsed < CONNECTING_AT_MS) return 'init'
  if (elapsed < LOADING_META_AT_MS) return 'connecting'
  if (elapsed < FETCHING_DATA_AT_MS) return 'loading_meta'
  return 'fetching_data'
}

function timeline(phase: DashboardLoadingPhase): LoadingTimelineStep[] {
  const activeIndex = phase === 'loading_meta' ? 1 : phase === 'fetching_data' || phase === 'warming_up' ? 2 : phase === 'processing' || phase === 'complete' ? 3 : 0
  return timelineDefinitions.map((step, index) => ({
    ...step,
    status: index < activeIndex ? 'done' : index === activeIndex ? 'active' : 'pending',
  }))
}

function interpolateProgress(elapsedMs: number): number {
  if (elapsedMs <= 0) return progressAnchors[0][1]
  for (let index = 1; index < progressAnchors.length; index += 1) {
    const current = progressAnchors[index]
    if (elapsedMs > current[0]) continue
    const previous = progressAnchors[index - 1]
    const span = current[0] - previous[0]
    if (span <= 0) return current[1]
    const ratio = (elapsedMs - previous[0]) / span
    return previous[1] + (current[1] - previous[1]) * ratio
  }
  return OVERRUN_START_PROGRESS
}

/**
 * 15s 内按锚点走；超过 15s 后指数缓行：
 *   20s ≈ 96.4%，30s ≈ 98.6%，40s 之后贴住 99%。
 * 曲线导数始终为正，所以界面上的整数百分比会一直有小幅变化，
 * 同时 shimmer 动画继续提示「仍在加载」。
 */
function estimateProgress(elapsedMs: number): number {
  if (elapsedMs <= DASHBOARD_EXPECTED_LOADING_MS) return interpolateProgress(elapsedMs)
  const overrunMs = elapsedMs - DASHBOARD_EXPECTED_LOADING_MS
  const creep = (1 - Math.exp(-overrunMs / OVERRUN_TAU_MS)) * (OVERRUN_ASYMPTOTE - OVERRUN_START_PROGRESS)
  return Math.min(OVERRUN_ASYMPTOTE, OVERRUN_START_PROGRESS + creep)
}

/** easeOutCubic：起步快、收尾稳，替代对 settleMs 的指数逼近。 */
function easeOutCubic(ratio: number): number {
  const clamped = Math.min(1, Math.max(0, ratio))
  const inverse = 1 - clamped
  return 1 - inverse * inverse * inverse
}

export function createDashboardLoadingStateMachine() {
  let phase: DashboardLoadingPhase = 'init'
  let phaseEnteredAt = 0
  let progress = 0
  /** 进入收尾阶段那一刻的进度，避免快速加载时从 20% 直接跳到 90%。 */
  let processingEntryProgress = 0
  let completionEntryProgress = 0

  function reset(now = Date.now()) {
    phase = 'init'
    phaseEnteredAt = now
    progress = 0
    processingEntryProgress = 0
    completionEntryProgress = 0
  }

  function tick(input: DashboardLoadingMachineInput): DashboardLoadingMachineSnapshot {
    if (!input.enabled) {
      phase = 'init'
      progress = 0
      return { phase, progress, label: phaseLabels.init, hint: '', timeline: timeline('init') }
    }

    const target = resolvePhase(input)
    if (phaseIndex(target) >= phaseIndex(phase) && target !== phase) {
      if (target === 'processing') processingEntryProgress = progress
      if (target === 'complete') completionEntryProgress = progress
      phase = target
      phaseEnteredAt = input.now
    }

    const phaseElapsed = Math.max(0, input.now - phaseEnteredAt)
    let nextProgress: number
    if (phase === 'processing') {
      nextProgress = processingEntryProgress
        + (PROCESSING_TARGET - processingEntryProgress) * easeOutCubic(phaseElapsed / PROCESSING_EASE_MS)
    } else if (phase === 'complete') {
      nextProgress = completionEntryProgress
        + (COMPLETE_TARGET - completionEntryProgress) * easeOutCubic(phaseElapsed / COMPLETE_EASE_MS)
    } else {
      const sessionElapsed = input.sessionStartedAt > 0
        ? Math.max(0, input.now - input.sessionStartedAt)
        : 0
      nextProgress = estimateProgress(sessionElapsed)
    }
    // 只增不减：阶段切换、计时器抖动都不会让进度条倒退。
    progress = Math.max(progress, Math.min(100, nextProgress))

    const sessionElapsed = input.sessionStartedAt > 0
      ? Math.max(0, input.now - input.sessionStartedAt)
      : 0
    const queueLabel = input.isQueueBusy && input.completionMode === 'none'
      ? '正在排队获取数据...'
      : phaseLabels[phase]
    const hint = input.completionMode !== 'none'
      ? ''
      : sessionElapsed >= 30_000
        ? '首次加载可能需要更长时间'
        : sessionElapsed >= DASHBOARD_EXPECTED_LOADING_MS
          ? '数据仍在处理中，请稍候'
          : sessionElapsed >= 10_000
            ? '正在等待数据服务响应...'
            : ''
    return { phase, progress, label: queueLabel, hint, timeline: timeline(phase) }
  }

  return { reset, tick }
}
