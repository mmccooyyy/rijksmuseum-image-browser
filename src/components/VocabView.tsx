import { useEffect, useState } from 'react'
import { api } from '../lib/api'
import { searchHash } from '../lib/route'
import { EMPTY_QUERY, type ActorDetail, type ConceptDetail } from '../lib/types'
import { ExternalLinks, JsonBlock, Spinner } from './ui'

/**
 * The resolver publishes concepts as SKOS and actors as Linked Art, which is
 * where the collection's own controlled vocabularies live. Following broader /
 * narrower relations turns a single term on an object record into a browsable
 * thesaurus, and each node links back into a real search.
 */
export function VocabView({ id, kind, navigate }: { id: string; kind: 'vocab' | 'actor'; navigate: (hash: string) => void }) {
  const [concept, setConcept] = useState<ConceptDetail | null>(null)
  const [actor, setActor] = useState<ActorDetail | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [showRaw, setShowRaw] = useState(false)

  useEffect(() => {
    const ctrl = new AbortController()
    setConcept(null)
    setActor(null)
    setErr(null)
    setShowRaw(false)

    const load = kind === 'actor' ? api.actor(id, ctrl.signal).then(setActor) : api.concept(id, ctrl.signal).then(setConcept)
    load.catch((e: unknown) => {
      if ((e as Error)?.name === 'AbortError') return
      // A term id and an actor id look identical, so fall back to the other
      // profile rather than dead-ending on a 502.
      const other = kind === 'actor' ? api.concept(id, ctrl.signal).then(setConcept) : api.actor(id, ctrl.signal).then(setActor)
      other.catch(() => setErr(e instanceof Error ? e.message : 'Could not resolve this identifier'))
    })
    return () => ctrl.abort()
  }, [id, kind])

  if (err) {
    return (
      <div className="empty">
        <h2>Could not resolve {id}</h2>
        <p className="small">{err}</p>
      </div>
    )
  }

  if (!concept && !actor) {
    return (
      <div className="empty">
        <Spinner label={`Resolving ${id} …`} />
      </div>
    )
  }

  if (actor) {
    const name = actor.names[0] ?? id
    return (
      <div className="scroll" style={{ padding: 24, width: '100%' }}>
        <div style={{ maxWidth: 780 }}>
          <span className="pill accent">{actor.type ?? 'Actor'}</span>
          <h1 style={{ fontFamily: 'var(--serif)', fontWeight: 500, margin: '10px 0 4px' }}>{name}</h1>
          <div className="dim">
            {actor.born ?? '?'} – {actor.died ?? '?'}
          </div>

          <div className="row wrap" style={{ margin: '16px 0' }}>
            <button className="btn primary" onClick={() => navigate(searchHash({ ...EMPTY_QUERY, creator: [name], imageAvailable: 'true' }))}>
              Objects created by this actor
            </button>
            <button className="btn" onClick={() => navigate(searchHash({ ...EMPTY_QUERY, aboutActor: [name], imageAvailable: 'true' }))}>
              Objects depicting this actor
            </button>
          </div>

          {actor.names.length > 1 && (
            <>
              <h3 className="tiny faint" style={{ textTransform: 'uppercase', letterSpacing: '.6px' }}>
                Name variants
              </h3>
              <div className="chips" style={{ marginBottom: 18 }}>
                {actor.names.map((n) => (
                  <button
                    key={n}
                    className="chip tag"
                    onClick={() => navigate(searchHash({ ...EMPTY_QUERY, creator: [n], imageAvailable: 'true' }))}
                    title="Search this spelling"
                  >
                    {n}
                  </button>
                ))}
              </div>
            </>
          )}

          {actor.notes.length > 0 && (
            <>
              <h3 className="tiny faint" style={{ textTransform: 'uppercase', letterSpacing: '.6px' }}>
                Notes
              </h3>
              <div className="prose" style={{ marginBottom: 18 }}>
                {actor.notes.map((n, i) => (
                  <p key={i}>{n}</p>
                ))}
              </div>
            </>
          )}

          {actor.equivalent.length > 0 && (
            <>
              <h3 className="tiny faint" style={{ textTransform: 'uppercase', letterSpacing: '.6px' }}>
                Same as
              </h3>
              <ExternalLinks urls={actor.equivalent} />
            </>
          )}

          <RawToggle show={showRaw} setShow={setShowRaw} value={actor.raw} id={id} profile="la-framed" />
        </div>
      </div>
    )
  }

  const c = concept!
  const label = c.label ?? c.labels?.en ?? c.labels?.nl ?? id
  const nav = (nid?: string) => nid && navigate(`#/vocab/${nid}`)

  return (
    <div className="scroll" style={{ padding: 24, width: '100%' }}>
      <div style={{ maxWidth: 780 }}>
        <span className="pill accent">SKOS Concept</span>
        <h1 style={{ fontFamily: 'var(--serif)', fontWeight: 500, margin: '10px 0 4px' }}>{label}</h1>
        {c.labels && (
          <div className="dim small">
            {Object.entries(c.labels).map(([lang, value]) => (
              <span key={lang} style={{ marginRight: 12 }}>
                <span className="faint mono">{lang}</span> {value}
              </span>
            ))}
          </div>
        )}

        <div className="row wrap" style={{ margin: '16px 0' }}>
          <button
            className="btn primary"
            onClick={() => navigate(searchHash({ ...EMPTY_QUERY, type: [c.labels?.en ?? label], imageAvailable: 'true' }))}
          >
            Search as object type
          </button>
          <button
            className="btn"
            onClick={() => navigate(searchHash({ ...EMPTY_QUERY, material: [c.labels?.en ?? label], imageAvailable: 'true' }))}
          >
            as material
          </button>
          <button
            className="btn"
            onClick={() => navigate(searchHash({ ...EMPTY_QUERY, technique: [c.labels?.en ?? label], imageAvailable: 'true' }))}
          >
            as technique
          </button>
        </div>
        <p className="tiny faint" style={{ marginTop: -8 }}>
          The Search API matches terms by name across separate parameters, so the same word can be meaningful as a type, a material or a
          technique — try whichever fits.
        </p>

        <div className="two-col" style={{ marginTop: 20 }}>
          <Relations title="Broader" items={c.broader} onOpen={nav} hint="More general terms above this one." />
          <Relations title="Narrower" items={c.narrower} onOpen={nav} hint="More specific terms beneath this one." />
          <Relations title="Related" items={c.related} onOpen={nav} hint="Associated but not hierarchical." />
        </div>

        {c.exactMatch.length > 0 && (
          <>
            <h3 className="tiny faint" style={{ textTransform: 'uppercase', letterSpacing: '.6px', marginTop: 20 }}>
              Exact matches in other vocabularies
            </h3>
            <ExternalLinks urls={c.exactMatch} />
          </>
        )}

        <RawToggle show={showRaw} setShow={setShowRaw} value={c.raw} id={id} profile="skos-framed" />
      </div>
    </div>
  )
}

