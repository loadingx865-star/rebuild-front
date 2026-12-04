import type { EChartsOptionType } from '@/plugins/echarts'

export type EnvironmentMetric = 'temperature' | 'humidity'
export type EnvironmentGaugeLayout = 'default' | 'standard-line'

// 客户附件《温湿度(1).txt》的默认六个边界；当前 environment 接口只提供实测值。
const ranges = {
  temperature: { bounds: [18, 20, 21, 25, 26, 28], splits: 5, label: '温度', unit: '°C' },
  humidity: { bounds: [30, 45, 46, 59, 60, 70], splits: 4, label: '湿度', unit: 'RH' },
} as const

export function environmentGaugeOption(
  value: number | null,
  type: EnvironmentMetric,
  layout: EnvironmentGaugeLayout = 'default',
): EChartsOptionType {
  const { bounds: [min, warningLow, normalLow, normalHigh, warningHigh, max], splits, label, unit } = ranges[type]
  const red = '#ff0000'
  const yellow = '#ffff00'
  const green = '#00ff00'
  const isStandardLine = layout === 'standard-line'
  const titleFontSize = isStandardLine ? 20 : 13
  const color = value === null ? '#9fb2c4'
    : value > normalLow && value <= normalHigh ? green
      : (value > warningLow && value <= normalLow) || (value > normalHigh && value <= warningHigh) ? yellow
        : red

  return {
    animation: false,
    series: [{
      type: 'gauge',
      min,
      max,
      splitNumber: splits,
      startAngle: 205,
      endAngle: -25,
      // 为指针下方的数值和名称留出空间，紧凑卡片中也不裁切。
      center: ['50%', isStandardLine ? '54%' : '60%'],
      radius: isStandardLine ? '80%' : '94%',
      axisLine: {
        lineStyle: {
          width: 10,
          color: [
            [(warningLow - min) / (max - min), red],
            [(normalLow - min) / (max - min), yellow],
            [(normalHigh - min) / (max - min), green],
            [(warningHigh - min) / (max - min), yellow],
            [1, red],
          ],
        },
      },
      // 进度弧会覆盖阈值色带，只用指针表示实测值。
      progress: { show: false },
      pointer: { width: 5, length: isStandardLine ? '50%' : '58%', itemStyle: { color } },
      axisTick: { distance: -18, length: 5, lineStyle: { color: '#7f9db8', width: 1 } },
      splitLine: { distance: -20, length: 10, lineStyle: { color: '#b6c9db', width: 1 } },
      axisLabel: { distance: -4, color: '#ffffff', fontSize: isStandardLine ? 14 : 12 },
      detail: {
        valueAnimation: false,
        // 数值下移，避开指针轴心；名称同步下移，为紧凑卡片保留文字间距。
        offsetCenter: [0, isStandardLine ? '52%' : '45%'],
        color,
        fontSize: isStandardLine ? 32 : 25,
        // 单位放在下方名称的括号中；湿度读数保留百分号。
        formatter: type === 'humidity' ? '{value}%' : '{value}',
      },
      // 名称和括号保持白色，仅括号内的单位跟随读数状态颜色。
      title: {
        offsetCenter: [0, isStandardLine ? '98%' : '75%'],
        color: '#ffffff',
        align: 'center',
        rich: { unit: { color, fontSize: titleFontSize, verticalAlign: 'middle' } },
        fontSize: titleFontSize,
      },
      data: value === null ? [] : [{ value, name: `${label}({unit|${unit}})` }],
    }],
  }
}
