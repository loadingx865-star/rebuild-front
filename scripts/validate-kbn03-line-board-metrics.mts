/**
 * 中控明细 7 列 → 线体看板同源指标的纯函数检查（不启动浏览器）。
 *
 * 口径来源（2026-10-26 用户确认）：
 *   · 中控-通用取线体-通用，达成率 = floor(产出 / 投入 * 10000) / 100；
 *   · 中控-HMI 取线体-HMI，达成率 = floor(产出 / 当前目标 * 10000) / 100。
 */
import assert from 'node:assert/strict'
import {
  applyCentralLineBoardMetric,
  extractCentralLineBoardMetric,
  formatCentralShiftDay,
} from '../src/utils/centralLineBoardMetrics.ts'
import type { SmtProductionResponse } from '../src/types/smtProduction.ts'

function test(name: string, fn: () => void): void {
  try {
    fn()
    process.stdout.write(`ok - ${name}\n`)
  } catch (error) {
    console.error(`fail - ${name}`)
    throw error
  }
}

function response(regions: {
  dailyTarget?: number
  currentTarget?: number
  totalInput?: number
  currentOutput?: number
  variant?: 'DUAL_TOP3' | 'REPAIR'
  firstPassYield?: number
  finalYield?: number
}): SmtProductionResponse {
  return {
    regions: {
      a1: {
        dailyTarget: regions.dailyTarget,
        currentTarget: regions.currentTarget,
        totalInput: regions.totalInput,
        currentOutput: regions.currentOutput,
      },
      a9: regions.variant === 'REPAIR'
        ? { variant: 'REPAIR', rows: [] }
        : {
            variant: 'DUAL_TOP3',
            firstPassYield: regions.firstPassYield,
            finalYield: regions.finalYield,
            firstPassYieldTarget: 97,
            finalYieldTarget: 98.5,
            firstTop3: [],
            finalTop3: [],
          },
    },
  } as unknown as SmtProductionResponse
}

test('通用：7 列取线体看板口径，达成率=产出÷投入并截断两位', () => {
  const metric = extractCentralLineBoardMetric(response({
    dailyTarget: 6000,
    currentTarget: 2193,
    totalInput: 1704,
    currentOutput: 1416,
    firstPassYield: 97.93,
    finalYield: 97.93,
  }), 'GENERAL')
  assert.deepEqual(metric, {
    plan: 6000,
    currentTarget: 2193,
    input: 1704,
    output: 1416,
    achievementRate: 83.09,
    py: 97.93,
    fpy: 97.93,
  })
})

test('HMI：达成率=产出÷当前目标', () => {
  const metric = extractCentralLineBoardMetric(response({
    dailyTarget: 6000,
    currentTarget: 2193,
    totalInput: 1704,
    currentOutput: 1416,
    firstPassYield: 97.93,
    finalYield: 97.93,
  }), 'HMI')
  assert.equal(metric?.achievementRate, 64.56)
})

test('通用：投入为 0 时达成率记 0（与 KanBanDetail_D5.js 一致）', () => {
  const metric = extractCentralLineBoardMetric(response({
    dailyTarget: 100,
    currentTarget: 10,
    totalInput: 0,
    currentOutput: 0,
  }), 'GENERAL')
  assert.equal(metric?.achievementRate, 0)
})

test('HMI：当前目标为 0 时达成率无值（页面显示 —）', () => {
  const metric = extractCentralLineBoardMetric(response({
    dailyTarget: 100,
    currentTarget: 0,
    totalInput: 10,
    currentOutput: 5,
  }), 'HMI')
  assert.equal(metric?.achievementRate, undefined)
})

test('维修布局没有 PY/FPY 环时不覆盖中控原值', () => {
  const metric = extractCentralLineBoardMetric(response({
    dailyTarget: 100,
    currentTarget: 10,
    totalInput: 10,
    currentOutput: 5,
    variant: 'REPAIR',
  }), 'GENERAL')
  assert.equal(metric?.py, undefined)
  assert.equal(metric?.fpy, undefined)
  const row = applyCentralLineBoardMetric({ plannedQty: 1, currentTarget: 2, currentInput: 3, currentOutput: 4, achievementRate: 5, py: 96, fpy: 95 }, metric ?? undefined)
  assert.deepEqual({ plan: row.plannedQty, target: row.currentTarget, input: row.currentInput, output: row.currentOutput, rate: row.achievementRate, py: row.py, fpy: row.fpy }, {
    plan: 100,
    target: 10,
    input: 10,
    output: 5,
    rate: 50,
    py: 96,
    fpy: 95,
  })
})

test('缺少指标时保留中控原值', () => {
  const row = applyCentralLineBoardMetric({ plannedQty: 1, currentTarget: 2, currentInput: 3, currentOutput: 4, achievementRate: 5, py: 96, fpy: 95 })
  assert.deepEqual({ plan: row.plannedQty, target: row.currentTarget, input: row.currentInput, output: row.currentOutput, rate: row.achievementRate, py: row.py, fpy: row.fpy }, {
    plan: 1,
    target: 2,
    input: 3,
    output: 4,
    rate: 5,
    py: 96,
    fpy: 95,
  })
})

test('班次日格式化为线体看板日期参数', () => {
  assert.equal(formatCentralShiftDay(20261026), '2026-10-26')
  assert.equal(formatCentralShiftDay('20261026'), '2026-10-26')
  assert.equal(formatCentralShiftDay(undefined), '')
})
