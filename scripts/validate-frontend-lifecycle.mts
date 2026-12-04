import assert from 'node:assert/strict'
import { createRenderer, defineComponent, h, KeepAlive, nextTick, ref } from 'vue'
import { useBoardCarousel } from '../src/composables/useBoardCarousel.ts'
import { useChartResize } from '../src/hooks/useChartResize.ts'

const windowEvents = new EventTarget()
window.addEventListener = windowEvents.addEventListener.bind(windowEvents)
window.removeEventListener = windowEvents.removeEventListener.bind(windowEvents)
const documentEvents = new EventTarget()
Object.defineProperty(globalThis, 'document', { value: Object.assign(documentEvents, { hidden: false }) })
window.matchMedia = () => Object.assign(new EventTarget(), { matches: false }) as MediaQueryList
let activeObservers = 0
class Observer {
  connected = false
  observe() { this.connected = true; activeObservers++ }
  disconnect() { if (this.connected) activeObservers--; this.connected = false }
}
Object.defineProperty(globalThis, 'ResizeObserver', { value: Observer })
const timers = new Map<number, () => void>()
let timerId = 0
window.setInterval = ((callback: () => void) => { timers.set(++timerId, callback); return timerId }) as typeof window.setInterval
window.clearInterval = ((id: number) => timers.delete(id)) as typeof window.clearInterval

type Node = { parent: Node | null; children: Node[] }
const node = (): Node => ({ parent: null, children: [] })
const renderer = createRenderer<Node, Node>({
  patchProp() {}, createElement: node, createText: node, createComment: node,
  setText() {}, setElementText() {}, parentNode: (n) => n.parent,
  nextSibling: (n) => n.parent?.children[(n.parent?.children.indexOf(n) ?? -1) + 1] ?? null,
  insert(n, parent, anchor) {
    if (n.parent) n.parent.children.splice(n.parent.children.indexOf(n), 1)
    n.parent = parent
    const i = anchor ? parent.children.indexOf(anchor) : -1
    if (i < 0) parent.children.push(n); else parent.children.splice(i, 0, n)
  },
  remove(n) { if (n.parent) n.parent.children.splice(n.parent.children.indexOf(n), 1); n.parent = null },
})
let advances = 0
let resizes = 0
let restart!: () => void
let resize!: ReturnType<typeof useChartResize>['triggerResize']
const Board = defineComponent({ setup() {
  restart = useBoardCarousel(() => advances++).restartBoardCarouselTimer
  resize = useChartResize({ resize: () => resizes++, container: () => ({}) as HTMLElement }).triggerResize
  return () => h('div')
} })
const Empty = defineComponent({ setup: () => () => h('div') })
const visible = ref(true)
const app = renderer.createApp({ setup: () => () => h(KeepAlive, null, { default: () => h(visible.value ? Board : Empty) }) })
app.mount(node())
assert.equal(timers.size, 1)
assert.equal(activeObservers, 1)
for (const tick of timers.values()) tick()
assert.equal(advances, 1)
resize(); resize.flush()
assert.equal(resizes, 1)
visible.value = false; await nextTick()
assert.equal(timers.size, 0)
assert.equal(activeObservers, 0)
restart(); resize(); resize.flush()
documentEvents.dispatchEvent(new Event('visibilitychange'))
assert.equal(timers.size, 0)
assert.equal(advances, 1)
assert.equal(resizes, 1)
visible.value = true; await nextTick(); resize.flush()
assert.equal(timers.size, 1)
assert.equal(activeObservers, 1)
assert.equal(resizes, 2)
for (let i = 0; i < 3; i++) {
  visible.value = false; await nextTick()
  visible.value = true; await nextTick(); resize.flush()
  assert.equal(timers.size, 1)
  assert.equal(activeObservers, 1)
}
app.unmount()
assert.equal(timers.size, 0)
assert.equal(activeObservers, 0)
process.stdout.write('KeepAlive carousel/resize resource regressions passed\n')
