<script setup lang="ts">
import { computed, nextTick, onActivated, onDeactivated, onMounted, onUnmounted, shallowRef, watch } from 'vue'
import { useChartResize } from '@/hooks/useChartResize'
import { initEChart } from '@/plugins/echarts'
import { getDisplayFullscreenElement } from '@/utils/displayFullscreen'
import { fitProportionalGauge } from '@/chart/proportionalGauge'
import ScreenPixelAxes from './ScreenPixelAxes.vue'
import type { ECharts, EChartsOptionType } from '@/plugins/echarts'
import {
  applyDashboardChartVisualPreset,
  type DashboardChartVisualPreset,
} from '@/chart/dashboardTheme'

type GaugeFitMode = 'auto' | 'contained-semicircle' | 'proportional'

// The screen layer is a sibling so ECharts cannot clear Vue's anchors when it creates its canvas.
defineOptions({ inheritAttrs: false })

const props = withDefaults(
  defineProps<{
    option: EChartsOptionType
    width?: string | number
    height?: string | number
    notMerge?: boolean
    visualPreset?: DashboardChartVisualPreset
    gaugeFit?: GaugeFitMode
    screenPixelAxes?: boolean
    renderer?: 'canvas' | 'svg'
  }>(),
  {
    width: '100%',
    height: '100%',
    notMerge: false,
    visualPreset: 'default',
    gaugeFit: 'auto',
    screenPixelAxes: false,
    renderer: 'canvas',
  },
)

const chartHostRef = shallowRef<HTMLDivElement | null>(null)
const chartInstance = shallowRef<ECharts | null>(null)
let lifecycleActive = true
let setOptionTaskId = 0
let lastAppliedFingerprint = ''
let lastAppliedOptionSnapshot: EChartsOptionType | null = null

const toCssSize = (value: string | number): string =>
  typeof value === 'number' ? `${value}px` : value

const resolveChartTooltipAppendTarget = (host: HTMLElement | null): HTMLElement => {
  if (!host) return document.body

  const fullscreenElement = getDisplayFullscreenElement()
  if (fullscreenElement instanceof HTMLElement && fullscreenElement.contains(host)) {
    return fullscreenElement
  }

  return (
    host.closest('.portal-display-root')
    ?? host.closest('.screen-layout-viewport')
    ?? host.closest('.tech-dashboard')
    ?? document.body
  )
}

const shouldPatchTooltipAppendTarget = (appendTo: unknown, appendToBody: unknown): boolean =>
  appendTo === 'body'
  || appendTo === document.body
  || appendToBody === true
  || appendTo === undefined

const patchTooltipAppendTarget = (option: EChartsOptionType): EChartsOptionType => {
  const record = option as Record<string, unknown>
  const tooltip = record.tooltip
  if (!tooltip) return option

  const patchOne = (item: unknown): unknown => {
    if (!item || typeof item !== 'object') return item
    const tooltipRecord = item as Record<string, unknown>
    if (!shouldPatchTooltipAppendTarget(tooltipRecord.appendTo, tooltipRecord.appendToBody)) {
      return item
    }

    return {
      ...tooltipRecord,
      appendTo: () => resolveChartTooltipAppendTarget(chartHostRef.value),
      appendToBody: false,
    }
  }

  if (Array.isArray(tooltip)) {
    return { ...record, tooltip: tooltip.map(patchOne) } as EChartsOptionType
  }

  return { ...record, tooltip: patchOne(tooltip) } as EChartsOptionType
}

const chartStyle = computed(() => ({
  width: toCssSize(props.width),
  height: toCssSize(props.height),
}))

const resolvedOption = computed<EChartsOptionType>(() =>
  patchTooltipAppendTarget(
    applyDashboardChartVisualPreset(props.option, props.visualPreset),
  ),
)

const deepCloneOption = <T>(source: T, cache = new WeakMap<object, unknown>()): T => {
  if (typeof source === 'function' || source === null || typeof source !== 'object') {
    return source
  }

  if (source instanceof Date) {
    return new Date(source.getTime()) as T
  }

  if (source instanceof RegExp) {
    return new RegExp(source.source, source.flags) as T
  }

  const cached = cache.get(source as object)
  if (cached) {
    return cached as T
  }

  const target: unknown = Array.isArray(source) ? [] : {}
  cache.set(source as object, target)

  Object.keys(source as Record<string, unknown>).forEach((key) => {
    ;(target as Record<string, unknown>)[key] = deepCloneOption(
      (source as Record<string, unknown>)[key],
      cache,
    )
  })

  return target as T
}

