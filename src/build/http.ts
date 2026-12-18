import { Capacitor, CapacitorHttp } from '@capacitor/core'

const REWRITES: [string, string][] = [
  ['https://api.github.com', '/proxy/github-api'],
  ['https://github.com', '/proxy/github-login'],
  ['https://raw.githubusercontent.com', '/proxy/raw'],
  ['https://gitlab.com', '/proxy/gitlab'],
  ['https://codeberg.org', '/proxy/codeberg'],
  ['https://morphe-patches.software', '/proxy/morphe'],
]

export function devRewrite(url: string): string {
  if (!import.meta.env.DEV || Capacitor.isNativePlatform()) return url
  for (const [from, to] of REWRITES) {
    if (url.startsWith(from)) return to + url.slice(from.length)
  }
  return url
}

export async function request(url: string, init: RequestInit = {}): Promise<{ status: number; text: string }> {
  const method = (init.method ?? 'GET').toUpperCase()
  const headers = headerRecord(init.headers)
  const finalUrl = devRewrite(url)

  if (Capacitor.isNativePlatform()) {
    const data = nativeBody(init.body, headers)
    const response = await CapacitorHttp.request({ url: finalUrl, method, headers, data, responseType: 'text' })
    const text = typeof response.data === 'string' ? response.data : JSON.stringify(response.data ?? '')
    return { status: response.status, text }
  }

  const response = await fetch(finalUrl, { ...init, headers })
  return { status: response.status, text: await response.text() }
}

export async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await requestOk(url, init)
  if (!response.text) return undefined as T
  return JSON.parse(response.text) as T
}

export async function requestOk(url: string, init?: RequestInit): Promise<{ status: number; text: string }> {
  const response = await request(url, init)
  if (response.status < 200 || response.status >= 300) {
    throw new Error(messageFor(response.status, response.text))
  }
  return response
}

function headerRecord(init: HeadersInit | undefined): Record<string, string> {
  if (!init) return {}
  if (init instanceof Headers || Array.isArray(init)) {
    const headers: Record<string, string> = {}
    new Headers(init).forEach((value, key) => {
      headers[key] = value
    })
    return headers
  }
  return { ...init }
}

function nativeBody(body: RequestInit['body'], headers: Record<string, string>): unknown {
  if (typeof body !== 'string') return undefined
  const type = Object.entries(headers).find(([key]) => key.toLowerCase() === 'content-type')?.[1] ?? ''
  if (type.includes('json')) return JSON.parse(body)
  return body
}

function messageFor(status: number, text: string): string {
  try {
    const body = JSON.parse(text) as { message?: unknown; error_description?: unknown; error?: unknown }
    const detail = detailText(body.message) || detailText(body.error_description) || detailText(body.error)
    if (detail) return `${status} ${detail}`
  } catch {
    // Response was not JSON.
  }
  const trimmed = text.replace(/\s+/g, ' ').trim()
  return trimmed ? `${status} ${trimmed.slice(0, 180)}` : `Request failed (${status})`
}

function detailText(value: unknown): string | null {
  if (typeof value === 'string' && value.trim()) return value.trim()
  if (Array.isArray(value)) {
    const parts = value.map(detailText).filter((item): item is string => Boolean(item))
    return parts.length ? parts.join(', ') : null
  }
  if (value && typeof value === 'object') {
    const parts = Object.entries(value as Record<string, unknown>)
      .map(([key, item]) => {
        const text = detailText(item)
        return text ? `${key}: ${text}` : null
      })
      .filter((item): item is string => Boolean(item))
    return parts.length ? parts.join('; ') : null
  }
  return null
}
