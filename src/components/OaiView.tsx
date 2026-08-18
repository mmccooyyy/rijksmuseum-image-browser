import { useEffect, useMemo, useState } from 'react'
import { api } from '../lib/api'
import { CopyButton, Spinner, TextBlock, downloadText, formatXml } from './ui'

type Verb = 'Identify' | 'ListMetadataFormats' | 'ListSets' | 'ListIdentifiers' | 'ListRecords' | 'GetRecord'

const VERBS: { verb: Verb; needs: string[]; blurb: string }[] = [
  { verb: 'Identify', needs: [], blurb: 'Repository description: name, base URL, granularity, earliest datestamp, deletion policy.' },
  { verb: 'ListMetadataFormats', needs: [], blurb: 'Which metadata schemas records can be harvested in.' },
  { verb: 'ListSets', needs: [], blurb: 'Every set in the repository. These setSpecs are what the Search API accepts as memberOfSetId.' },
  { verb: 'ListIdentifiers', needs: ['metadataPrefix'], blurb: 'Headers only — cheapest way to enumerate or diff a set.' },
  { verb: 'ListRecords', needs: ['metadataPrefix'], blurb: 'Full records, paged with a resumptionToken.' },
  { verb: 'GetRecord', needs: ['metadataPrefix', 'identifier'], blurb: 'One record by its OAI identifier.' },
]

/**
 * OAI-PMH is the bulk-harvesting interface: it is the only endpoint that
 * supports incremental synchronisation (from/until + resumptionToken) and the
 * only published source of the set list. This exposes every verb directly.
 */