const createOptionFingerprint = (option: EChartsOptionType, notMerge: boolean): string => {
  const seen = new WeakSet<object>()

  const normalize = (value: unknown): unknown => {
    if (typeof value === 'function') {
      return `__fn__${value.toString()}`
    }

    if (value instanceof Date) {
      return `__date__${value.toISOString()}`
    }

    if (value instanceof RegExp) {
      return `__regexp__${value.toString()}`
    }

    if (!value || typeof value !== 'object') {
      return value
    }

    if (seen.has(value as object)) {
      return '__circular__'
    }
    seen.add(value as object)

    if (Array.isArray(value)) {
      return value.map((item) => normalize(item))
    }

    const result: Record<string, unknown> = {}
    Object.keys(value as Record<string, unknown>)
      .sort()
      .forEach((key) => {
        result[key] = normalize((value as Record<string, unknown>)[key])
      })

    return result
  }

  return `${notMerge ? '1' : '0'}:${JSON.stringify(normalize(option))}`
}

const createOptionPatch = (previous: unknown, next: unknown): unknown => {
  if (Object.is(previous, next)) {
    return undefined
  }

  const isPrevObject = !!previous && typeof previous === 'object'
  const isNextObject = !!next && typeof next === 'object'

  if (!isPrevObject || !isNextObject) {
    return deepCloneOption(next)
  }

  if (Array.isArray(previous) || Array.isArray(next)) {
    if (!Array.isArray(previous) || !Array.isArray(next)) {
      return deepCloneOption(next)
    }

    if (previous.length !== next.length) {
      return deepCloneOption(next)
    }

    for (let i = 0; i < next.length; i += 1) {
      if (createOptionPatch(previous[i], next[i]) !== undefined) {
        return deepCloneOption(next)
      }
    }

    return undefined
  }

  const prevRecord = previous as Record<string, unknown>
  const nextRecord = next as Record<string, unknown>
  const patchRecord: Record<string, unknown> = {}
  const allKeys = new Set([...Object.keys(prevRecord), ...Object.keys(nextRecord)])

  allKeys.forEach((key) => {
    if (!(key in nextRecord)) {
      patchRecord[key] = null
      return
    }

    const childPatch = createOptionPatch(prevRecord[key], nextRecord[key])
    if (childPatch !== undefined) {
      patchRecord[key] = childPatch
    }
  })

  return Object.keys(patchRecord).length > 0 ? patchRecord : undefined
}

/**
 * 顶层 key「上一版有、这一版没有」——即该组件/配置被移除。
 *
 * ⚠️ 这种情况不能只依赖 `createOptionPatch()` 写出的 `key: null`：
 * ECharts 的 normalMerge 会把 `null` 归一成空数组参与 `mappingToExists`，
 * 已存在的组件随后走 `componentModel.mergeOption({})` **原样保留、不会销毁**。
 * 实测 `graphic` 因此残留 —— 主题在空数据时注入的「暂无数据」占位图层，
 * 在数据到达后仍盖在图表上（如线体人员出勤看板的状态分布环形图）。
 * 详见 `safeSetOption()` 里改用 notMerge 的处理。
 */
const hasRemovedTopLevelKey = (previous: unknown, next: unknown): boolean => {
  if (!previous || !next || typeof previous !== 'object' || typeof next !== 'object') return false
  if (Array.isArray(previous) || Array.isArray(next)) return false
  const nextRecord = next as Record<string, unknown>
  return Object.keys(previous as Record<string, unknown>).some((key) => !(key in nextRecord))
}

const safeSetOption = async (option: EChartsOptionType, notMerge = props.notMerge): Promise<void> => {
  if (!lifecycleActive) return
  const taskId = ++setOptionTaskId
  await nextTick()

  if (!lifecycleActive || taskId !== setOptionTaskId || !chartInstance.value) {
    return
  }

  const fingerprint = createOptionFingerprint(option, notMerge)
  if (fingerprint === lastAppliedFingerprint) {
    return
  }

  const clonedOption = deepCloneOption(option)

  if (notMerge || !lastAppliedOptionSnapshot) {
    chartInstance.value.setOption(clonedOption, true)
    lastAppliedOptionSnapshot = clonedOption
    lastAppliedFingerprint = fingerprint
    return
  }

  const optionPatch = createOptionPatch(lastAppliedOptionSnapshot, clonedOption)
  if (optionPatch === undefined) {
    lastAppliedFingerprint = fingerprint
    return
  }

  // 顶层 key 被移除时不能走 normalMerge（`key: null` 不会销毁已有组件，见上方注释），
  // 与 resize 通道一致，改为 notMerge 全量替换，确保被删掉的组件真正移除。
  if (hasRemovedTopLevelKey(lastAppliedOptionSnapshot, clonedOption)) {
    chartInstance.value.setOption(clonedOption, true)
  } else {
    chartInstance.value.setOption(optionPatch as EChartsOptionType, false)
  }
  lastAppliedOptionSnapshot = clonedOption
  lastAppliedFingerprint = fingerprint
}

