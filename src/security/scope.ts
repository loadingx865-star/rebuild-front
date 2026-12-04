import { getAuthSnapshotFromStorage } from '@/store/auth'
import type { ActiveScope } from '@/types/auth'

function encodeBase64(source: string): string {
  if (typeof window !== 'undefined' && typeof window.btoa === 'function') {
    const utf8 = encodeURIComponent(source).replace(
      /%([0-9A-F]{2})/g,
      (_, hex: string) => String.fromCharCode(Number.parseInt(hex, 16)),
    )
    return window.btoa(utf8)
  }
  return source
}

export function getActiveScope(): ActiveScope {
  return getAuthSnapshotFromStorage().activeScope
}

export function isScopeSelected(): boolean {
  return getAuthSnapshotFromStorage().scopeSelected
}

export function validateScope(scope: ActiveScope): boolean {
  return Boolean(scope.factoryId || scope.workshopId || scope.lineId || scope.shiftId)
}

export function buildScopeHeader(scope: ActiveScope): string | null {
  if (!validateScope(scope)) {
    return null
  }
  return encodeBase64(JSON.stringify(scope))
}


