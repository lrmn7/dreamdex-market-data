import type { Envelope } from '../shared/schemas'

export async function api<T>(path: string, signal?: AbortSignal): Promise<Envelope<T>> {
  const response = await fetch(path, { signal, headers: { accept: 'application/json' } })
  const body = await response.json() as Envelope<T>
  if (!response.ok || body.error) throw new Error(body.error?.message ?? `Request failed (${response.status})`)
  return body
}

export function formatDecimal(value: unknown, maximumFractionDigits = 4) {
  if (value === null || value === undefined || value === '') return '—'
  const number = Number(value)
  return Number.isFinite(number) ? new Intl.NumberFormat('en-US', { maximumFractionDigits }).format(number) : '—'
}

export function formatUtc(value: unknown) {
  return typeof value === 'number' && value > 0 ? new Date(value).toISOString().replace('T',' ').replace('.000Z',' UTC') : '—'
}