const resizeChart = () => {
  if (!lifecycleActive || !chartInstance.value) return
  chartInstance.value.resize()
  void safeSetOption(adaptGaugeRadius(resolvedOption.value), props.notMerge)
}

useChartResize({
  resize: resizeChart,
  container: () => chartHostRef.value,
})


const adaptGaugeRadius = (option: EChartsOptionType): EChartsOptionType => {
  if (!chartHostRef.value) return option

  const dom = chartHostRef.value
  const width = dom.clientWidth
  const height = dom.clientHeight

  if (width <= 0 || height <= 0) return option
  if (props.gaugeFit === 'proportional') return fitProportionalGauge(option, width, height)

  const optionObj = option as Record<string, unknown>
  if (!optionObj.series) return option

  const series = Array.isArray(optionObj.series) ? optionObj.series : [optionObj.series]
  const adaptedSeries = series.map((s: Record<string, unknown>) => {
    if (s.type === 'gauge') {
      const adapted = { ...s }
      const radius = s.radius

      const isSemicircle = s.startAngle === 180 && s.endAngle === 0
      if (props.gaugeFit === 'contained-semicircle' && isSemicircle) {
        const maximumRadius = Math.min((width - 16) / 2, height - 16, 240)
        const gaugeRadius = Math.max(20, Math.floor(maximumRadius))
        const centerY = Math.min(
          height - 8,
          gaugeRadius + Math.max(8, Math.round(height * 0.12)),
        )

        adapted.radius = gaugeRadius
        adapted.center = ['50%', `${Math.round((centerY / height) * 100)}%`]
        return adapted
      }

      const maxRadius = Math.min(width * 0.47, height * 0.72, 180)
      const gaugeRadius = Math.max(36, Math.floor(maxRadius))
      adapted.radius = radius == null || radius === 'auto' ? gaugeRadius : radius
      adapted.center = s.center ?? ['50%', '88%']
      return adapted
    }
    return s
  })

  return { ...optionObj, series: adaptedSeries } as EChartsOptionType
}

const initChart = () => {
  if (!chartHostRef.value || chartInstance.value) {
    return
  }

  chartInstance.value = initEChart(chartHostRef.value, undefined, { renderer: props.renderer })
  const adaptedOption = adaptGaugeRadius(resolvedOption.value)
  void safeSetOption(adaptedOption, props.notMerge)

  
}

onMounted(() => {
  initChart()
})

// 按引用监听三个输入（不再 deep）：看板侧每个轮询 tick 都会重建 option 对象，
// 内容不变时靠 safeSetOption 的指纹短路跳过 setOption；内容变了按指纹差异更新。
// 原 deep 监听每次触发都要逐叶遍历整棵选项树（含全部系列数据）——多图大屏每
// 10s tick 的 CPU 大头之一（性能优化 A2）。
watch(
  [() => props.option, () => props.visualPreset, () => props.gaugeFit],
  () => {
    if (!lifecycleActive) return
    const adaptedOption = adaptGaugeRadius(resolvedOption.value)
    void safeSetOption(adaptedOption, props.notMerge)
  },
)

watch(
  () => props.notMerge,
  () => {
    if (!lifecycleActive) return
    void safeSetOption(adaptGaugeRadius(resolvedOption.value), props.notMerge)
  },
)

watch(
  () => [props.width, props.height],
  async () => {
    await nextTick()
    resizeChart()
  },
)

onDeactivated(() => {
  lifecycleActive = false
  setOptionTaskId += 1
})
onActivated(() => {
  if (lifecycleActive) return
  lifecycleActive = true
  resizeChart()
  void safeSetOption(adaptGaugeRadius(resolvedOption.value), props.notMerge)
})
onUnmounted(() => {
  lifecycleActive = false
  setOptionTaskId += 1
  
  chartInstance.value?.dispose()
  chartInstance.value = null
  lastAppliedOptionSnapshot = null
})

defineExpose({
  resize: resizeChart,
  safeSetOption,
  getInstance: () => chartInstance.value,
})
</script>

<template>
  <div ref="chartHostRef" v-bind="$attrs" class="base-chart" :style="chartStyle" />
  <ScreenPixelAxes v-if="screenPixelAxes" :chart="chartInstance" />
</template>

<style scoped>
.base-chart {
  min-width: 0;
  width: 100%;
  height: 100%;
}
</style>