function Relations({
  title,
  items,
  onOpen,
  hint,
}: {
  title: string
  items: { id?: string; label?: string }[]
  onOpen: (id?: string) => void
  hint: string
}) {
  return (
    <div>
      <h3 className="tiny faint" style={{ textTransform: 'uppercase', letterSpacing: '.6px', margin: '0 0 4px' }}>
        {title} — {items.length}
      </h3>
      <p className="tiny faint" style={{ margin: '0 0 8px' }}>
        {hint}
      </p>
      {items.length === 0 ? (
        <p className="small faint">None recorded.</p>
      ) : (
        <div className="chips">
          {items.map((t) => (
            <button key={t.id ?? t.label} className="chip tag" onClick={() => onOpen(t.id)}>
              {t.label ?? t.id}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

function RawToggle({
  show,
  setShow,
  value,
  id,
  profile,
}: {
  show: boolean
  setShow: (v: boolean) => void
  value: unknown
  id: string
  profile: string
}) {
  return (
    <div style={{ marginTop: 24 }}>
      <div className="row wrap">
        <button className="btn sm ghost" onClick={() => setShow(!show)}>
          {show ? 'Hide' : 'Show'} raw <code className="mono">?_profile={profile}</code>
        </button>
        <a className="btn sm ghost" href={`https://id.rijksmuseum.nl/${id}?_profile=${profile}`} target="_blank" rel="noreferrer">
          open ↗
        </a>
      </div>
      {show && (
        <div style={{ marginTop: 8 }}>
          <JsonBlock value={value} maxHeight={420} />
        </div>
      )}
    </div>
  )
}
