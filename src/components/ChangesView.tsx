import { useEffect, useMemo, useState } from 'react'
import { api } from '../lib/api'
import { thumbUrl } from '../lib/iiif'
import type { ChangeEvent, ObjectRecord } from '../lib/types'
import { CopyButton, Spinner, useToast } from './ui'

/**
 * IIIF Change Discovery feed. The root collection advertises only `last`, so the
 * newest activity is at the end of the stream and paging runs backwards through
 * `prev` — which is what the "older" button does.
 */
export function ChangesView({ navigate }: { navigate: (hash: string) => void }) {
  const toast = useToast()
  const [page, setPage] = useState<string | undefined>(undefined)
  const [data, setData] = useState<{ url: string; prev: string | null; next: string | null; items: ChangeEvent[] } | null>(null)
  const [loading, setLoading] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [previews, setPreviews] = useState<Record<string, ObjectRecord>>({})
  const [showPreviews, setShowPreviews] = useState(false)
  const [typeFilter, setTypeFilter] = useState<string>('all')
  const [kindFilter, setKindFilter] = useState<string>('all')

  useEffect(() => {
    const ctrl = new AbortController()
    setLoading(true)
    setErr(null)
    api
      .changes(page, ctrl.signal)
      .then(setData)
      .catch((e: unknown) => {
        if ((e as Error)?.name !== 'AbortError') setErr(e instanceof Error ? e.message : 'Could not load the change stream')
      })
      .finally(() => setLoading(false))
    return () => ctrl.abort()
  }, [page])

  // One canonical resource emits several events (one per serialisation profile),
  // so collapse to the newest event per object for a readable feed.
  const collapsed = useMemo(() => {
    const byId = new Map<string, ChangeEvent & { count: number }>()
    for (const item of data?.items ?? []) {
      const key = item.id ?? item.canonical ?? Math.random().toString()
      const existing = byId.get(key)
      if (!existing) byId.set(key, { ...item, count: 1 })
      else {
        existing.count++
        if (item.endTime > existing.endTime) existing.endTime = item.endTime
      }
    }
    const all = [...byId.values()].sort((a, b) => (a.endTime < b.endTime ? 1 : -1))
    return all
      .filter((i) => typeFilter === 'all' || i.type === typeFilter)
      .filter((i) => kindFilter === 'all' || (i.kind ?? 'other') === kindFilter)
  }, [data, typeFilter, kindFilter])

  const types = useMemo(() => [...new Set((data?.items ?? []).map((i) => i.type))], [data])

  // Only collection records have a dc profile to resolve; bibliographic ones
  // would just return 406.
  const resolvable = useMemo(() => collapsed.filter((c) => c.id && c.kind !== 'library'), [collapsed])

  const loadPreviews = () => {
    setShowPreviews(true)
    const ids = resolvable
      .map((c) => c.id)
      .filter((id): id is string => Boolean(id) && !previews[id!])
      .slice(0, 30)
    if (!ids.length) return
    api
      .objects(ids)
      .then((recs) =>
        setPreviews((prev) => {
          const next = { ...prev }
          for (const r of recs) next[r.id] = r
          return next
        }),
      )
      .catch(() => toast('Could not resolve previews'))
  }

  return (
    <div className="content">
      <div className="toolbar">
        <b>Change Discovery</b>
        <span className="tiny faint">newest first · {collapsed.length} resources on this page</span>
        <select value={typeFilter} onChange={(e) => setTypeFilter(e.target.value)} style={{ width: 'auto' }}>
          <option value="all">All activity</option>
          {types.map((t) => (
            <option key={t} value={t}>
              {t}
            </option>
          ))}
        </select>
        <select value={kindFilter} onChange={(e) => setKindFilter(e.target.value)} style={{ width: 'auto' }}>
          <option value="all">All records</option>
          <option value="collection">Collection objects</option>
          <option value="library">Library records</option>
        </select>
        <button
          className="btn sm ghost"
          onClick={loadPreviews}
          disabled={showPreviews || !resolvable.length}
          title={
            resolvable.length
              ? `Resolve ${Math.min(30, resolvable.length)} collection records`
              : 'This page contains only bibliographic records, which have no images'
          }
        >
          Resolve thumbnails{resolvable.length ? ` (${Math.min(30, resolvable.length)})` : ''}
        </button>
        <div className="spacer" />
        <button className="btn sm" onClick={() => setPage(undefined)} disabled={loading || !page}>
          ⇤ Newest
        </button>
        <button className="btn sm" onClick={() => data?.prev && setPage(data.prev)} disabled={loading || !data?.prev}>
          ← Older
        </button>
        <button className="btn sm" onClick={() => data?.next && setPage(data.next)} disabled={loading || !data?.next}>
          Newer →
        </button>
        {data && <CopyButton text={data.url} label="Page URL" />}
      </div>

      <div className="scroll" style={{ padding: 16 }}>
        <p className="tiny faint" style={{ maxWidth: 760, marginTop: 0 }}>
          The Rijksmuseum publishes every create, update and delete as an ordered activity stream, following the IIIF Change Discovery
          spec. Each record emits one event per serialisation, so the rows below are collapsed per resource with the number of underlying
          events shown. The stream mixes collection objects with the library's bibliographic records — the latter carry BIBFRAME and
          schema.org serialisations rather than <code className="mono">dc</code>, so they have no image to resolve.
        </p>

        {loading && <Spinner label="Loading activity page…" />}
        {err && <div className="note err">{err}</div>}

        {!loading && data && (
          <table className="tbl">
            <thead>
              <tr>
                {showPreviews && <th style={{ width: 60 }} />}
                <th style={{ width: 190 }}>when</th>
                <th style={{ width: 90 }}>activity</th>
                <th style={{ width: 96 }}>record</th>
                <th>resource</th>
                <th style={{ width: 70 }}>events</th>
                <th style={{ width: 120 }} />
              </tr>
            </thead>
            <tbody>
              {collapsed.map((c, i) => {
                const rec = c.id ? previews[c.id] : undefined
                return (
                  <tr key={(c.id ?? '') + i}>
                    {showPreviews && (
                      <td>
                        {rec?.iiifId ? (
                          <img
                            src={thumbUrl(rec.iiifId, 120)}
                            alt=""
                            style={{ width: 48, height: 48, objectFit: 'cover', borderRadius: 3, background: 'var(--bg-2)' }}
                            loading="lazy"
                          />
                        ) : (
                          <div
                            style={{
                              width: 48,
                              height: 48,
                              background: 'var(--bg-2)',
                              borderRadius: 3,
                              display: 'grid',
                              placeItems: 'center',
                              fontSize: 15,
                              color: 'var(--fg-faint)',
                            }}
                            title={c.kind === 'library' ? 'Bibliographic record' : 'No image published'}
                          >
                            {c.kind === 'library' ? '📕' : '—'}
                          </div>
                        )}
                      </td>
                    )}
                    <td className="mono tiny faint nowrap">{formatTime(c.endTime)}</td>
                    <td>
                      <span className={`pill ${c.type === 'Delete' ? 'err' : c.type === 'Create' ? 'ok' : ''}`}>{c.type}</span>
                    </td>
                    <td>
                      <span className={`pill kind ${c.kind === 'collection' ? 'accent' : ''}`} title={c.profile}>
                        {c.kind === 'library' ? 'library' : c.kind === 'collection' ? 'object' : 'other'}
                      </span>
                    </td>
                    <td>
                      {rec?.title ? (
                        <span>{rec.title}</span>
                      ) : (
                        <span className="mono tiny dim">{c.canonical?.replace('https://', '') ?? c.id}</span>
                      )}
                      {rec?.creators?.[0]?.label && <span className="tiny faint"> · {rec.creators[0].label}</span>}
                      {showPreviews && !rec && c.kind === 'library' && (
                        <span className="tiny faint"> · bibliographic record, no image</span>
                      )}
                    </td>
                    <td className="tiny faint mono">{c.count}</td>
                    <td className="nowrap">
                      {/* The object view needs a dc record, which library
                          resources do not have — so only offer it where it works. */}
                      {c.id && c.kind !== 'library' && (
                        <button className="btn sm ghost" onClick={() => navigate(`#/object/${c.id}`)}>
                          open
                        </button>
                      )}
                      {c.canonical && (
                        <a className="btn sm ghost" href={c.canonical} target="_blank" rel="noreferrer">
                          LOD ↗
                        </a>
                      )}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        )}

        {!loading && data && !collapsed.length && <p className="dim small">No activity on this page for the selected filter.</p>}
      </div>
    </div>
  )
}

function formatTime(iso: string) {
  if (!iso) return '—'
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return iso
  return d.toISOString().replace('T', ' ').replace(/\.\d+Z?$/, 'Z')
}
