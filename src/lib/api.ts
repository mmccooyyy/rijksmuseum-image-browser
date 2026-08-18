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
import * as rijks from './rijks.mjs'

/**
 * The frontend talks to the Rijksmuseum through one of two interchangeable
 * backends:
 *
 *   proxy  — the local Node middleware at /api (default; `npm run dev`/`start`).
 *            Caches across reloads and bounds fan-out for every visitor at once.
 *   direct — the browser calls data.rijksmuseum.nl and iiif.micr.io itself, via
 *            the same shared client the proxy uses. Required for a static host
 *            such as GitHub Pages, where no server exists. Every endpoint sends
 *            `access-control-allow-origin: *` and needs no key, so this works;
 *            the cost is that caching is per-tab rather than shared.
 *
 * Both implement the same `Api` interface, so no component knows the difference.
 */
export type ApiMode = 'proxy' | 'direct'

export const apiMode: ApiMode = (import.meta.env.VITE_API_MODE as ApiMode) === 'direct' ? 'direct' : 'proxy'

export class ApiError extends Error {
  constructor(message: string, readonly status?: number) {
    super(message)
  }
}

export interface RawProfile {
  body: string
  contentType: string
  upstream: string
}

export interface MetaInfo {
  searchParams: { name: string; repeatable: boolean; wildcards?: boolean }[]
  profiles: Record<string, string[]>
  endpoints: Record<string, string>
  cache: { entries: number; hits: number; misses: number; upstreamCalls: number }
  mode: ApiMode
}

export interface Api {
  search(q: Query, pageToken?: string | null, hydrate?: number, signal?: AbortSignal): Promise<SearchResult>
  objects(ids: string[], signal?: AbortSignal): Promise<ObjectRecord[]>
  object(id: string, signal?: AbortSignal): Promise<ObjectDetail>
  objectProfiles(id: string, signal?: AbortSignal): Promise<{ id: string; profiles: { token: string; uri: string; mediaTypes: string[] }[] }>
  raw(id: string, profile: string, signal?: AbortSignal): Promise<RawProfile>
  actor(id: string, signal?: AbortSignal): Promise<ActorDetail>
  concept(id: string, signal?: AbortSignal): Promise<ConceptDetail>
  info(iiifId: string, signal?: AbortSignal): Promise<ImageInfo>
  manifest(iiifId: string, signal?: AbortSignal): Promise<Record<string, unknown>>
  sets(signal?: AbortSignal): Promise<OaiSet[]>
  changes(page?: string, signal?: AbortSignal): Promise<{ url: string; prev: string | null; next: string | null; items: ChangeEvent[] }>
  oai(
    params: Record<string, string>,
    signal?: AbortSignal,
  ): Promise<{ url: string; raw: string; json: unknown; error: { code: string; message: string } | null }>
  meta(signal?: AbortSignal): Promise<MetaInfo>
}

// ---------------------------------------------------------------- query helpers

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

const ENDPOINTS = {
  search: rijks.SEARCH_URL,
  resolver: rijks.ID_BASE,
  iiif: rijks.IIIF_BASE,
  oai: rijks.OAI_URL,
  changeDiscovery: rijks.CD_ROOT,
}

const OAI_KEYS = ['verb', 'metadataPrefix', 'set', 'from', 'until', 'identifier', 'resumptionToken'] as const

// ---------------------------------------------------------------- proxy backend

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

const proxyApi: Api = {
  search(q, pageToken, hydrate = 0, signal) {
    const p = queryToParams(q, pageToken)
    if (hydrate) p.set('hydrate', String(hydrate))
    return req<SearchResult>(`/search?${p}`, signal)
  },

  objects(ids, signal) {
    return req<{ records: ObjectRecord[] }>(`/objects?ids=${ids.join(',')}`, signal).then((r) => r.records)
  },

  object(id, signal) {
    return req<ObjectDetail>(`/object?id=${encodeURIComponent(id)}`, signal)
  },

  objectProfiles(id, signal) {
    return req(`/object/profiles?id=${encodeURIComponent(id)}`, signal)
  },

  async raw(id, profile, signal) {
    const res = await fetch(`/api/object/raw?id=${encodeURIComponent(id)}&profile=${encodeURIComponent(profile)}`, { signal })
    const body = await res.text()
    if (!res.ok) throw new ApiError(body.slice(0, 300) || `Request failed (${res.status})`, res.status)
    return {
      body,
      contentType: res.headers.get('Content-Type') ?? 'text/plain',
      upstream: res.headers.get('X-Upstream-Url') ?? '',
    }
  },

  actor(id, signal) {
    return req<ActorDetail>(`/actor?id=${encodeURIComponent(id)}`, signal)
  },

  concept(id, signal) {
    return req<ConceptDetail>(`/concept?id=${encodeURIComponent(id)}`, signal)
  },

  info(iiifId, signal) {
    return req<ImageInfo>(`/iiif/info?id=${encodeURIComponent(iiifId)}`, signal)
  },

  manifest(iiifId, signal) {
    return req<Record<string, unknown>>(`/iiif/manifest?id=${encodeURIComponent(iiifId)}`, signal)
  },

  sets(signal) {
    return req<{ sets: OaiSet[] }>('/sets', signal).then((r) => r.sets)
  },

  changes(page, signal) {
    return req(`/changes${page ? `?page=${encodeURIComponent(page)}` : ''}`, signal)
  },

  oai(params, signal) {
    const p = new URLSearchParams(Object.entries(params).filter(([, v]) => v))
    return req(`/oai?${p}`, signal)
  },

  meta(signal) {
    return req<Omit<MetaInfo, 'mode'>>('/meta', signal).then((m) => ({ ...m, mode: 'proxy' as const }))
  },
}

