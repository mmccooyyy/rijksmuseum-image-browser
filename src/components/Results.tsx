import { memo, useEffect, useMemo } from 'react'
import { squareThumbUrl, thumbUrl } from '../lib/iiif'
import { Section } from './ui'
import type { ObjectRecord, Term } from '../lib/types'

export type Layout = 'masonry' | 'grid' | 'list'
export type SortKey = 'relevance' | 'title' | 'date' | 'creator'

/** Sort only the records already resolved — the Search API exposes no sort parameter. */
export function sortRecords(records: (ObjectRecord | undefined)[], key: SortKey, desc: boolean): (ObjectRecord | undefined)[] {
  if (key === 'relevance') return records
  const value = (r: ObjectRecord | undefined) => {
    if (!r) return ''
    if (key === 'title') return (r.title ?? '').toLowerCase()
    if (key === 'creator') return (r.creators?.[0]?.label ?? '￿').toLowerCase()
    return firstYear(r.date) ?? Number.MAX_SAFE_INTEGER
  }
  const sorted = [...records].sort((a, b) => {
    const va = value(a)
    const vb = value(b)
    if (va === vb) return 0
    return va < vb ? -1 : 1
  })
  return desc ? sorted.reverse() : sorted
}

/** `"1642"`, `"1642-1650"`, `"c. 1700"` -> leading 4-digit year, if there is one. */
export function firstYear(date?: string): number | undefined {
  const m = /(\d{4})/.exec(date ?? '')
  return m ? Number(m[1]) : undefined
}

export const Card = memo(function Card({
  record,
  id,
  layout,
  cardWidth,
  starred,
  onOpen,
  onStar,
}: {
  record?: ObjectRecord
  id: string
  layout: Layout
  cardWidth: number
  starred: boolean
  onOpen: (id: string) => void
  onStar: (record: ObjectRecord) => void
}) {
  if (!record) {
    return (
      <div className="card" aria-busy="true">
        <div className="skel" />
        <div className="meta">
          <p className="t faint tiny mono">{id}</p>
        </div>
      </div>
    )
  }

  const creator = record.creators?.[0]?.label
  const src = record.iiifId
    ? layout === 'grid'
      ? squareThumbUrl(record.iiifId, Math.min(600, Math.round(cardWidth * 1.5)))
      : thumbUrl(record.iiifId, Math.min(800, Math.round(cardWidth * 1.5)))
    : undefined

  if (layout === 'list') {
    return (
      <div className="row-item" tabIndex={0} onClick={() => onOpen(record.id)} onKeyDown={(e) => e.key === 'Enter' && onOpen(record.id)}>
        {src ? <img src={src} alt="" loading="lazy" decoding="async" /> : <div style={{ width: 56, height: 56, background: 'var(--bg-2)', borderRadius: 3 }} />}
        <div className="t" title={record.title}>
          {record.title}
        </div>
        <div className="tiny dim" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{creator ?? '—'}</div>
        <div className="tiny faint mono">{record.date ?? '—'}</div>
        <div className="row tight">
          <span className="tiny faint mono">{record.objectNumber}</span>
          <button
            className={`btn sm ghost${starred ? '' : ''}`}
            style={starred ? { color: 'var(--accent)' } : undefined}
            onClick={(e) => {
              e.stopPropagation()
              onStar(record)
            }}
            aria-label={starred ? 'Remove from lightbox' : 'Add to lightbox'}
          >
            {starred ? '★' : '☆'}
          </button>
        </div>
      </div>
    )
  }

  return (
    <div
      className={`card${layout === 'grid' ? ' fixed' : ''}`}
      tabIndex={0}
      onClick={() => onOpen(record.id)}
      onKeyDown={(e) => e.key === 'Enter' && onOpen(record.id)}
      title={record.title}
    >
      {src ? (
        <img className="thumb" src={src} alt={record.title ?? ''} loading="lazy" decoding="async" />
      ) : (
        <div className="noimg">
          {record.error ? `Could not load (${record.error})` : record.unsupported ? 'Not a collection object' : 'No image published'}
        </div>
      )}
      <button
        className={`star${starred ? ' on' : ''}`}
        onClick={(e) => {
          e.stopPropagation()
          onStar(record)
        }}
        aria-label={starred ? 'Remove from lightbox' : 'Add to lightbox'}
      >
        {starred ? '★' : '☆'}
      </button>
      <div className="meta">
        <p className="t">{record.title}</p>
        <div className="c">
          <span>{creator ?? '—'}</span>
          {record.date && <span className="nowrap" style={{ marginLeft: 'auto' }}>{record.date}</span>}
        </div>
      </div>
    </div>
  )
})

/**
 * Search returns up to 100 bare identifiers per page and each needs its own
 * resolver request, so the page hydrates in chunks: the first slice arrives with
 * the search itself, then this keeps requesting the next chunk as soon as the
 * previous one lands, until the page is complete.
 *
 * It deliberately chases completion rather than waiting for a scroll sentinel.
 * Cards above the fold would otherwise sit as skeletons until the user happened
 * to scroll to the bottom, and since the proxy caches and caps concurrency, the
 * remaining ~76 records cost four bounded requests.
 */
