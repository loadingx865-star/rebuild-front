import assert from 'node:assert/strict'
import { createDashboardLoadingStateMachine } from '../src/utils/dashboardLoadingStateMachine.ts'

const startedAt = 100_000
function session() {
  const machine = createDashboardLoadingStateMachine()
  machine.reset(startedAt)
  return {
    machine,
    tick: (elapsed: number, completionMode: 'none' | 'processing' | 'complete' = 'none', isWarming = false) => machine.tick({
      enabled: true,
      sessionStartedAt: startedAt,
      now: startedAt + elapsed,
      isWarming,
      isQueueBusy: isWarming,
      completionMode,
    }),
  }
}

// A delayed request keeps progressing across phase boundaries and warming/queue transitions.
const slow = session()
let previous = -1
for (let elapsed = 0; elapsed <= 60_000; elapsed += 100) {
  const state = slow.tick(elapsed, 'none', elapsed >= 5000)
  assert.ok(state.progress > previous, `progress must keep increasing at ${elapsed}ms`)
  assert.ok(state.progress < 100, 'pending data must never display completion')
  previous = state.progress
}
const anchors = session()
assert.equal(anchors.tick(15_000).progress, 94)
assert.ok(anchors.tick(30_000).progress > 98)
assert.ok(anchors.tick(60_000).progress <= 99)
slow.tick(60_100, 'processing')
slow.tick(60_320, 'processing')
slow.tick(60_320, 'complete')
assert.equal(slow.tick(60_640, 'complete').progress, 100)

// A fast response completes without waiting for the estimated 15-second request duration.
const fast = session()
const before = fast.tick(500).progress
assert.equal(fast.tick(500, 'processing').progress, before)
assert.equal(fast.tick(720, 'processing').progress, 98)
assert.equal(fast.tick(720, 'complete').progress, 98)
assert.equal(fast.tick(1040, 'complete').progress, 100)
const disabled = fast.machine.tick({
  enabled: false, sessionStartedAt: startedAt, now: startedAt + 2000,
  isWarming: false, isQueueBusy: false, completionMode: 'none',
})
assert.equal(disabled.progress, 0)
assert.equal(disabled.phase, 'init')
fast.machine.reset(startedAt)
assert.equal(fast.tick(0).progress, 0)

process.stdout.write('PASS loading progress: delayed/queued monotonic curve, pending cap, quick completion and reset\n')
