import { useEffect, useMemo, useState } from 'react'
import { api } from '../lib/api'
import { fmtInt, thumbUrl, type ImageInfo } from '../lib/iiif'
import { searchHash } from '../lib/route'
import { EMPTY_QUERY, type ObjectDetail, type ObjectRecord, type Query } from '../lib/types'
import { useLightbox } from '../lib/store'
import { DeepZoom } from './DeepZoom'
import { CopyButton, ExternalLinks, Spinner, TextBlock, useToast } from './ui'

type Tab = 'overview' | 'iconography' | 'provenance' | 'related' | 'image' | 'data'

export function ObjectView({ id, navigate }: { id: string; navigate: (hash: string) => void }) {
  const [detail, setDetail] = useState<ObjectDetail | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [tab, setTab] = useState<Tab>('overview')
  const [imageIndex, setImageIndex] = useState(0)
  const [info, setInfo] = useState<ImageInfo | null>(null)
  const lightbox = useLightbox()

  useEffect(() => {
    const ctrl = new AbortController()
    setDetail(null)
    setError(null)
    setImageIndex(0)
    setInfo(null)
    api
      .object(id, ctrl.signal)
      .then(setDetail)
      .catch((err: unknown) => {
        if ((err as Error)?.name !== 'AbortError') setError(err instanceof Error ? err.message : 'Could not load object')
      })
    return () => ctrl.abort()
  }, [id])

  const iiifIds = detail?.iiifIds ?? []
  const iiifId = iiifIds[imageIndex]

  useEffect(() => {
    if (!iiifId) return
    const ctrl = new AbortController()
    setInfo(null)
    api.info(iiifId, ctrl.signal).then(setInfo).catch(() => setInfo(null))
    return () => ctrl.abort()
  }, [iiifId])

  if (error) {
    return (
      <div className="empty">
        <h2>Could not load {id}</h2>
        <p className="small">{error}</p>
        <button className="btn" onClick={() => navigate('#/search?imageAvailable=true')}>
          Back to search
        </button>
      </div>
    )
  }

  if (!detail) {
    return (
      <div className="empty">
        <Spinner label={`Resolving ${id} …`} />
      </div>
    )
  }

  // The resolver answers unknown or non-object identifiers with a list of the
  // profiles it *can* serve rather than a 404, so that has to be detected here
  // instead of being rendered as an empty artwork page.
  if (detail.unsupported || (!detail.title && !detail.objectNumber)) {
    const profiles = detail.profiles ?? []
    const isConcept = profiles.includes('skos-framed')
    const isActor = !isConcept && profiles.includes('la-framed')
    return (
      <div className="empty">
        <h2>{profiles.length ? 'Not a collection object' : `No record for ${id}`}</h2>
        <p className="small" style={{ maxWidth: 500, margin: '0 auto 16px' }}>
          {profiles.length ? (
            <>
              The resolver knows <code className="mono">{id}</code>, but serves it only as{' '}
              <b>{profiles.join(', ')}</b> — there is no <code className="mono">dc</code> record, so it is a vocabulary term or an actor
              rather than an artwork.
            </>
          ) : (
            <>
              <code className="mono">{id}</code> did not resolve to anything in the collection
              {detail.error ? <> — the resolver answered {detail.error}</> : null}.
            </>
          )}
        </p>
        <div className="row" style={{ justifyContent: 'center' }}>
          {(isConcept || isActor) && (
            <button className="btn primary" onClick={() => navigate(`#/${isActor ? 'actor' : 'vocab'}/${id}`)}>
              Open in the {isActor ? 'actor' : 'vocabulary'} explorer
            </button>
          )}
          <button className="btn" onClick={() => navigate('#/search?imageAvailable=true')}>
            Back to search
          </button>
        </div>
      </div>
    )
  }

  const edm = detail.edm
  const byline = [detail.creators?.map((c) => c.label).join(', '), detail.date].filter(Boolean).join(' · ')
  const titles = edm?.titles?.length ? edm.titles : [detail.title ?? '(untitled)']

  const searchFor = (patch: Partial<Query>) => navigate(searchHash({ ...EMPTY_QUERY, ...patch }))

  return (
    <div className="detail">
      <div className="stage">
        {iiifId ? (
          <DeepZoom iiifId={iiifId} />
        ) : (
          <div className="empty" style={{ margin: 'auto' }}>
            <h2>No image published</h2>
            <p className="small">
              This record has metadata but no IIIF image service, so there is nothing to zoom or transform.
            </p>
          </div>
        )}

        {iiifIds.length > 1 && (
          <div className="filmstrip">
            {iiifIds.map((iid, i) => (
              <img
                key={iid}
                src={thumbUrl(iid, 160)}
                alt={`View ${i + 1}`}
                aria-current={i === imageIndex}
                onClick={() => setImageIndex(i)}
                loading="lazy"
              />
            ))}
          </div>
        )}
      </div>

      <div className="info scroll">
        <div className="title-block">
          <h1>{titles[0]}</h1>
          {titles.slice(1).map((t) => (
            <p key={t} className="small dim" style={{ margin: '0 0 6px' }}>
              {t}
            </p>
          ))}
          <div className="byline">{byline || '—'}</div>
          <div className="row wrap" style={{ marginTop: 11 }}>
            {iiifId && (
              <button className="btn primary sm" onClick={() => navigate(`#/studio/${iiifId}?from=${detail.id}`)}>
                ⌗ Transform studio
              </button>
            )}
            <button
              className="btn sm"
              onClick={() => lightbox.toggle(detail as ObjectRecord)}
              style={lightbox.has(detail.id) ? { color: 'var(--accent)' } : undefined}
            >
              {lightbox.has(detail.id) ? '★ Saved' : '☆ Save'}
            </button>
            {edm?.landingPage && (
              <a className="btn sm ghost" href={edm.landingPage} target="_blank" rel="noreferrer">
                rijksmuseum.nl ↗
              </a>
            )}
          </div>
          <div className="row wrap tiny faint" style={{ marginTop: 9, gap: 8 }}>
            {detail.objectNumber && <span className="mono">{detail.objectNumber}</span>}
            <span className="mono">id {detail.id}</span>
            {edm?.currentLocation && <span>on view: {edm.currentLocation}</span>}
            {edm?.rights?.includes('publicdomain') && <span className="pill ok">Public Domain</span>}
          </div>
        </div>

        <div className="tabs" role="tablist">
          {(
            [
              ['overview', 'Overview'],
              ['iconography', 'Iconography'],
              ['provenance', 'Provenance'],
              ['related', 'Related'],
              ['image', 'Image'],
              ['data', 'Raw data'],
            ] as [Tab, string][]
          ).map(([key, label]) => (
            <button key={key} role="tab" aria-selected={tab === key} onClick={() => setTab(key)}>
              {label}
            </button>
          ))}
        </div>

        <div style={{ padding: 16 }}>
          {tab === 'overview' && <Overview detail={detail} searchFor={searchFor} navigate={navigate} />}
          {tab === 'iconography' && <Iconography detail={detail} searchFor={searchFor} navigate={navigate} />}
          {tab === 'provenance' && <Provenance detail={detail} />}
          {tab === 'related' && <Related detail={detail} navigate={navigate} />}
          {tab === 'image' && <ImagePanel iiifId={iiifId} info={info} navigate={navigate} objectId={detail.id} />}
          {tab === 'data' && <RawData id={detail.id} />}
        </div>
      </div>
    </div>
  )
}

