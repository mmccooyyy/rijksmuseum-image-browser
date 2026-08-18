import { useEffect, useState } from 'react'
import { api, apiMode } from '../lib/api'
import { CopyButton } from './ui'

interface Capability {
  name: string
  endpoint: string
  docs: string
  surfaced: string
  notes: string
}

const CAPABILITIES: Capability[] = [
  {
    name: 'Search API',
    endpoint: 'https://data.rijksmuseum.nl/search/collection',
    docs: 'https://data.rijksmuseum.nl/docs/search',
    surfaced: 'Browse tab — every one of the 11 parameters, repeated values, wildcards, pageToken paging.',
    notes:
      'Returns Linked Art OrderedCollectionPage: up to 100 bare identifiers per page plus a total. No facets, no sort, no page-size control — sorting and facet counts in this app are computed over the resolved page and labelled as such.',
  },
  {
    name: 'Linked Data resolver',
    endpoint: 'https://id.rijksmuseum.nl/{id}?_profile={token}',
    docs: 'https://data.rijksmuseum.nl/docs/http/',
    surfaced: 'Object view — Overview/Iconography/Provenance/Related tabs, plus a Raw data inspector for every profile.',
    notes:
      'Search returns identifiers only, so each record needs its own resolver request. Profiles: dc (compact JSON-LD), edm-framed (richest JSON), la-framed (Linked Art), edm (RDF/XML), oai_dc (XML), la (N-Triples). Asking for an unknown profile makes the resolver enumerate what it supports.',
  },
  {
    name: 'IIIF Image API 3.0',
    endpoint: 'https://iiif.micr.io/{id}/{region}/{size}/{rotation}/{quality}.{format}',
    docs: 'https://data.rijksmuseum.nl/tutorials/iiif/',
    surfaced: 'Transform studio — every path segment as a control, validated against info.json; deep-zoom viewer on the object page.',
    notes:
      'Level 2 compliance. Permitted behaviours vary per image via extraFeatures. Note that the advertised maxArea (17.55 MP) is not what the service enforces — it serves past it and refuses above 42.25 MP — so the studio treats the former as advisory and the latter as the real ceiling.',
  },
  {
    name: 'IIIF Presentation 3.0',
    endpoint: 'https://iiif.micr.io/{id}/manifest',
    docs: 'https://iiif.io/api/presentation/3.0/',
    surfaced: 'Object → Image tab (copy for Mirador); Lightbox exports a IIIF Collection wrapping many manifests.',
    notes: 'Canvas dimensions and the embedded ImageService3 description; opens in any compliant viewer.',
  },
  {
    name: 'OAI-PMH',
    endpoint: 'https://data.rijksmuseum.nl/oai?verb=…',
    docs: 'https://data.rijksmuseum.nl/tutorials/oai-pmh/',
    surfaced: 'Harvest tab — all six verbs, selective harvesting, resumptionToken paging, parsed and raw views.',
    notes:
      'The only interface for bulk and incremental sync (from/until), and the only published source of set identifiers — which the search sidebar reuses to populate its memberOfSetId picker.',
  },
  {
    name: 'IIIF Change Discovery',
    endpoint: 'https://data.rijksmuseum.nl/cd/collection.json',
    docs: 'https://data.rijksmuseum.nl/tutorials/iiif/',
    surfaced: 'Activity tab — newest-first feed of Create/Update/Delete, collapsed per object, with thumbnail resolution.',
    notes: 'The root collection advertises only `last`, so the stream is walked backwards through `prev`.',
  },
  {
    name: 'SKOS & Linked Art vocabularies',
    endpoint: 'https://id.rijksmuseum.nl/{id}?_profile=skos-framed | la-framed',
    docs: 'https://data.rijksmuseum.nl/docs/data-dumps/',
    surfaced: 'Vocabulary explorer — broader/narrower/related navigation, name variants, authority links.',
    notes:
      'Concepts resolve as SKOS, actors as Linked Art. Both carry exactMatch/sameAs links out to Wikidata, Getty AAT/ULAN/TGN, RKD, VIAF and GeoNames.',
  },
  {
    name: 'Linked Data Event Stream',
    endpoint: 'https://data.rijksmuseum.nl/ldes/collection.json',
    docs: 'https://data.rijksmuseum.nl/docs/ldes/',
    surfaced: 'Not surfaced.',
    notes:
      'An immutable append-only stream intended for replicating the full graph into a local triple store. It carries the same record changes this app already shows through Change Discovery, in a form aimed at server-side consumers rather than an interactive browser.',
  },
]

