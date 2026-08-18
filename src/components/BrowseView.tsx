import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { api, describeQuery, isQueryEmpty } from '../lib/api'
import { searchHash } from '../lib/route'
import type { ObjectRecord, Query, SearchResult } from '../lib/types'
import { useLightbox, useSearchHistory } from '../lib/store'
import { SearchPanel } from './SearchPanel'
import { Card, FacetPanel, sortRecords, useProgressiveHydration, type Facet, type Layout, type SortKey } from './Results'
import { CopyButton, Spinner, downloadText, useToast } from './ui'

const PAGE_SIZE = 100
const HYDRATE_WITH_SEARCH = 24

export function BrowseView({
  query,
  pageToken,
  navigate,
  setNames,
}: {
  query: Query
  pageToken: string | null
  navigate: (hash: string, replace?: boolean) => void
  setNames: Map<string, string>
}) {
  const toast = useToast()
  const lightbox = useLightbox()
  const history = useSearchHistory()

  const [draft, setDraft] = useState<Query>(query)
  const [result, setResult] = useState<SearchResult | null>(null)
  // Which page token the currently displayed `result` came from. Tracked
  // separately from the URL so the pager describes what is on screen rather than
  // what has been requested — during a page change those disagree.
  const [resultToken, setResultToken] = useState<string | null>(pageToken ?? null)
  const [records, setRecords] = useState<Record<string, ObjectRecord>>({})
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [layout, setLayout] = useState<Layout>('masonry')
  const [cardWidth, setCardWidth] = useState(220)
  const [sortKey, setSortKey] = useState<SortKey>('relevance')
  const [sortDesc, setSortDesc] = useState(false)
  const [hydrating, setHydrating] = useState(0)

  const queryKey = useMemo(() => searchHash(query), [query])
  const [trail, setTrail] = useState<(string | null)[]>(() => (pageToken ? [null, pageToken] : [null]))
  const lastQueryKey = useRef(queryKey)

  // The panel mirrors whatever the URL says, so shared links and the back
  // button repopulate the form rather than leaving it stale.
  useEffect(() => setDraft(query), [queryKey])

  useEffect(() => {
    if (lastQueryKey.current !== queryKey) {
      lastQueryKey.current = queryKey
      setTrail(pageToken ? [null, pageToken] : [null])
    } else if (pageToken && !trail.includes(pageToken)) {
      setTrail((t) => [...t, pageToken])
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [queryKey, pageToken])

  // ------------------------------------------------------------- search
  useEffect(() => {
    const ctrl = new AbortController()
    setLoading(true)
    setError(null)
    api
      .search(query, pageToken, HYDRATE_WITH_SEARCH, ctrl.signal)
      .then((r) => {
        setResult(r)
        setResultToken(pageToken ?? null)
        if (r.records?.length) {
          setRecords((prev) => {
            const next = { ...prev }
            for (const rec of r.records!) next[rec.id] = rec
            return next
          })
        }
        if (!pageToken) history.record(describeQuery(query, setNames), searchHash(query), r.total)
      })
      .catch((err: unknown) => {
        if ((err as Error)?.name === 'AbortError') return
        setError(err instanceof Error ? err.message : 'Search failed')
        setResult(null)
      })
      .finally(() => setLoading(false))
    return () => ctrl.abort()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [queryKey, pageToken])

  // ------------------------------------------------------------- hydration
  const have = useMemo(() => new Set(Object.keys(records)), [records])
  const needRef = useRef(new Set<string>())

  const attemptsRef = useRef(new Map<string, number>())

  const onNeed = useCallback((ids: string[]) => {
    const fresh = ids.filter((id) => !needRef.current.has(id))
    if (!fresh.length) return
    fresh.forEach((id) => needRef.current.add(id))
    setHydrating((n) => n + fresh.length)
    api
      .objects(fresh)
      .then((recs) =>
        setRecords((prev) => {
          const next = { ...prev }
          for (const r of recs) next[r.id] = r
          return next
        }),
      )
      .catch(() => {
        // A whole batch failing is usually transient. Release the ids for one
        // retry after a pause; a second failure leaves them as skeletons rather
        // than looping, since nothing else here would break the cycle.
        const retriable = fresh.filter((id) => (attemptsRef.current.get(id) ?? 0) < 1)
        retriable.forEach((id) => attemptsRef.current.set(id, (attemptsRef.current.get(id) ?? 0) + 1))
        if (!retriable.length) return
        setTimeout(() => {
          retriable.forEach((id) => needRef.current.delete(id))
          setRecords((prev) => ({ ...prev }))
        }, 2000)
      })
      .finally(() => setHydrating((n) => Math.max(0, n - fresh.length)))
  }, [])

  const ids = result?.ids ?? []
  const { remaining } = useProgressiveHydration(ids, have, onNeed)

  // ------------------------------------------------------------- navigation
  const submit = (q: Query) => navigate(searchHash(q))

  const refine = (field: Facet['field'], value: string) => {
    const current = query[field]
    if (current.includes(value)) return
    navigate(searchHash({ ...query, [field]: [...current, value] }))
  }

  const refineDecade = (decade: number) => {
    navigate(searchHash({ ...query, creationDate: `${String(decade).slice(0, 3)}?` }))
  }

  // `currentIndex` drives navigation (it follows the URL); `displayIndex` drives
  // the label (it follows the loaded page).
  const currentIndex = Math.max(0, trail.lastIndexOf(pageToken ?? null))
  const displayIndex = Math.max(0, trail.lastIndexOf(resultToken))
  const goNext = () => {
    if (!result?.nextToken) return
    setTrail((t) => [...t.slice(0, currentIndex + 1), result.nextToken!])
    navigate(searchHash(query, result.nextToken))
  }
  const goPrev = () => {
    if (currentIndex <= 0) return
    navigate(searchHash(query, trail[currentIndex - 1]))
  }

  // ------------------------------------------------------------- render
  const loaded = ids.map((id) => records[id]).filter((r): r is ObjectRecord => Boolean(r))
  const ordered = sortRecords(ids.map((id) => records[id]), sortKey, sortDesc)
  const orderedIds = sortKey === 'relevance' ? ids : ordered.map((r, i) => r?.id ?? ids[i])

  const exportCsv = () => {
    const rows = [
      ['id', 'objectNumber', 'title', 'creator', 'date', 'type', 'iiifId', 'imageUrl', 'lodUri'],
      ...loaded.map((r) => [
        r.id,
        r.objectNumber ?? '',
        r.title ?? '',
        r.creators?.map((c) => c.label).join('; ') ?? '',
        r.date ?? '',
        r.types?.map((t) => t.label).join('; ') ?? '',
        r.iiifId ?? '',
        r.imageUrl ?? '',
        r.uri ?? '',
      ]),
    ]
    const csv = rows.map((row) => row.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(',')).join('\n')
    downloadText(csv, `rijksmuseum-page-${displayIndex + 1}.csv`, 'text/csv')
    toast(`Exported ${loaded.length} records`)
  }

  return (
    <div className="main">
      <div className="sidebar scroll" style={{ padding: 0 }}>
        <SearchPanel
          draft={draft}
          setDraft={setDraft}
          onSubmit={submit}
          loading={loading}
          history={history.entries}
          onRunHistory={(hash) => navigate(hash)}
          onClearHistory={history.clear}
          setNames={setNames}
        />
        <FacetPanel records={loaded} onRefine={refine} onDecade={refineDecade} />
      </div>

      <div className="content">
        <div className="toolbar">
          <div className="row tight">
            {loading && !result ? (
              <Spinner label="Searching…" />
            ) : (
              <>
                <b>{(result?.total ?? 0).toLocaleString()}</b>
                <span className="dim small">object{result?.total === 1 ? '' : 's'}</span>
              </>
            )}
          </div>

          {result && result.total > 0 && (
            <div className="pager">
              <button className="btn sm" onClick={goPrev} disabled={currentIndex <= 0 || loading}>
                ← Prev
              </button>
              <span className="tiny faint mono nowrap">
                {loading ? (
                  <>fetching {currentIndex + 1} of {Math.ceil(result.total / PAGE_SIZE).toLocaleString()}…</>
                ) : (
                  <>
                    page {displayIndex + 1} · {ids.length} of {result.total.toLocaleString()}
                  </>
                )}
              </span>
              <button className="btn sm" onClick={goNext} disabled={!result.nextToken || loading}>
                Next →
              </button>
            </div>
          )}

          <div className="spacer" />

          <div className="seg" role="group" aria-label="Layout">
            {(['masonry', 'grid', 'list'] as Layout[]).map((l) => (
              <button key={l} aria-pressed={layout === l} onClick={() => setLayout(l)} title={`${l} layout`}>
                {l === 'masonry' ? '▤' : l === 'grid' ? '▦' : '☰'}
              </button>
            ))}
          </div>

          {layout !== 'list' && (
            <label className="row tight tiny faint" title="Card size">
              <input type="range" min={120} max={420} step={10} value={cardWidth} onChange={(e) => setCardWidth(Number(e.target.value))} />
              {cardWidth}px
            </label>
          )}

          <select value={sortKey} onChange={(e) => setSortKey(e.target.value as SortKey)} style={{ width: 'auto' }} title="Sort loaded records">
            <option value="relevance">API order</option>
            <option value="title">Title</option>
            <option value="date">Date</option>
            <option value="creator">Creator</option>
          </select>
          {sortKey !== 'relevance' && (
            <button className="btn sm ghost" onClick={() => setSortDesc(!sortDesc)} title="Reverse">
              {sortDesc ? '↓' : '↑'}
            </button>
          )}

          <button className="btn sm ghost" onClick={() => lightbox.addMany(loaded)} disabled={!loaded.length}>
            ★ Save page
          </button>
          <button className="btn sm ghost" onClick={exportCsv} disabled={!loaded.length}>
            CSV
          </button>
          {result && <CopyButton text={result.requestUrl} label="API URL" />}
        </div>

        <div className="scroll results">
          {error && (
            <div className="note err" style={{ marginBottom: 14 }}>
              {error}
            </div>
          )}

          {result && result.total === 0 && !loading && (
            <div className="empty">
              <h2>Nothing matched</h2>
              <p>
                {isQueryEmpty(query)
                  ? 'The collection is large but this combination returned nothing.'
                  : 'Remember that repeated parameters are ANDed — two creators or two materials narrows hard. Try removing one, or loosen the date with a wildcard like 16??.'}
              </p>
            </div>
          )}

          {result && result.total > 0 && (
            <>
              <div
                className={layout === 'masonry' ? 'masonry' : layout === 'grid' ? 'grid' : 'list'}
                style={{ ['--card' as string]: `${cardWidth}px` }}
              >
                {orderedIds.map((id) => (
                  <Card
                    key={id}
                    id={id}
                    record={records[id]}
                    layout={layout}
                    cardWidth={cardWidth}
                    starred={lightbox.has(id)}
                    onOpen={(oid) => navigate(`#/object/${oid}`)}
                    onStar={lightbox.toggle}
                  />
                ))}
              </div>

              <div className="row center" style={{ justifyContent: 'center', padding: '18px 0 4px', gap: 12 }}>
                {hydrating > 0 || remaining > 0 ? (
                  <Spinner label={`Resolving metadata — ${remaining} of ${ids.length} left on this page`} />
                ) : (
                  <span className="tiny faint">All {ids.length} records on this page resolved.</span>
                )}
              </div>

              {result.nextToken && (
                <div className="row" style={{ justifyContent: 'center', padding: '12px 0 0' }}>
                  <button className="btn" onClick={goNext} disabled={loading}>
                    Next {Math.min(PAGE_SIZE, result.total - (currentIndex + 1) * PAGE_SIZE).toLocaleString()} →
                  </button>
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  )
}