export function OaiView({ navigate }: { navigate: (hash: string) => void }) {
  const [verb, setVerb] = useState<Verb>('Identify')
  const [metadataPrefix, setMetadataPrefix] = useState('oai_dc')
  const [set, setSet] = useState('')
  const [from, setFrom] = useState('')
  const [until, setUntil] = useState('')
  const [identifier, setIdentifier] = useState('')
  const [view, setView] = useState<'xml' | 'json' | 'records'>('records')

  const [result, setResult] = useState<{ url: string; raw: string; json: unknown; error: { code: string; message: string } | null } | null>(null)
  const [loading, setLoading] = useState(false)
  const [err, setErr] = useState<string | null>(null)

  const spec = VERBS.find((v) => v.verb === verb)!

  const run = (overrides: Record<string, string> = {}) => {
    setLoading(true)
    setErr(null)
    const params: Record<string, string> = { verb, ...overrides }
    // A resumptionToken is exclusive — the spec forbids sending it alongside
    // the original selective-harvest arguments.
    if (!params.resumptionToken) {
      if (spec.needs.includes('metadataPrefix') || verb === 'ListRecords' || verb === 'ListIdentifiers' || verb === 'GetRecord') {
        params.metadataPrefix = metadataPrefix
      }
      if (set && (verb === 'ListRecords' || verb === 'ListIdentifiers')) params.set = set
      if (from && (verb === 'ListRecords' || verb === 'ListIdentifiers')) params.from = from
      if (until && (verb === 'ListRecords' || verb === 'ListIdentifiers')) params.until = until
      if (identifier && (verb === 'GetRecord' || verb === 'ListMetadataFormats')) params.identifier = identifier
    }
    api
      .oai(params)
      .then(setResult)
      .catch((e: unknown) => setErr(e instanceof Error ? e.message : 'Request failed'))
      .finally(() => setLoading(false))
  }

  useEffect(() => {
    run()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const pretty = useMemo(() => (result ? formatXml(result.raw) : ''), [result])
  const records = useMemo(() => (result ? extractRecords(result.json) : []), [result])
  const token = useMemo(() => (result ? extractToken(result.json) : null), [result])

  return (
    <div className="main">
      <div className="sidebar scroll">
        <div className="section">
          <h3>OAI-PMH harvester</h3>
          <p className="tiny faint" style={{ marginTop: -4 }}>
            <code className="mono">data.rijksmuseum.nl/oai</code> — protocol 2.0, no key required.
          </p>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 3, marginTop: 10 }}>
            {VERBS.map((v) => (
              <button
                key={v.verb}
                className="btn sm"
                aria-pressed={verb === v.verb}
                style={{
                  justifyContent: 'flex-start',
                  ...(verb === v.verb ? { borderColor: 'var(--accent-dim)', color: 'var(--accent)' } : {}),
                }}
                onClick={() => setVerb(v.verb)}
              >
                {v.verb}
              </button>
            ))}
          </div>
          <p className="tiny faint" style={{ marginTop: 10 }}>{spec.blurb}</p>
        </div>

        <div className="section">
          <h3>Arguments</h3>
          {(spec.needs.includes('metadataPrefix') || verb === 'ListRecords' || verb === 'ListIdentifiers' || verb === 'GetRecord') && (
            <div className="field">
              <label>
                <span>metadataPrefix</span>
              </label>
              <select value={metadataPrefix} onChange={(e) => setMetadataPrefix(e.target.value)}>
                <option value="oai_dc">oai_dc — Dublin Core</option>
                <option value="edm">edm — Europeana Data Model</option>
              </select>
            </div>
          )}

          {(verb === 'ListRecords' || verb === 'ListIdentifiers') && (
            <>
              <div className="field">
                <label>
                  <span>set</span>
                  <code>setSpec</code>
                </label>
                <input type="text" value={set} onChange={(e) => setSet(e.target.value)} placeholder="e.g. 261208" />
              </div>
              <div className="row tight">
                <div className="field grow">
                  <label>
                    <span>from</span>
                  </label>
                  <input type="text" value={from} onChange={(e) => setFrom(e.target.value)} placeholder="2026-01-01T00:00:00Z" />
                </div>
                <div className="field grow">
                  <label>
                    <span>until</span>
                  </label>
                  <input type="text" value={until} onChange={(e) => setUntil(e.target.value)} placeholder="2026-12-31T00:00:00Z" />
                </div>
              </div>
              <p className="tiny faint" style={{ margin: '0 0 10px' }}>
                Granularity is <code className="mono">YYYY-MM-DDThh:mm:ssZ</code>. Using from/until is how you keep a local copy in sync
                instead of re-harvesting everything.
              </p>
            </>
          )}

          {(verb === 'GetRecord' || verb === 'ListMetadataFormats') && (
            <div className="field">
              <label>
                <span>identifier</span>
                <code>{verb === 'GetRecord' ? 'required' : 'optional'}</code>
              </label>
              <input
                type="text"
                value={identifier}
                onChange={(e) => setIdentifier(e.target.value)}
                placeholder="https://id.rijksmuseum.nl/200107928"
              />
            </div>
          )}

          <button className="btn primary wide" onClick={() => run()} disabled={loading}>
            {loading ? <span className="spinner" /> : '▸'} Send request
          </button>

          {token && (
            <div style={{ marginTop: 10 }}>
              <div className="tiny faint" style={{ marginBottom: 4 }}>
                resumptionToken present — the repository has more records.
              </div>
              <button className="btn sm wide" onClick={() => run({ resumptionToken: token })} disabled={loading}>
                Fetch next page →
              </button>
            </div>
          )}
        </div>

        {result && (
          <div className="section">
            <h3>Request</h3>
            <div className="mono tiny" style={{ wordBreak: 'break-all', color: 'var(--fg-dim)' }}>
              {result.url}
            </div>
            <div className="row tight wrap" style={{ marginTop: 8 }}>
              <CopyButton text={result.url} label="Copy URL" />
              <a className="btn sm ghost" href={result.url} target="_blank" rel="noreferrer">
                Raw ↗
              </a>
              <button className="btn sm ghost" onClick={() => downloadText(result.raw, `oai-${verb}.xml`, 'application/xml')}>
                Save XML
              </button>
            </div>
          </div>
        )}
      </div>

      <div className="content">
        <div className="toolbar">
          <div className="seg">
            {(['records', 'xml', 'json'] as const).map((v) => (
              <button key={v} aria-pressed={view === v} onClick={() => setView(v)}>
                {v === 'records' ? 'Parsed' : v.toUpperCase()}
              </button>
            ))}
          </div>
          {result?.error && <span className="pill err">{result.error.code}</span>}
          {records.length > 0 && <span className="tiny faint">{records.length} record{records.length === 1 ? '' : 's'} on this page</span>}
          <div className="spacer" />
          {result && <span className="tiny faint mono">{result.raw.length.toLocaleString()} bytes</span>}
        </div>

        <div className="scroll" style={{ padding: 16 }}>
          {loading && <Spinner label="Harvesting…" />}
          {err && <div className="note err">{err}</div>}
          {result?.error && (
            <div className="note err" style={{ marginBottom: 12 }}>
              <b>{result.error.code}</b> {result.error.message}
            </div>
          )}

          {!loading && result && view === 'xml' && <TextBlock text={pretty} language="xml" />}
          {!loading && result && view === 'json' && <TextBlock text={JSON.stringify(result.json, null, 2)} language="json" />}
          {!loading && result && view === 'records' && (
            <ParsedView verb={verb} json={result.json} records={records} navigate={navigate} onUseSet={setSet} />
          )}
        </div>
      </div>
    </div>
  )
}

// ---------------------------------------------------------------- parsing

type Json = Record<string, any>

const asArray = <T,>(v: T | T[] | undefined): T[] => (v == null ? [] : Array.isArray(v) ? v : [v])

function root(json: unknown): Json {
  return ((json as Json)?.['OAI-PMH'] ?? {}) as Json
}

function extractToken(json: unknown): string | null {
  const r = root(json)
  for (const key of ['ListRecords', 'ListIdentifiers', 'ListSets']) {
    const rt = r[key]?.resumptionToken
    const text = typeof rt === 'object' ? rt?.['#text'] : rt
    if (text) return String(text)
  }
  return null
}

