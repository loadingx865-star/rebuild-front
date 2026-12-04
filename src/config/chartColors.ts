/**
 * ECharts 统一调色板。
 *
 * 图表代码只消费这里的角色色，不在 option 中散落品牌色和状态色。
 * 这样可以统一大屏的层级、可读性和异常语义，同时不影响现有数据结构。
 */
export const chartColors: Record<string, string> = {
  /** 页面 / 面板底色 */
  background: '#020913',
  surface: '#051F3F',
  border: '#06679F',
  /** 坐标轴标签 / 次级文字；保留旧字段名兼容现有看板 */
  textPrimary: '#EEF7FF',
  textSecondary: '#C7D6E4',
  textMuted: '#7798B5',
  /** 标题、Tooltip 数值等高亮文字 */
  textLight: '#FFFFFF',
  white: '#fff',
  /** 品牌与信息层 */
  primary: '#117CFF',
  primaryLight: '#02D7E9',
  accent: '#02D7E9',
  info: '#02D7E9',
  neutral: '#8EA8C5',
  /** 固定业务语义：达成、预警、异常 */
  success: '#44E271',
  warning: '#FFB21A',
  danger: '#FF4236',
  /** 空数据和禁用态，不与异常红色混用 */
  empty: '#6D8499',
}

/**
 * 线体看板 ECharts 的真实数据序列色。
 *
 * 与 CSS 结构色分离：边框和聚焦用 #087DF0 / #00D8F3，柱线数据严格复用
 * ProductionDashboardRenderer 中的 #117CFF / #02D7E9 / #FFC400。
 */
export const lineChartPalette = {
  primary: '#117CFF',
  accent: '#02D7E9',
  target: '#FFC400',
  stationTarget: '#F0A400',
} as const

export type ChartGradientStop = { offset: number; color: string }

export const chartGradients: Record<string, ChartGradientStop[]> = {
  green: [
    { offset: 0, color: chartColors.success },
    { offset: 1, color: '#16A34A' },
  ],
  amber: [
    { offset: 0, color: chartColors.warning },
    { offset: 1, color: '#E68A00' },
  ],
  blue: [
    { offset: 0, color: lineChartPalette.primary },
    { offset: 1, color: lineChartPalette.accent },
  ],
  red: [
    { offset: 0, color: chartColors.danger },
    { offset: 1, color: '#F03525' },
  ],
  cyan: [
    { offset: 0, color: chartColors.accent },
    { offset: 1, color: chartColors.primaryLight },
  ],
}

export const chartRgba: Record<string, string> = {
  cardBg: 'rgba(3, 20, 43, 0.9)',
  cardBorder: 'rgba(6, 103, 159, 0.92)',
  axisLine: 'rgba(18, 92, 141, 0.6)',
  splitLine: 'rgba(22, 115, 175, 0.28)',
  markLine: 'rgba(255, 193, 74, 0.42)',
  tooltipBg: 'rgba(2, 9, 19, 0.96)',
  tooltipBorder: 'rgba(8, 118, 190, 0.56)',
  crosshair: 'rgba(2, 215, 233, 0.48)',
  accentSoft: 'rgba(2, 215, 233, 0.2)',
  barTrack: 'rgba(7, 29, 55, 0.72)',
  empty: 'rgba(109, 132, 153, 0.72)',
  successSoft: 'rgba(68, 226, 113, 0.14)',
  warningSoft: 'rgba(255, 178, 26, 0.16)',
  dangerSoft: 'rgba(255, 66, 54, 0.14)',
}

/** 多系列图表的稳定视觉顺序；语义状态色仅由业务 option 显式指定，避免大面积红绿抢占信息层级。 */
export const seriesPalette: string[] = [
  lineChartPalette.primary,
  lineChartPalette.accent,
  lineChartPalette.target,
  '#4FA8FF',
  '#61E6F7',
  '#1983D5',
  '#7CB9FF',
  '#6BD5E5',
  chartColors.neutral,
  '#C8D7E7',
]

/**
 * hex 转 rgba。
 * @example hexToRgba('#1890FF', 0.3) → 'rgba(24, 144, 255, 0.3)'
 */
export function hexToRgba(hex: string, alpha: number): string {
  const normalized = hex.trim().replace(/^#/, '')
  const expanded =
    normalized.length === 3
      ? normalized
          .split('')
          .map((part) => `${part}${part}`)
          .join('')
      : normalized.slice(0, 6)

  if (!/^[0-9a-f]{6}$/i.test(expanded)) {
    return hex
  }

  const r = Number.parseInt(expanded.slice(0, 2), 16)
  const g = Number.parseInt(expanded.slice(2, 4), 16)
  const b = Number.parseInt(expanded.slice(4, 6), 16)
  return `rgba(${r}, ${g}, ${b}, ${alpha})`
}
