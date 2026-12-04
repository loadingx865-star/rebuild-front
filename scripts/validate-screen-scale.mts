import assert from 'node:assert/strict'
import {
  PRODUCTION_2K_CANVAS,
  resolveDashboardScale,
} from '../src/config/screen.config.ts'

function approx(actual: number, expected: number, epsilon = 0.001) {
  assert.ok(
    Math.abs(actual - expected) <= epsilon,
    `expected ${expected}, got ${actual}`,
  )
}

const canvas = PRODUCTION_2K_CANVAS

// 1920×1080 (16:9): non-uniform fill matches uniform scale
{
  const scale = resolveDashboardScale(1920, 1080, canvas, { allowUpscale: true })
  approx(scale.scaleX, 0.75)
  approx(scale.scaleY, 0.75)
  approx(scale.frameWidth, 1920)
  approx(scale.frameHeight, 1080)
}

// 1920×1200 (16:10): non-uniform fill stretches to full viewport
{
  const scale = resolveDashboardScale(1920, 1200, canvas, { allowUpscale: true })
  approx(scale.scaleX, 0.75)
  approx(scale.scaleY, 1200 / 1440)
  approx(scale.frameWidth, 1920)
  approx(scale.frameHeight, 1200)
}

// Native 2560×1440
{
  const scale = resolveDashboardScale(2560, 1440, canvas, { allowUpscale: true })
  approx(scale.scaleX, 1)
  approx(scale.scaleY, 1)
  approx(scale.frameWidth, 2560)
  approx(scale.frameHeight, 1440)
}

console.log('validate-screen-scale: ok')