export function AboutView({ navigate }: { navigate: (hash: string) => void }) {
  const [meta, setMeta] = useState<Awaited<ReturnType<typeof api.meta>> | null>(null)

  useEffect(() => {
    const tick = () => api.meta().then(setMeta).catch(() => {})
    tick()
    const t = setInterval(tick, 4000)
    return () => clearInterval(t)
  }, [])

  return (
    <div className="scroll" style={{ padding: '24px 28px 60px', width: '100%' }}>
      <div style={{ maxWidth: 940 }}>
        <h1 style={{ fontFamily: 'var(--serif)', fontWeight: 500, margin: '0 0 6px' }}>What this app talks to</h1>
        <p className="dim" style={{ maxWidth: 720 }}>
          Everything here comes from the Rijksmuseum's open data services. No API key is needed for any of it.
          {apiMode === 'proxy' ? (
            <>
              {' '}
              Requests pass through a small local proxy that caches responses, bounds fan-out when resolving 100 identifiers per search
              page, and converts OAI-PMH XML to JSON.
            </>
          ) : (
            <>
              {' '}
              This is the static build, so there is no server: the page calls <code className="mono">data.rijksmuseum.nl</code> and{' '}
              <code className="mono">iiif.micr.io</code> directly, using the same client the proxy uses. Every endpoint sends{' '}
              <code className="mono">access-control-allow-origin: *</code>, which is what makes that possible. Caching and the concurrency
              cap still apply, but per tab rather than shared across visitors.
            </>
          )}
        </p>

        {meta && (
          <div className="row wrap" style={{ margin: '16px 0 26px', gap: 8 }}>
            <span className={`pill ${apiMode === 'direct' ? 'accent' : ''}`} title="How this build reaches the APIs">
              {apiMode === 'direct' ? 'direct from browser' : 'via local proxy'}
            </span>
            <span className="pill">cache entries {meta.cache.entries.toLocaleString()}</span>
            <span className="pill ok">hits {meta.cache.hits.toLocaleString()}</span>
            <span className="pill">misses {meta.cache.misses.toLocaleString()}</span>
            <span className="pill accent">upstream requests {meta.cache.upstreamCalls.toLocaleString()}</span>
          </div>
        )}

        {CAPABILITIES.map((c) => {
          const unsurfaced = c.surfaced === 'Not surfaced.'
          return (
            <section
              key={c.name}
              style={{
                borderTop: '1px solid var(--line)',
                padding: '16px 0',
                opacity: unsurfaced ? 0.72 : 1,
              }}
            >
              <div className="row wrap" style={{ alignItems: 'baseline' }}>
                <h2 style={{ fontSize: 15, margin: 0, fontWeight: 600 }}>{c.name}</h2>
                {unsurfaced && <span className="pill warn">not surfaced</span>}
                <div className="spacer" />
                <a className="tiny" href={c.docs} target="_blank" rel="noreferrer">
                  docs ↗
                </a>
              </div>
              <div className="row tight" style={{ margin: '7px 0' }}>
                <code className="mono dim" style={{ overflowWrap: 'anywhere' }}>
                  {c.endpoint}
                </code>
                <CopyButton text={c.endpoint} label="copy" />
              </div>
              <p className="small" style={{ margin: '0 0 6px' }}>
                <b style={{ color: 'var(--accent)' }}>In this app:</b> {c.surfaced}
              </p>
              <p className="small dim" style={{ margin: 0 }}>
                {c.notes}
              </p>
            </section>
          )
        })}

        <section style={{ borderTop: '1px solid var(--line)', paddingTop: 20, marginTop: 8 }}>
          <h2 style={{ fontSize: 15, fontWeight: 600 }}>Things worth knowing</h2>
          <ul className="small dim" style={{ lineHeight: 1.7, paddingLeft: 18 }}>
            <li>
              Repeated search parameters are <b>ANDed</b>, not ORed. <code className="mono">creator=A&amp;creator=B</code> means an object
              credited to both, which is usually zero results.
            </li>
            <li>
              Wildcards (<code className="mono">*</code>, <code className="mono">?</code>) work on{' '}
              <code className="mono">objectNumber</code> and <code className="mono">creationDate</code> only.
            </li>
            <li>
              Paging is by opaque <code className="mono">pageToken</code>, forward-only, 100 results per page. There is no offset parameter,
              so jumping to page 40 means walking 40 pages.
            </li>
            <li>
              Titles and descriptions are often Dutch-only in <code className="mono">dc</code>; <code className="mono">edm-framed</code>{' '}
              usually carries both languages, which is why the object view prefers it.
            </li>
            <li>
              <b>The image service undersells itself.</b> Every image advertises{' '}
              <code className="mono">maxArea: 17550000</code>, but requests are only refused above <b>42.25 MP</b> (6500×6500).{' '}
              <code className="mono">size=max</code> is clamped to that rather than rejected.
            </li>
            <li>
              <b>Mirroring is not implemented.</b> <code className="mono">mirroring</code> is absent from{' '}
              <code className="mono">extraFeatures</code> and any <code className="mono">!</code> rotation prefix returns{' '}
              <code className="mono">400 “No rotation specified”</code>. Rotation is limited to 0/90/180/270.
            </li>
            <li>
              <b>Some legal requests still fail.</b> <code className="mono">full/1200,/0/gray.webp</code> returns{' '}
              <code className="mono">400 “RuntimeError: memory access out of bounds”</code> while 800, 1000 and 1100px all work — a
              size-dependent fault in the greyscale WebP path that no capability document predicts.
            </li>
            <li>
              The change stream mixes collection objects with the library's bibliographic records. The latter serve BIBFRAME and schema.org
              profiles, and answer <code className="mono">406</code> to a request for <code className="mono">dc</code>.
            </li>
            <li>
              Unknown identifiers do not reliably 404 — non-object ids resolve to a profile list instead, which is how this app tells an
              artwork from a vocabulary term.
            </li>
            <li>
              Geographic coordinates in the EDM records report latitude and longitude the other way round from the WGS84 convention, so this
              app shows them verbatim rather than plotting them.
            </li>
            <li>
              Image rights vary per object. Much of the collection is Public Domain Mark 1.0, but check the rights statement on each record
              before reusing an image.
            </li>
          </ul>
        </section>

        <div className="row wrap" style={{ marginTop: 22 }}>
          <button className="btn primary" onClick={() => navigate('#/search?imageAvailable=true')}>
            Start browsing
          </button>
          <button className="btn" onClick={() => navigate('#/studio/PJEZO?from=200107928')}>
            Open the studio on The Night Watch
          </button>
          <a className="btn ghost" href="https://data.rijksmuseum.nl/tutorials/" target="_blank" rel="noreferrer">
            Official tutorials ↗
          </a>
        </div>
      </div>
    </div>
  )
}
