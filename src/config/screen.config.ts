export interface ScreenConfig {
  designWidth: number
  designHeight: number
  resizeDebounce: number
  chartResizeDebounce: number
  scaleEpsilon: number
  debugOverlay: boolean
  eventName: string
}

export interface DashboardCanvasProfile {
  id: 'production-2k' | 'default' | 'assembly-work-order' | 'zero-defect'
  designWidth: number
  designHeight: number
  scaleMode: 'contain' | 'fill' | 'native'
}

export interface DashboardScale {
  scaleX: number
  scaleY: number
  frameWidth: number
  frameHeight: number
}

/** 车间大屏统一 2K 画布（2560×1440，16:9）。 */
export const PRODUCTION_2K_CANVAS: DashboardCanvasProfile = {
  id: 'production-2k',
  designWidth: 2560,
  designHeight: 1440,
  scaleMode: 'fill',
}

/** @deprecated 与 PRODUCTION_2K_CANVAS 相同，保留别名兼容旧引用。 */
export const DEFAULT_DASHBOARD_CANVAS: DashboardCanvasProfile = PRODUCTION_2K_CANVAS

/** @deprecated 已统一到 2K，保留类型兼容。 */
export const ZERO_DEFECT_CANVAS: DashboardCanvasProfile = PRODUCTION_2K_CANVAS

/** @deprecated 已统一到 2K，保留类型兼容。 */
export const ASSEMBLY_WORK_ORDER_CANVAS: DashboardCanvasProfile = PRODUCTION_2K_CANVAS

export const PRODUCTION_DASHBOARD_CODES = new Set([
  'smt-patch',
  'board-test',
  'pre-assembly',
  'assembly',
  'assembly-repair',
  'final-test',
  'packaging',
])

/** Direct aggregate route used by the Portal and fullscreen entry points. */
export const PRODUCTION_CANVAS_CODES = new Set([
  ...PRODUCTION_DASHBOARD_CODES,
  'smt-production',
  'smt-production-wip',
  'stencil-status',
  'line-body',
])

/** 全部看板统一 2560×1440 画布，便于 1920×1080 车间屏等比缩放。 */
export function resolveDashboardCanvasProfile(_code?: string): DashboardCanvasProfile {
  return PRODUCTION_2K_CANVAS
}

/**
 * Resolve the viewport transform for a dashboard canvas.
 * Production screens use non-uniform fill scaling so every pixel of the
 * available fullscreen viewport is used without letterboxing.
 */
export function resolveDashboardScale(
  viewportWidth: number,
  viewportHeight: number,
  canvas: DashboardCanvasProfile,
  options?: { allowUpscale?: boolean; uniform?: boolean },
): DashboardScale {
  if (viewportWidth <= 0 || viewportHeight <= 0) {
    return {
      scaleX: 1,
      scaleY: 1,
      frameWidth: canvas.designWidth,
      frameHeight: canvas.designHeight,
    }
  }

  if (canvas.scaleMode === 'native') {
    return {
      scaleX: 1,
      scaleY: 1,
      frameWidth: viewportWidth,
      frameHeight: viewportHeight,
    }
  }

  if (canvas.scaleMode === 'fill') {
    const scaleX = viewportWidth / canvas.designWidth
    const scaleY = viewportHeight / canvas.designHeight
    if (options?.uniform) {
      const raw = Math.min(scaleX, scaleY)
      const scale = options?.allowUpscale ? raw : Math.min(raw, 1)
      return {
        scaleX: scale,
        scaleY: scale,
        frameWidth: canvas.designWidth * scale,
        frameHeight: canvas.designHeight * scale,
      }
    }
    const cappedScaleX = options?.allowUpscale ? scaleX : Math.min(scaleX, 1)
    const cappedScaleY = options?.allowUpscale ? scaleY : Math.min(scaleY, 1)
    return {
      scaleX: cappedScaleX,
      scaleY: cappedScaleY,
      frameWidth: canvas.designWidth * cappedScaleX,
      frameHeight: canvas.designHeight * cappedScaleY,
    }
  }

  const scale = Math.min(viewportWidth / canvas.designWidth, viewportHeight / canvas.designHeight)
  return {
    scaleX: scale,
    scaleY: scale,
    frameWidth: canvas.designWidth * scale,
    frameHeight: canvas.designHeight * scale,
  }
}

export const SCREEN_CONFIG: ScreenConfig = {
  designWidth: PRODUCTION_2K_CANVAS.designWidth,
  designHeight: PRODUCTION_2K_CANVAS.designHeight,
  resizeDebounce: 120,
  chartResizeDebounce: 80,
  scaleEpsilon: 0.001,
  debugOverlay: Boolean(import.meta.env?.DEV),
  eventName: 'dashboard:scaleChange',
}
