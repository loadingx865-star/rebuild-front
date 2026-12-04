import { defineStore } from 'pinia'
import { getAuthCacheNamespace, withAuthCacheSession } from '@/security/authCacheSession'
import type { ActiveScope, AllowedScopes, AuthSnapshot, UserProfile } from '@/types/auth'

const AUTH_STORAGE_KEY = 'mioc-auth-snapshot'
export const AUTH_SESSION_EXPIRED_EVENT = 'auth:session-expired'

export interface AuthSessionExpiredDetail {
  code: number
  errorCode?: string
  message: string
  redirect: string
}

const DEFAULT_SESSION_EXPIRED_MESSAGE = '登录状态已失效，请重新登录'

let sessionRecoveryInProgress = false

function createEmptyScopes(): AllowedScopes {
  return {
    factories: [],
    workshops: [],
    lines: [],
    shifts: [],
  }
}

function readSnapshot(): AuthSnapshot {
  if (typeof window === 'undefined') {
    return {
      token: null,
      tokenExpiresAt: null,
      scopeSelected: false,
      activeScope: {},
      userProfile: null,
    }
  }

  const raw = localStorage.getItem(AUTH_STORAGE_KEY)
  if (!raw) {
    return {
      token: null,
      scopeSelected: false,
      activeScope: {},
      userProfile: null,
    }
  }

  try {
    const parsed = JSON.parse(raw) as Partial<AuthSnapshot>
    return {
      token: parsed.token ?? null,
      tokenExpiresAt: parsed.tokenExpiresAt ?? null,
      scopeSelected: Boolean(parsed.scopeSelected),
      activeScope: parsed.activeScope ?? {},
      userProfile: parsed.userProfile ?? null,
    }
  } catch {
    return {
      token: null,
      scopeSelected: false,
      activeScope: {},
      userProfile: null,
    }
  }
}

export function getAuthSnapshotFromStorage(): AuthSnapshot {
  return readSnapshot()
}

function resolveCurrentLocation(): string {
  if (typeof window === 'undefined') {
    return '/dashboards'
  }
  return `${window.location.pathname}${window.location.search}${window.location.hash}`
}

export const useAuthStore = defineStore('auth', {
  state: () => ({
    token: null as string | null,
    tokenExpiresAt: null as string | null,
    userProfile: null as UserProfile | null,
    activeScope: {} as ActiveScope,
    scopeSelected: false,
  }),
  getters: {
    isLoggedIn: (state) => Boolean(state.token),
    displayName: (state) => state.userProfile?.displayName ?? '',
    allowedScopes: (state) => state.userProfile?.allowedScopes ?? createEmptyScopes(),
  },
  actions: {
    initialize() {
      const snapshot = readSnapshot()
      this.token = snapshot.token
      this.tokenExpiresAt = snapshot.tokenExpiresAt ?? null
      this.userProfile = snapshot.userProfile
      this.activeScope = snapshot.activeScope
      this.scopeSelected = snapshot.scopeSelected
      this.persist()
    },

    persist() {
      if (typeof window === 'undefined') {
        return
      }
      const snapshot: AuthSnapshot = {
        token: this.token,
        tokenExpiresAt: this.tokenExpiresAt,
        userProfile: this.userProfile,
        activeScope: this.activeScope,
        scopeSelected: this.scopeSelected,
      }
      localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify(withAuthCacheSession(snapshot)))
      getAuthCacheNamespace()
    },

    setToken(token: string | null, tokenExpiresAt: string | null = null) {
      this.token = token
      this.tokenExpiresAt = token ? tokenExpiresAt : null
      if (token) {
        sessionRecoveryInProgress = false
      }
      this.persist()
    },

    setUserProfile(profile: UserProfile | null) {
      this.userProfile = profile
      this.persist()
    },

    setActiveScope(scope: ActiveScope) {
      this.activeScope = scope
      this.scopeSelected = true
      this.persist()
    },

    clearScope() {
      this.activeScope = {}
      this.scopeSelected = false
      this.persist()
    },

    clearAuth() {
      sessionRecoveryInProgress = false
      this.token = null
      this.tokenExpiresAt = null
      this.userProfile = null
      this.activeScope = {}
      this.scopeSelected = false
      this.persist()
    },

    handleSessionExpired(message = DEFAULT_SESSION_EXPIRED_MESSAGE, code = 401, errorCode?: string) {
      if (sessionRecoveryInProgress) {
        return
      }

      sessionRecoveryInProgress = true
      this.token = null
      this.tokenExpiresAt = null
      this.userProfile = null
      this.activeScope = {}
      this.scopeSelected = false
      this.persist()

      if (typeof window !== 'undefined') {
        const detail: AuthSessionExpiredDetail = {
          code,
          errorCode,
          message,
          redirect: resolveCurrentLocation(),
        }
        window.dispatchEvent(new CustomEvent(AUTH_SESSION_EXPIRED_EVENT, { detail }))
      }
    },
  },
})
