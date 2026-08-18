import { useCallback, useEffect, useState } from 'react'
import { EMPTY_QUERY, MULTI_FIELDS, TEXT_FIELDS, type Query } from './types'

export interface Route {
  /** Path segments after `#/`, e.g. `['object', '200107928']`. */
  parts: string[]
  params: URLSearchParams
  hash: string
}

function parseHash(hash: string): Route {
  const raw = hash.replace(/^#\/?/, '')
  const [path, search = ''] = raw.split('?')
  return {
    parts: path.split('/').filter(Boolean),
    params: new URLSearchParams(search),
    hash: hash || '#/',
  }
}

/** Hash routing keeps every view linkable and the back button meaningful. */
export function useRoute() {
  const [route, setRoute] = useState<Route>(() => parseHash(location.hash))

  useEffect(() => {
    const onChange = () => setRoute(parseHash(location.hash))
    addEventListener('hashchange', onChange)
    if (!location.hash) location.replace('#/search?imageAvailable=true')
    return () => removeEventListener('hashchange', onChange)
  }, [])

  const navigate = useCallback((hash: string, replace = false) => {
    const next = hash.startsWith('#') ? hash : `#${hash.startsWith('/') ? '' : '/'}${hash}`
    if (next === location.hash) return
    if (replace) location.replace(next)
    else location.hash = next
  }, [])

  return { route, navigate }
}

/** Encode a search query (plus page token) into a shareable hash. */
export function searchHash(q: Query, pageToken?: string | null): string {
  const p = new URLSearchParams()
  for (const f of MULTI_FIELDS) for (const v of q[f]) if (v.trim()) p.append(f, v.trim())
  for (const f of TEXT_FIELDS) if (q[f].trim()) p.set(f, q[f].trim())
  if (q.imageAvailable) p.set('imageAvailable', q.imageAvailable)
  if (pageToken) p.set('pageToken', pageToken)
  const s = p.toString()
  return `#/search${s ? `?${s}` : ''}`
}

export function queryFromParams(params: URLSearchParams): Query {
  const q: Query = { ...EMPTY_QUERY, imageAvailable: '' }
  for (const f of MULTI_FIELDS) q[f] = params.getAll(f).filter(Boolean)
  for (const f of TEXT_FIELDS) q[f] = params.get(f) ?? ''
  const img = params.get('imageAvailable')
  q.imageAvailable = img === 'true' || img === 'false' ? img : ''
  return q
}
