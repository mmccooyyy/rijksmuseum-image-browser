import type {
  ActorDetail,
  ChangeEvent,
  ConceptDetail,
  ObjectDetail,
  ObjectRecord,
  OaiSet,
  Query,
  SearchResult,
} from './types'
import { MULTI_FIELDS, TEXT_FIELDS } from './types'
import type { ImageInfo } from './iiif'

export class ApiError extends Error {
  constructor(message: string, readonly status?: number) {
    super(message)
  }
}

async function req<T>(path: string, signal?: AbortSignal): Promise<T> {
  const res = await fetch(`/api${path}`, { signal, headers: { Accept: 'application/json' } })
  const text = await res.text()
  let body: unknown
  try {
    body = JSON.parse(text)
  } catch {
    throw new ApiError(`Unexpected non-JSON response from /api${path}`, res.status)
  }
  if (!res.ok) {
    const message = (body as { error?: string })?.error ?? `Request failed (${res.status})`
    throw new ApiError(message, res.status)
  }
  return body as T
}

/** Turn the UI query object into the Search API's repeated-parameter form. */
export function queryToParams(q: Query, pageToken?: string | null): URLSearchParams {
  const p = new URLSearchParams()
  for (const field of MULTI_FIELDS) {
    for (const value of q[field]) {
      const v = value.trim()
      if (v) p.append(field, v)
    }
  }
  for (const field of TEXT_FIELDS) {
    const v = q[field].trim()
    if (v) p.set(field, v)
  }
  if (q.imageAvailable) p.set('imageAvailable', q.imageAvailable)
  if (pageToken) p.set('pageToken', pageToken)
  return p
}

export function isQueryEmpty(q: Query): boolean {
  return (
    MULTI_FIELDS.every((f) => q[f].filter((v) => v.trim()).length === 0) &&
    TEXT_FIELDS.every((f) => !q[f].trim())
  )
}

/** Human-readable summary of the active filters, for headers and history. */
export function describeQuery(q: Query, setNames?: Map<string, string>): string {
  const bits: string[] = []
  for (const f of MULTI_FIELDS) {
    const values = q[f].filter((v) => v.trim())
    if (!values.length) continue
    const shown = f === 'memberOfSetId' && setNames ? values.map((v) => setNames.get(v) ?? v) : values
    bits.push(`${f}: ${shown.join(' + ')}`)
  }
  for (const f of TEXT_FIELDS) if (q[f].trim()) bits.push(`${f}: ${q[f].trim()}`)
  if (q.imageAvailable === 'false') bits.push('without images')
  return bits.length ? bits.join(' · ') : 'Entire collection'
}

export const api = {
  search(q: Query, pageToken?: string | null, hydrate = 0, signal?: AbortSignal) {
    const p = queryToParams(q, pageToken)
    if (hydrate) p.set('hydrate', String(hydrate))
    return req<SearchResult>(`/search?${p}`, signal)
  },

  objects(ids: string[], signal?: AbortSignal) {
    return req<{ records: ObjectRecord[] }>(`/objects?ids=${ids.join(',')}`, signal).then((r) => r.records)
  },

  object(id: string, signal?: AbortSignal) {
    return req<ObjectDetail>(`/object?id=${encodeURIComponent(id)}`, signal)
  },

  objectProfiles(id: string, signal?: AbortSignal) {
    return req<{ id: string; profiles: { token: string; uri: string; mediaTypes: string[] }[] }>(
      `/object/profiles?id=${encodeURIComponent(id)}`,
      signal,
    )
  },

  /** Raw profile document as text, for the data inspector. */
  async raw(id: string, profile: string, signal?: AbortSignal) {
    const res = await fetch(`/api/object/raw?id=${encodeURIComponent(id)}&profile=${encodeURIComponent(profile)}`, { signal })
    const body = await res.text()
    if (!res.ok) throw new ApiError(body.slice(0, 300) || `Request failed (${res.status})`, res.status)
    return {
      body,
      contentType: res.headers.get('Content-Type') ?? 'text/plain',
      upstream: res.headers.get('X-Upstream-Url') ?? '',
    }
  },

  actor(id: string, signal?: AbortSignal) {
    return req<ActorDetail>(`/actor?id=${encodeURIComponent(id)}`, signal)
  },

  concept(id: string, signal?: AbortSignal) {
    return req<ConceptDetail>(`/concept?id=${encodeURIComponent(id)}`, signal)
  },

  info(iiifId: string, signal?: AbortSignal) {
    return req<ImageInfo>(`/iiif/info?id=${encodeURIComponent(iiifId)}`, signal)
  },

  manifest(iiifId: string, signal?: AbortSignal) {
    return req<Record<string, unknown>>(`/iiif/manifest?id=${encodeURIComponent(iiifId)}`, signal)
  },

  sets(signal?: AbortSignal) {
    return req<{ sets: OaiSet[] }>('/sets', signal).then((r) => r.sets)
  },

  changes(page?: string, signal?: AbortSignal) {
    return req<{ url: string; prev: string | null; next: string | null; items: ChangeEvent[] }>(
      `/changes${page ? `?page=${encodeURIComponent(page)}` : ''}`,
      signal,
    )
  },

  oai(params: Record<string, string>, signal?: AbortSignal) {
    const p = new URLSearchParams(Object.entries(params).filter(([, v]) => v))
    return req<{ url: string; raw: string; json: unknown; error: { code: string; message: string } | null }>(
      `/oai?${p}`,
      signal,
    )
  },

  meta(signal?: AbortSignal) {
    return req<{
      searchParams: { name: string; repeatable: boolean; wildcards?: boolean }[]
      profiles: Record<string, string[]>
      endpoints: Record<string, string>
      cache: { entries: number; hits: number; misses: number; upstreamCalls: number }
    }>('/meta', signal)
  },
}