// ---------------------------------------------------------------- tabs

function Overview({
  detail,
  searchFor,
  navigate,
}: {
  detail: ObjectDetail
  searchFor: (p: Partial<Query>) => void
  navigate: (hash: string) => void
}) {
  const edm = detail.edm
  const description = edm?.descriptions?.en?.[0] ?? detail.description ?? edm?.descriptions?.nl?.[0]

  return (
    <>
      {description && (
        <div className="prose" style={{ marginBottom: 16 }}>
          {description.split(/\n+/).map((p, i) => (
            <p key={i}>{p}</p>
          ))}
          {edm?.descriptions?.nl?.[0] && edm.descriptions.en?.[0] && (
            <details>
              <summary className="tiny faint" style={{ cursor: 'pointer' }}>
                Nederlandse beschrijving
              </summary>
              <p style={{ marginTop: 6 }}>{edm.descriptions.nl[0]}</p>
            </details>
          )}
        </div>
      )}

      <dl className="dl">
        {edm?.alternativeTitles?.length ? (
          <div>
            <dt>Also known as</dt>
            <dd className="small">{edm.alternativeTitles.join(' · ')}</dd>
          </div>
        ) : null}

        {detail.creators?.length ? (
          <div>
            <dt>Creator</dt>
            <dd>
              {(edm?.agents?.length ? edm.agents : detail.creators.map((c) => ({ name: c.label, id: c.localId }))).map((a, i) => (
                <div key={i} style={{ marginBottom: 8 }}>
                  <div className="row tight wrap">
                    <button className="chip tag" onClick={() => searchFor({ creator: [a.name ?? ''] })}>
                      {a.name}
                    </button>
                    {a.id && (
                      <button className="btn sm ghost" onClick={() => navigate(`#/actor/${a.id}`)}>
                        profile
                      </button>
                    )}
                  </div>
                  {'birthDate' in a && (a.birthDate || a.deathDate) && (
                    <div className="tiny faint" style={{ marginTop: 3 }}>
                      {a.birthDate ?? '?'} {a.birthPlace ? `(${a.birthPlace})` : ''} – {a.deathDate ?? '?'}{' '}
                      {a.deathPlace ? `(${a.deathPlace})` : ''}
                    </div>
                  )}
                  {'occupations' in a && a.occupations?.length ? (
                    <div className="tiny faint">{a.occupations.join(', ')}</div>
                  ) : null}
                  {'sameAs' in a && a.sameAs?.length ? (
                    <div style={{ marginTop: 4 }}>
                      <ExternalLinks urls={a.sameAs} />
                    </div>
                  ) : null}
                </div>
              ))}
            </dd>
          </div>
        ) : null}

        <TermRow label="Date" value={edm?.created ?? detail.date} />
        <TermRow label="Dimensions" value={edm?.extent} />

        {detail.types?.length ? (
          <div>
            <dt>Object type</dt>
            <dd>
              <div className="chips">
                {detail.types.map((t) => (
                  <button key={t.id ?? t.label} className="chip tag" onClick={() => searchFor({ type: [t.labels?.en ?? t.label ?? ''] })}>
                    {t.label}
                  </button>
                ))}
                {detail.types
                  .filter((t) => t.localId)
                  .map((t) => (
                    <button key={`v${t.localId}`} className="btn sm ghost" onClick={() => navigate(`#/vocab/${t.localId}`)}>
                      term ↗
                    </button>
                  ))}
              </div>
            </dd>
          </div>
        ) : null}

        {detail.materials?.length ? (
          <div>
            <dt>Material</dt>
            <dd>
              <div className="chips">
                {detail.materials.map((m) => (
                  <button
                    key={m.id ?? m.label}
                    className="chip tag"
                    onClick={() => searchFor({ material: [m.labels?.en ?? m.label ?? ''] })}
                    title="Search this as a material — the API also accepts it as technique"
                  >
                    {m.label}
                  </button>
                ))}
              </div>
            </dd>
          </div>
        ) : null}

        {detail.places?.length ? (
          <div>
            <dt>Place</dt>
            <dd className="small">{detail.places.map((p) => p.label).join(', ')}</dd>
          </div>
        ) : null}

        <TermRow label="Credit" value={edm?.creditLine} />
        <TermRow label="Location" value={edm?.currentLocation} />

        {edm?.sets?.length ? (
          <div>
            <dt>In sets</dt>
            <dd>
              <div className="chips">
                {edm.sets.map((s) => (
                  <button
                    key={s.id}
                    className="chip tag"
                    title={`memberOfSetId=${s.id}`}
                    onClick={() => searchFor({ memberOfSetId: [s.id!] })}
                  >
                    {s.label ?? s.id}
                  </button>
                ))}
              </div>
            </dd>
          </div>
        ) : null}

        {detail.rights && (
          <div>
            <dt>Rights</dt>
            <dd className="small">
              <a href={detail.rights} target="_blank" rel="noreferrer">
                {detail.rights.replace(/^https?:\/\//, '')}
              </a>
            </dd>
          </div>
        )}

        <div>
          <dt>Linked data</dt>
          <dd className="row tight wrap">
            <a className="chip tag" href={detail.uri} target="_blank" rel="noreferrer">
              {detail.uri?.replace('https://', '')} ↗
            </a>
            <CopyButton text={detail.uri ?? ''} label="Copy URI" />
          </dd>
        </div>
      </dl>
    </>
  )
}

function TermRow({ label, value }: { label: string; value?: string }) {
  if (!value) return null
  return (
    <div>
      <dt>{label}</dt>
      <dd className="small">{value}</dd>
    </div>
  )
}

/**
 * The subject terms carry Iconclass notations, which is the museum's iconography
 * classification. Splitting them out makes the difference between "who is shown"
 * and "what is shown" legible, and both are searchable via aboutActor.
 */
function Iconography({
  detail,
  searchFor,
  navigate,
}: {
  detail: ObjectDetail
  searchFor: (p: Partial<Query>) => void
  navigate: (hash: string) => void
}) {
  const subjects = detail.edm?.subjects ?? []
  const iconclass = subjects.filter((s) => s.notation && /^[0-9]/.test(s.notation))
  const people = subjects.filter((s) => !iconclass.includes(s))

  if (!subjects.length) return <p className="dim small">No subject terms are recorded for this object.</p>

  return (
    <>
      {people.length > 0 && (
        <>
          <h4 className="tiny faint" style={{ textTransform: 'uppercase', letterSpacing: '.6px', margin: '0 0 7px' }}>
            Persons & groups depicted — {people.length}
          </h4>
          <div className="chips" style={{ marginBottom: 18 }}>
            {people.map((s) => (
              <button
                key={s.id}
                className="chip tag"
                title={`aboutActor=${s.label}`}
                onClick={() => searchFor({ aboutActor: [s.label ?? ''] })}
              >
                {s.label}
              </button>
            ))}
          </div>
        </>
      )}

      {iconclass.length > 0 && (
        <>
          <h4 className="tiny faint" style={{ textTransform: 'uppercase', letterSpacing: '.6px', margin: '0 0 7px' }}>
            Iconclass subjects — {iconclass.length}
          </h4>
          <table className="tbl">
            <thead>
              <tr>
                <th>Notation</th>
                <th>Subject</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {iconclass.map((s) => (
                <tr key={s.id}>
                  <td className="mono faint">{s.notation}</td>
                  <td>{s.label}</td>
                  <td className="nowrap">
                    <button className="btn sm ghost" onClick={() => searchFor({ description: s.label ?? '' })} title="Search descriptions">
                      ⌕
                    </button>
                    {s.id && (
                      <button className="btn sm ghost" onClick={() => navigate(`#/vocab/${s.id}`)} title="Open in vocabulary explorer">
                        term
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="tiny faint" style={{ marginTop: 8 }}>
            Notations follow <a href="https://iconclass.org/" target="_blank" rel="noreferrer">Iconclass</a>, the standard system for
            describing what a picture shows.
          </p>
        </>
      )}
    </>
  )
}

function Provenance({ detail }: { detail: ObjectDetail }) {
  const p = detail.edm?.provenance ?? []
  if (!p.length) return <p className="dim small">No provenance statement is published for this object.</p>
  return (
    <div className="prose">
      {p.map((text, i) => (
        <p key={i}>{text}</p>
      ))}
    </div>
  )
}

/**
 * `dcterms:relation` and `dcterms:isReferencedBy` link an object to other
 * collection records and to bibliographic records respectively. Both resolve
 * through the same resolver, so they are hydrated into real thumbnails/titles.
 */
function Related({ detail, navigate }: { detail: ObjectDetail; navigate: (hash: string) => void }) {
  const relatedIds = detail.edm?.relatedObjectIds ?? []
  const referenceIds = detail.edm?.referencedByIds ?? []
  const [related, setRelated] = useState<ObjectRecord[] | null>(null)
  const [refs, setRefs] = useState<ObjectRecord[] | null>(null)
  const [showRefs, setShowRefs] = useState(false)

  useEffect(() => {
    setRelated(null)
    setRefs(null)
    setShowRefs(false)
    if (relatedIds.length) api.objects(relatedIds.slice(0, 24)).then(setRelated).catch(() => setRelated([]))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [detail.id])

  const loadRefs = () => {
    setShowRefs(true)
    if (!refs) api.objects(referenceIds.slice(0, 30)).then(setRefs).catch(() => setRefs([]))
  }

  return (
    <>
      <h4 className="tiny faint" style={{ textTransform: 'uppercase', letterSpacing: '.6px', margin: '0 0 8px' }}>
        Related objects — {relatedIds.length}
      </h4>
      {!relatedIds.length ? (
        <p className="dim small">No related objects are linked.</p>
      ) : !related ? (
        <Spinner label="Resolving related records…" />
      ) : (
        <div className="contact-sheet">
          {related.map((r) => (
            <figure key={r.id} style={{ cursor: 'pointer' }} onClick={() => navigate(`#/object/${r.id}`)}>
              {r.iiifId ? (
                <img src={thumbUrl(r.iiifId, 300)} alt={r.title ?? ''} loading="lazy" />
              ) : (
                <div style={{ aspectRatio: 1, background: 'var(--bg-2)', borderRadius: 3 }} />
              )}
              <figcaption>{r.title ?? r.id}</figcaption>
            </figure>
          ))}
        </div>
      )}

      <h4 className="tiny faint" style={{ textTransform: 'uppercase', letterSpacing: '.6px', margin: '20px 0 8px' }}>
        Referenced by — {referenceIds.length} record{referenceIds.length === 1 ? '' : 's'}
      </h4>
      {!referenceIds.length ? (
        <p className="dim small">No bibliographic references are linked.</p>
      ) : !showRefs ? (
        <button className="btn sm" onClick={loadRefs}>
          Resolve {Math.min(30, referenceIds.length)} references
        </button>
      ) : !refs ? (
        <Spinner label="Resolving references…" />
      ) : (
        <ul className="small dim" style={{ paddingLeft: 16, margin: 0 }}>
          {refs.map((r) => (
            <li key={r.id} style={{ marginBottom: 4 }}>
              {r.unsupported ? (
                <span className="faint mono">{r.id} — not a dc-profile record</span>
              ) : (
                <>
                  {r.title}
                  {r.date ? <span className="faint"> · {r.date}</span> : null}
                </>
              )}
            </li>
          ))}
        </ul>
      )}
    </>
  )
}

function ImagePanel({
  iiifId,
  info,
  navigate,
  objectId,
}: {
  iiifId?: string
  info: ImageInfo | null
  navigate: (hash: string) => void
  objectId: string
}) {
  const toast = useToast()
  if (!iiifId) return <p className="dim small">No IIIF image service for this object.</p>
  if (!info) return <Spinner label="Fetching info.json…" />

  const mp = (info.width * info.height) / 1e6
  const sizes = [400, 800, 1200, 2000, 4000].filter((w) => w <= info.width)

  return (
    <>
      <dl className="kv" style={{ marginBottom: 14 }}>
        <dt>Identifier</dt>
        <dd>{iiifId}</dd>
        <dt>Dimensions</dt>
        <dd>
          {fmtInt(info.width)} × {fmtInt(info.height)} ({mp.toFixed(1)} MP)
        </dd>
        <dt>Compliance</dt>
        <dd>{info.profile ?? '—'}</dd>
        <dt>Formats</dt>
        <dd>{info.formats?.join(', ') ?? '—'}</dd>
        <dt>Qualities</dt>
        <dd>{info.qualities?.join(', ') ?? '—'}</dd>
        <dt>Tile size</dt>
        <dd>{info.tiles?.[0] ? `${info.tiles[0].width}px, scales ${info.tiles[0].scaleFactors.join('/')}` : '—'}</dd>
        <dt>maxArea</dt>
        <dd>{info.maxArea ? `${fmtInt(info.maxArea)} px` : 'unbounded'}</dd>
      </dl>

      <h4 className="tiny faint" style={{ textTransform: 'uppercase', letterSpacing: '.6px', margin: '0 0 6px' }}>
        Extra features
      </h4>
      <div className="chips" style={{ marginBottom: 14 }}>
        {(info.extraFeatures ?? []).map((f) => (
          <span className="pill" key={f}>
            {f}
          </span>
        ))}
      </div>

      <h4 className="tiny faint" style={{ textTransform: 'uppercase', letterSpacing: '.6px', margin: '0 0 6px' }}>
        Quick downloads
      </h4>
      <div className="chips" style={{ marginBottom: 14 }}>
        {sizes.map((w) => (
          <a className="chip tag" key={w} href={thumbUrl(iiifId, w)} target="_blank" rel="noreferrer">
            {w}px
          </a>
        ))}
        <a className="chip tag" href={`https://iiif.micr.io/${iiifId}/full/max/0/default.jpg`} target="_blank" rel="noreferrer">
          max
        </a>
      </div>

      <div className="row wrap">
        <button className="btn primary sm" onClick={() => navigate(`#/studio/${iiifId}?from=${objectId}`)}>
          Open transform studio
        </button>
        <a className="btn sm ghost" href={`https://iiif.micr.io/${iiifId}/info.json`} target="_blank" rel="noreferrer">
          info.json ↗
        </a>
        <a className="btn sm ghost" href={`https://iiif.micr.io/${iiifId}/manifest`} target="_blank" rel="noreferrer">
          manifest ↗
        </a>
        <button
          className="btn sm ghost"
          onClick={() => {
            void navigator.clipboard.writeText(`https://iiif.micr.io/${iiifId}/manifest`)
            toast('Manifest URL copied — paste into Mirador or Universal Viewer')
          }}
        >
          Copy for Mirador
        </button>
      </div>
      <p className="tiny faint" style={{ marginTop: 10 }}>
        The manifest is IIIF Presentation 3.0, so it opens in any compliant viewer.
      </p>
    </>
  )
}

/** Side-by-side access to every metadata profile the resolver publishes. */
function RawData({ id }: { id: string }) {
  const [profiles, setProfiles] = useState<{ token: string; uri: string; mediaTypes: string[] }[] | null>(null)
  const [active, setActive] = useState('dc')
  const [body, setBody] = useState<{ body: string; contentType: string; upstream: string } | null>(null)
  const [loading, setLoading] = useState(false)
  const [err, setErr] = useState<string | null>(null)

  useEffect(() => {
    api
      .objectProfiles(id)
      .then((r) => setProfiles(r.profiles.length ? r.profiles : null))
      .catch(() => setProfiles(null))
  }, [id])

  useEffect(() => {
    const ctrl = new AbortController()
    setLoading(true)
    setErr(null)
    setBody(null)
    api
      .raw(id, active, ctrl.signal)
      .then(setBody)
      .catch((e: unknown) => {
        if ((e as Error)?.name !== 'AbortError') setErr(e instanceof Error ? e.message : 'Failed')
      })
      .finally(() => setLoading(false))
    return () => ctrl.abort()
  }, [id, active])

  const tokens = profiles?.map((p) => p.token) ?? ['dc', 'edm-framed', 'la-framed', 'edm', 'oai_dc', 'la']
  const language = useMemo<'json' | 'xml' | 'text'>(() => {
    const ct = body?.contentType ?? ''
    if (ct.includes('json')) return 'json'
    if (ct.includes('xml')) return 'xml'
    return 'text'
  }, [body])

  const pretty = useMemo(() => {
    if (!body) return ''
    if (language !== 'json') return body.body
    try {
      return JSON.stringify(JSON.parse(body.body), null, 2)
    } catch {
      return body.body
    }
  }, [body, language])

  return (
    <>
      <p className="tiny faint" style={{ margin: '0 0 8px' }}>
        The resolver serves the same record in several vocabularies. Which ones are available is discovered by asking for an unknown
        profile, which makes the resolver list its own capabilities.
      </p>
      <div className="chips" style={{ marginBottom: 10 }}>
        {tokens.map((t) => (
          <button
            key={t}
            className="chip tag"
            aria-pressed={active === t}
            style={active === t ? { borderColor: 'var(--accent)', color: 'var(--accent)' } : undefined}
            onClick={() => setActive(t)}
          >
            {t}
          </button>
        ))}
      </div>

      {body && (
        <div className="row wrap tiny faint" style={{ marginBottom: 8, gap: 8 }}>
          <span className="mono">{body.contentType.split(';')[0]}</span>
          <span>{fmtInt(body.body.length)} bytes</span>
          <a href={body.upstream} target="_blank" rel="noreferrer">
            open raw ↗
          </a>
          <CopyButton text={pretty} label="Copy" />
        </div>
      )}

      {loading && <Spinner label={`Fetching ?_profile=${active} …`} />}
      {err && <div className="note err">{err}</div>}
      {body && <TextBlock text={pretty} language={language} maxHeight="58vh" />}
    </>
  )
}
