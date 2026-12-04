import { getAuthSnapshotFromStorage } from '@/store/auth'

function normalizePermissionKey(key: string): string {
  return key.trim().toLowerCase()
}

export function hasPermission(permissionKey: string): boolean {
  const key = normalizePermissionKey(permissionKey)
  if (!key) {
    return true
  }

  const permissions = getAuthSnapshotFromStorage().userProfile?.permissions ?? []
  const normalized = permissions.map(normalizePermissionKey)

  if (normalized.includes('dashboard:view:all')) {
    return true
  }

  return normalized.includes(key)
}

export function hasAnyPermission(permissionKeys: string[]): boolean {
  if (permissionKeys.length === 0) {
    return true
  }

  return permissionKeys.some((key) => hasPermission(key))
}