export function useProgressiveHydration(ids: string[], have: Set<string>, onNeed: (ids: string[]) => void, chunk = 20) {
  const pending = useMemo(() => ids.filter((id) => !have.has(id)), [ids, have])

  useEffect(() => {
    if (pending.length) onNeed(pending.slice(0, chunk))
  }, [pending, onNeed, chunk])

  return { remaining: pending.length }
}

// ---------------------------------------------------------------- facets

export interface Facet {
  field: 'creator' | 'type' | 'material' | 'aboutActor'
  title: string
  values: { label: string; count: number }[]
}

export interface DecadeBucket {
  decade: number
  count: number
}

/**
 * Facets computed from the records on the current page. The Search API returns
 * no aggregations, so these describe the loaded slice only — labelled as such in
 * the UI so the counts are not mistaken for collection-wide totals.
 */
export function computeFacets(records: ObjectRecord[]): { facets: Facet[]; decades: DecadeBucket[] } {
  const tally = (pick: (r: ObjectRecord) => Term[] | undefined) => {
    const counts = new Map<string, number>()
    for (const r of records) {
      const seen = new Set<string>()
      for (const t of pick(r) ?? []) {
        const label = t.label
        if (!label || seen.has(label)) continue
        seen.add(label)
        counts.set(label, (counts.get(label) ?? 0) + 1)
      }
    }
    return [...counts.entries()]
      .map(([label, count]) => ({ label, count }))
      .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label))
      .slice(0, 14)
  }

  const decadeCounts = new Map<number, number>()
  for (const r of records) {
    const y = firstYear(r.date)
    if (y == null) continue
    const d = Math.floor(y / 10) * 10
    decadeCounts.set(d, (decadeCounts.get(d) ?? 0) + 1)
  }

  return {
    facets: [
      { field: 'creator', title: 'Creator', values: tally((r) => r.creators) },
      { field: 'type', title: 'Object type', values: tally((r) => r.types) },
      { field: 'material', title: 'Material & technique', values: tally((r) => r.materials) },
      { field: 'aboutActor', title: 'Depicted', values: tally((r) => r.subjects) },
    ].filter((f) => f.values.length > 0) as Facet[],
    decades: [...decadeCounts.entries()].map(([decade, count]) => ({ decade, count })).sort((a, b) => a.decade - b.decade),
  }
}

export function FacetPanel({
  records,
  onRefine,
  onDecade,
}: {
  records: ObjectRecord[]
  onRefine: (field: Facet['field'], value: string) => void
  onDecade: (decade: number) => void
}) {
  const { facets, decades } = useMemo(() => computeFacets(records), [records])
  if (!records.length) return null
  const maxDecade = Math.max(1, ...decades.map((d) => d.count))

  return (
    <Section
      title="Refine from this page"
      storageKey="facets"
      right={<span className="tiny faint nowrap">{records.length} loaded</span>}
    >
      <p className="tiny faint" style={{ marginTop: -4, marginBottom: 10 }}>
        Counted across the {records.length} resolved records on this page. The Search API returns no facet counts, so these are local —
        clicking one adds a real filter and re-queries.
      </p>

      {decades.length > 1 && (
        <div className="facet">
          <h4>Decade</h4>
          <div style={{ display: 'flex', alignItems: 'flex-end', gap: 2, height: 40 }}>
            {decades.map((d) => (
              <button
                key={d.decade}
                title={`${d.decade}s — ${d.count} object${d.count === 1 ? '' : 's'}`}
                onClick={() => onDecade(d.decade)}
                style={{
                  flex: 1,
                  minWidth: 3,
                  height: `${Math.max(8, (d.count / maxDecade) * 100)}%`,
                  background: 'var(--accent-dim)',
                  border: 'none',
                  borderRadius: '2px 2px 0 0',
                  cursor: 'pointer',
                  padding: 0,
                }}
              />
            ))}
          </div>
          <div className="row tiny faint" style={{ justifyContent: 'space-between', marginTop: 2 }}>
            <span>{decades[0].decade}s</span>
            <span>{decades[decades.length - 1].decade}s</span>
          </div>
        </div>
      )}

      {facets.map((f) => {
        const max = Math.max(...f.values.map((v) => v.count))
        return (
          <div className="facet" key={f.field}>
            <h4>{f.title}</h4>
            <ul>
              {f.values.map((v) => (
                <li key={v.label}>
                  <button onClick={() => onRefine(f.field, v.label)} title={`Add filter ${f.field}=${v.label}`}>
                    {v.label}
                    <span className="bar" style={{ width: `${(v.count / max) * 100}%`, display: 'block' }} />
                  </button>
                  <span className="n">{v.count}</span>
                </li>
              ))}
            </ul>
          </div>
        )
      })}
    </Section>
  )
}