interface FlatRecord {
  identifier?: string
  datestamp?: string
  status?: string
  setSpecs: string[]
  title?: string
  creator?: string
  date?: string
  type?: string
  localId?: string
}

function extractRecords(json: unknown): FlatRecord[] {
  const r = root(json)
  const raw = [...asArray(r.ListRecords?.record), ...asArray(r.ListIdentifiers?.header), ...asArray(r.GetRecord?.record)]
  return raw.map((entry: Json) => {
    const header = entry.header ?? entry
    const dc = entry.metadata?.dc ?? entry.metadata?.['oai_dc:dc'] ?? {}
    const first = (v: unknown) => {
      const a = asArray(v as never)[0] as unknown
      if (a == null) return undefined
      return typeof a === 'object' ? String((a as Json)['#text'] ?? '') : String(a)
    }
    const identifier = first(header.identifier)
    return {
      identifier,
      datestamp: first(header.datestamp),
      status: header['@status'],
      setSpecs: asArray(header.setSpec).map(String),
      title: first(dc.title),
      creator: first(dc.creator),
      date: first(dc.date),
      type: first(dc.type),
      localId: identifier?.split('/').pop(),
    }
  })
}

function ParsedView({
  verb,
  json,
  records,
  navigate,
  onUseSet,
}: {
  verb: Verb
  json: unknown
  records: FlatRecord[]
  navigate: (hash: string) => void
  onUseSet: (id: string) => void
}) {
  const r = root(json)

  if (verb === 'Identify') {
    const id = r.Identify ?? {}
    return (
      <dl className="dl" style={{ maxWidth: 760 }}>
        {Object.entries(id).map(([k, v]) => (
          <div key={k}>
            <dt>{k}</dt>
            <dd className="small mono">{typeof v === 'object' ? JSON.stringify(v) : String(v)}</dd>
          </div>
        ))}
      </dl>
    )
  }

  if (verb === 'ListMetadataFormats') {
    const formats = asArray(r.ListMetadataFormats?.metadataFormat)
    return (
      <table className="tbl" style={{ maxWidth: 900 }}>
        <thead>
          <tr>
            <th>prefix</th>
            <th>namespace</th>
            <th>schema</th>
          </tr>
        </thead>
        <tbody>
          {formats.map((f: Json) => (
            <tr key={String(f.metadataPrefix)}>
              <td className="mono">{String(f.metadataPrefix)}</td>
              <td className="tiny dim">{String(f.metadataNamespace)}</td>
              <td className="tiny dim">
                <a href={String(f.schema)} target="_blank" rel="noreferrer">
                  {String(f.schema)}
                </a>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    )
  }

  if (verb === 'ListSets') {
    const sets = asArray(r.ListSets?.set)
    return (
      <>
        <p className="tiny faint">
          {sets.length} sets on this page. Each <code className="mono">setSpec</code> can be passed to the Search API as{' '}
          <code className="mono">memberOfSetId</code>.
        </p>
        <table className="tbl">
          <thead>
            <tr>
              <th>setSpec</th>
              <th>setName</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {sets.map((s: Json) => (
              <tr key={String(s.setSpec)}>
                <td className="mono">{String(s.setSpec)}</td>
                <td>{decodeEntities(String(s.setName ?? ''))}</td>
                <td className="nowrap">
                  <button className="btn sm ghost" onClick={() => onUseSet(String(s.setSpec))}>
                    harvest
                  </button>
                  <button
                    className="btn sm ghost"
                    onClick={() => navigate(`#/search?memberOfSetId=${encodeURIComponent(String(s.setSpec))}&imageAvailable=true`)}
                  >
                    browse
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </>
    )
  }

  if (!records.length) return <p className="dim small">No records in this response.</p>

  return (
    <table className="tbl">
      <thead>
        <tr>
          <th>datestamp</th>
          <th>title</th>
          <th>creator</th>
          <th>date</th>
          <th>sets</th>
          <th />
        </tr>
      </thead>
      <tbody>
        {records.map((rec, i) => (
          <tr key={(rec.identifier ?? '') + i}>
            <td className="mono tiny faint nowrap">{rec.datestamp}</td>
            <td>
              {rec.status === 'deleted' ? <span className="pill err">deleted</span> : null} {rec.title ?? <span className="faint mono">{rec.localId}</span>}
            </td>
            <td className="tiny dim">{rec.creator ?? '—'}</td>
            <td className="tiny faint mono">{rec.date ?? '—'}</td>
            <td className="tiny faint mono">{rec.setSpecs.slice(0, 3).join(' ')}</td>
            <td>
              {rec.localId && (
                <button className="btn sm ghost" onClick={() => navigate(`#/object/${rec.localId}`)}>
                  open
                </button>
              )}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}

function decodeEntities(s: string) {
  const el = document.createElement('textarea')
  el.innerHTML = s
  return el.value
}
