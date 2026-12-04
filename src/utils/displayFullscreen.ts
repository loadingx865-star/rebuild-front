export function getDisplayFullscreenElement(): Element | null {
  const doc = document as Document & {
    webkitFullscreenElement?: Element | null
    msFullscreenElement?: Element | null
  }
  return doc.fullscreenElement ?? doc.webkitFullscreenElement ?? doc.msFullscreenElement ?? null
}

function resolveRequestFullscreen(target: Element): (() => Promise<void>) | null {
  const element = target as Element & {
    webkitRequestFullscreen?: () => Promise<void>
    msRequestFullscreen?: () => Promise<void>
  }
  if (typeof element.requestFullscreen === 'function') {
    const request = element.requestFullscreen.bind(element)
    return () => request()
  }
  if (typeof element.webkitRequestFullscreen === 'function') {
    const request = element.webkitRequestFullscreen.bind(element)
    return () => request()
  }
  if (typeof element.msRequestFullscreen === 'function') {
    const request = element.msRequestFullscreen.bind(element)
    return () => request()
  }
  return null
}

function resolveExitFullscreen(): (() => Promise<void>) | null {
  const doc = document as Document & {
    webkitExitFullscreen?: () => Promise<void>
    msExitFullscreen?: () => Promise<void>
  }
  if (typeof doc.exitFullscreen === 'function') {
    const exit = doc.exitFullscreen.bind(doc)
    return () => exit()
  }
  if (typeof doc.webkitExitFullscreen === 'function') {
    const exit = doc.webkitExitFullscreen.bind(doc)
    return () => exit()
  }
  if (typeof doc.msExitFullscreen === 'function') {
    const exit = doc.msExitFullscreen.bind(doc)
    return () => exit()
  }
  return null
}

export function isDisplayFullscreenActive(): boolean {
  return getDisplayFullscreenElement() !== null
}

export async function enterDisplayFullscreen(target: Element = document.documentElement): Promise<boolean> {
  if (isDisplayFullscreenActive()) return true
  const request = resolveRequestFullscreen(target)
  if (!request) return false
  try {
    await request()
    return isDisplayFullscreenActive()
  } catch {
    return false
  }
}

export async function exitDisplayFullscreen(): Promise<boolean> {
  if (!isDisplayFullscreenActive()) return true
  const exit = resolveExitFullscreen()
  if (!exit) return false
  try {
    await exit()
    return !isDisplayFullscreenActive()
  } catch {
    return false
  }
}

export function onDisplayFullscreenChange(listener: () => void): () => void {
  const handler = () => listener()
  document.addEventListener('fullscreenchange', handler)
  document.addEventListener('webkitfullscreenchange', handler)
  return () => {
    document.removeEventListener('fullscreenchange', handler)
    document.removeEventListener('webkitfullscreenchange', handler)
  }
}