// ---------------------------------------------------------------- direct backend

/**
 * The shared client has its own internal timeout but takes no AbortSignal, so
 * cancellation is layered on here. Components rely on it: BrowseView aborts the
 * previous search when the query changes, and without this a slow page-1
 * response could land after page 2 and overwrite it.
 */
function withAbort<T>(work: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return work
  const aborted = () =>
    typeof DOMException === 'function' ? new DOMException('Aborted', 'AbortError') : Object.assign(new Error('Aborted'), { name: 'AbortError' })
  if (signal.aborted) return Promise.reject(aborted())
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(aborted())
    signal.addEventListener('abort', onAbort, { once: true })
    work.then(resolve, reject).finally(() => signal.removeEventListener('abort', onAbort))
  })
}

const MAX_BATCH = 120

const directApi: Api = {
  async search(q, pageToken, hydrate = 0, signal) {
    return withAbort(
      (async () => {
        const result = await rijks.search(queryToParams(q, pageToken))
        const want = Math.min(hydrate, MAX_BATCH)
        const records = want > 0 ? await rijks.objectRecords(result.ids.slice(0, want)) : undefined
        const { raw: _raw, ...rest } = result
        return { ...rest, records } as SearchResult
      })(),
      signal,
    )
  },

  objects(ids, signal) {
    if (!ids.length) return Promise.resolve([])
    return withAbort(rijks.objectRecords(ids.slice(0, MAX_BATCH)) as Promise<ObjectRecord[]>, signal)
  },

  object(id, signal) {
    return withAbort(rijks.objectDetail(id) as Promise<ObjectDetail>, signal)
  },

  objectProfiles(id, signal) {
    return withAbort(rijks.availableProfiles(id).then((profiles: never[]) => ({ id, profiles })), signal)
  },

  raw(id, profile, signal) {
    return withAbort(
      rijks
        .resolveProfile(id, profile)
        .then(({ body, contentType, url }: { body: string; contentType: string; url: string }) => ({
          body,
          contentType,
          upstream: url,
        })),
      signal,
    )
  },

  actor(id, signal) {
    return withAbort(rijks.actorDetail(id) as Promise<ActorDetail>, signal)
  },

  concept(id, signal) {
    return withAbort(rijks.conceptDetail(id) as Promise<ConceptDetail>, signal)
  },

  info(iiifId, signal) {
    return withAbort(rijks.iiifInfo(iiifId) as Promise<ImageInfo>, signal)
  },

  manifest(iiifId, signal) {
    return withAbort(rijks.iiifManifest(iiifId) as Promise<Record<string, unknown>>, signal)
  },

  sets(signal) {
    return withAbort(rijks.oaiSets() as Promise<OaiSet[]>, signal)
  },

  changes(page, signal) {
    return withAbort(rijks.changes(page), signal)
  },

  oai(params, signal) {
    const p = new URLSearchParams(Object.entries(params).filter(([, v]) => v))
    if (!p.get('verb')) return Promise.reject(new ApiError('verb is required', 400))
    const clean = new URLSearchParams()
    for (const key of OAI_KEYS) {
      const v = p.get(key)
      if (v) clean.set(key, v)
    }
    return withAbort(rijks.oai(clean), signal)
  },

  meta() {
    return Promise.resolve({
      searchParams: rijks.SEARCH_PARAMS,
      profiles: rijks.PROFILES,
      endpoints: ENDPOINTS,
      cache: rijks.cacheStats(),
      mode: 'direct' as const,
    })
  },
}

export const api: Api = apiMode === 'direct' ? directApi : proxyApi
