// Portal API client: cookie session + CSRF header on non-GET calls (spec §21).
let csrfToken = null
export const setCsrfToken = (t) => {
  csrfToken = t
}

export class ApiError extends Error {
  constructor(status, body) {
    super(body?.error?.message || `Error ${status}`)
    this.status = status
    this.code = body?.error?.code || 'HTTP_ERROR'
    this.details = body?.error?.details
    this.requestId = body?.error?.requestId
  }
}

/**
 * @param {string} path  e.g. '/api/inbox'
 * @param {{method?: string, body?: any, form?: FormData, signal?: AbortSignal, raw?: boolean}} opts
 */
export async function api(path, { method = 'GET', body, form, signal, raw } = {}) {
  const headers = {}
  if (method !== 'GET' && csrfToken) headers['X-CSRF-Token'] = csrfToken
  let payload
  if (form) payload = form
  else if (body !== undefined) {
    headers['Content-Type'] = 'application/json'
    payload = JSON.stringify(body)
  }
  let res
  try {
    res = await fetch(path, { method, headers, body: payload, signal, credentials: 'same-origin' })
  } catch (err) {
    if (err.name === 'AbortError') throw err
    throw new ApiError(0, { error: { code: 'NETWORK', message: 'No hay conexión con el servidor. Revisa tu red.' } })
  }
  if (raw && res.ok) return res
  const text = await res.text()
  let json = null
  try {
    json = text ? JSON.parse(text) : null
  } catch {
    json = null
  }
  if (!res.ok) {
    const err = new ApiError(res.status, json)
    if (res.status === 401 && !path.startsWith('/api/auth/')) window.dispatchEvent(new CustomEvent('esign:unauthorized'))
    throw err
  }
  return json
}

export const get = (path, opts) => api(path, { ...opts, method: 'GET' })
export const post = (path, body, opts) => api(path, { ...opts, method: 'POST', body })
export const put = (path, body, opts) => api(path, { ...opts, method: 'PUT', body })
export const del = (path, body, opts) => api(path, { ...opts, method: 'DELETE', body })

export function qs(params) {
  const u = new URLSearchParams()
  for (const [k, v] of Object.entries(params || {})) if (v !== undefined && v !== null && v !== '') u.set(k, v)
  const s = u.toString()
  return s ? `?${s}` : ''
}

/** Trigger a browser download of an authenticated file. */
export async function download(path, fallbackName = 'documento.pdf') {
  const res = await api(path, { raw: true })
  const blob = await res.blob()
  const cd = res.headers.get('content-disposition') || ''
  const m = /filename\*=UTF-8''([^;]+)/.exec(cd) || /filename="([^"]+)"/.exec(cd)
  const name = m ? decodeURIComponent(m[1]) : fallbackName
  const url = URL.createObjectURL(blob)
  const a = Object.assign(document.createElement('a'), { href: url, download: name })
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 10_000)
}
