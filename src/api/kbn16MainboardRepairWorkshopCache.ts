import { getAuthCacheNamespace, onAuthCacheSessionChange } from '../security/authCacheSession.ts'
export type MainboardRepairWorkshopOption = {
  segcode: string
  segDesc?: string
}

const workshopsByFactory = new Map<string, MainboardRepairWorkshopOption[]>()
const directoryStateByFactory = new Map<string, 'FRESH' | 'STALE'>()

onAuthCacheSessionChange(() => {
  workshopsByFactory.clear()
  directoryStateByFactory.clear()
})

export type MainboardRepairWorkshopDirectoryState = 'FRESH' | 'STALE' | null

/** `FRESH` means a complete response (including a legitimate empty one) is authoritative. */
export function getMainboardRepairWorkshopDirectoryState(
  factoryCode: string,
): MainboardRepairWorkshopDirectoryState {
  getAuthCacheNamespace()
  return directoryStateByFactory.get(factoryKey(factoryCode)) ?? null
}

/** A failed refresh keeps the last successful list but marks it stale. */
export function markMainboardRepairWorkshopDirectoryFailed(factoryCode: string): void {
  const key = factoryKey(factoryCode)
  if (workshopsByFactory.has(key)) directoryStateByFactory.set(key, 'STALE')
}

function text(value: unknown): string {
  return typeof value === 'string' || typeof value === 'number' ? String(value).trim() : ''
}

function normalized(value: unknown): string {
  return text(value).toLowerCase()
}

function factoryKey(factoryCode: string): string {
  return normalized(factoryCode)
}

export function getCachedMainboardRepairWorkshops(factoryCode: string): MainboardRepairWorkshopOption[] {
  getAuthCacheNamespace()
  return workshopsByFactory.get(factoryKey(factoryCode)) || []
}

/**
 * Publish one complete workshop response for a factory. The response is authoritative: a
 * workshop removed by the backend disappears here too. Only an explicitly paginated/incremental
 * response may merge with the previous list.
 */
export function replaceDiscoveredMainboardRepairWorkshops(
  factoryCode: string,
  workshops: MainboardRepairWorkshopOption[],
): MainboardRepairWorkshopOption[] {
  const key = factoryKey(factoryCode)
  const unique = new Map<string, MainboardRepairWorkshopOption>()
  for (const item of workshops) {
    const segcode = text(item.segcode)
    if (!segcode) continue
    unique.set(normalized(segcode), { segcode, segDesc: item.segDesc })
  }
  const next = [...unique.values()]
  workshopsByFactory.set(key, next)
  directoryStateByFactory.set(key, 'FRESH')
  return next
}

export function clearMainboardRepairWorkshopCache(): void {
  workshopsByFactory.clear()
  directoryStateByFactory.clear()
}

/** @internal 供单元脚本注入 Discovery 缓存 */
export function primeMainboardRepairWorkshopsForTest(
  seed: Record<string, MainboardRepairWorkshopOption[]>,
): void {
  workshopsByFactory.clear()
  directoryStateByFactory.clear()
  for (const [factoryCode, workshops] of Object.entries(seed)) {
    replaceDiscoveredMainboardRepairWorkshops(factoryCode, workshops)
  }
}
