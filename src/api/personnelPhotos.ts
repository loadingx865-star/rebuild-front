import { httpClient } from '@/utils/request'

/**
 * Personnel photo routes are API paths, not source-system URLs.  Keeping the
 * path relative lets the existing httpClient apply the API base URL and
 * Authorization interceptor without exposing source credentials to the DOM.
 */
export const PERSONNEL_PHOTO_PATH_PREFIX = '/v1/personnel-photos/'
const SAFE_PERSONNEL_CODE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/

function text(value: unknown): string {
  return typeof value === 'string' || typeof value === 'number' ? String(value).trim() : ''
}

/** Build the public API path for an opaque employee/user code. */
export function personnelPhotoUrl(userCode: unknown): string {
  const normalized = text(userCode)
  if (!SAFE_PERSONNEL_CODE.test(normalized)) return ''
  return `${PERSONNEL_PHOTO_PATH_PREFIX}${encodeURIComponent(normalized)}.jpg`
}

/** Explicit aliases make the contract readable at call sites outside KBN-07. */
export const buildPersonnelPhotoUrl = personnelPhotoUrl
export const buildPersonnelPhotoPath = personnelPhotoUrl

function normalizedPath(value: unknown): string {
  return text(value)
}

/**
 * Only the exact API path is treated as a protected personnel photo.  In
 * particular, an absolute FTP URL is never considered a valid image source.
 */
export function isPersonnelPhotoUrl(value: unknown): value is string {
  const path = normalizedPath(value)
  if (!path || !path.startsWith(PERSONNEL_PHOTO_PATH_PREFIX)) return false
  const encodedCode = path.slice(PERSONNEL_PHOTO_PATH_PREFIX.length, -4)
  return path.toLowerCase().endsWith('.jpg')
    && SAFE_PERSONNEL_CODE.test(encodedCode)
}

/**
 * Static fallback images may be served by the Portal or an external HTTPS
 * host.  Source-system URLs, credentials in a URL, and executable schemes are
 * rejected before anything reaches an img element.
 */
export function isSafeStaticPhotoUrl(value: unknown): value is string {
  const source = normalizedPath(value)
  if (!source || source.startsWith(PERSONNEL_PHOTO_PATH_PREFIX) || /^ftp:/i.test(source)) return false

  if (/^https?:\/\//i.test(source)) {
    try {
      const parsed = new URL(source)
      return !parsed.username && !parsed.password
    } catch {
      return false
    }
  }

  if (/^\/\//.test(source)) {
    try {
      const parsed = new URL(`https:${source}`)
      return !parsed.username && !parsed.password
    } catch {
      return false
    }
  }

  if (/^data:image\//i.test(source) || /^blob:/i.test(source)) return true
  if (/^(?:javascript|vbscript|file|data):/i.test(source)) return false
  return source.startsWith('/') || source.startsWith('./') || source.startsWith('../')
}

/** Fetch a protected personnel photo through the authenticated API client. */
export async function fetchPersonnelPhotoBlob(
  photoUrl: string,
  signal?: AbortSignal,
): Promise<Blob> {
  if (!isPersonnelPhotoUrl(photoUrl)) {
    throw new TypeError('人员照片地址不是受支持的业务路径')
  }

  const response = await httpClient.get<Blob>(photoUrl, {
    responseType: 'blob',
    signal,
    headers: { Accept: 'image/jpeg' },
  })
  if (typeof Blob !== 'undefined' && response.data instanceof Blob) return response.data
  throw new TypeError('人员照片响应不是图片数据')
}
