import { useEffect, useMemo, useState } from 'react'
import { api, describeQuery } from '../lib/api'
import { EMPTY_QUERY, type OaiSet, type Query } from '../lib/types'
import { ChipInput, Field, Section, Spinner, useToast } from './ui'
import type { HistoryEntry } from '../lib/store'

/**
 * Every parameter the Search API accepts, mapped one-to-one onto a control.
 * Repeatable parameters get chip inputs because the API ANDs repeated values —
 * so `creator=A&creator=B` means "by both", not "by either", which the hints say.
 */

const TYPE_SUGGESTIONS = [
  'painting', 'print', 'drawing', 'photograph', 'sculpture', 'furniture', 'jewellery',
  'ship model', 'costume', 'porcelain', 'glass', 'medal', 'coin', 'book', 'weapon', 'tile',
]
const MATERIAL_SUGGESTIONS = [
  'canvas', 'paper', 'panel', 'oil paint (paint)', 'ink', 'silver', 'gold', 'wood', 'silk',
  'porcelain', 'glass', 'copper', 'ivory', 'linen', 'marble',
]
const TECHNIQUE_SUGGESTIONS = [
  'etching', 'engraving', 'painting', 'woodcut', 'drypoint', 'lithography', 'albumen print',
  'gilding', 'weaving', 'casting', 'embroidering',
]
const CREATOR_SUGGESTIONS = [
  'Rembrandt van Rijn', 'Johannes Vermeer', 'Vincent van Gogh', 'Jan Steen', 'Frans Hals',
  'Jacob van Ruisdael', 'Hendrick Avercamp', 'Albrecht Dürer', 'Utagawa Hiroshige',
  'Katsushika Hokusai', 'Anonymous', 'Jacob Houbraken', 'Reinier Vinkeles',
]

export interface Example {
  label: string
  query: Query
}

export const EXAMPLES: Example[] = [
  { label: 'Rembrandt paintings', query: { ...EMPTY_QUERY, creator: ['Rembrandt van Rijn'], type: ['painting'] } },
  { label: 'Vermeer', query: { ...EMPTY_QUERY, creator: ['Johannes Vermeer'] } },
  { label: 'Etchings on paper, 1600s', query: { ...EMPTY_QUERY, technique: ['etching'], material: ['paper'], creationDate: '16??' } },
  { label: 'Japanese prints', query: { ...EMPTY_QUERY, creator: ['Utagawa Hiroshige'], type: ['print'] } },
  { label: 'Delft tiles', query: { ...EMPTY_QUERY, type: ['tile'], material: ['earthenware'] } },
  { label: 'Ship models', query: { ...EMPTY_QUERY, type: ['ship model'] } },
  { label: '19th-century photographs', query: { ...EMPTY_QUERY, type: ['photograph'], creationDate: '18??' } },
  { label: 'Objects depicting Napoleon', query: { ...EMPTY_QUERY, aboutActor: ['Napoleon Bonaparte'] } },
  { label: 'The Night Watch (SK-C-5)', query: { ...EMPTY_QUERY, objectNumber: 'SK-C-5' } },
  { label: 'Whole SK-A-* series', query: { ...EMPTY_QUERY, objectNumber: 'SK-A-1*' } },
  { label: 'Van Gogh self-portraits', query: { ...EMPTY_QUERY, creator: ['Vincent van Gogh'], title: 'zelfportret' } },
  { label: 'Silver, 18th century', query: { ...EMPTY_QUERY, material: ['silver'], creationDate: '17??' } },
]

export function SearchPanel({
  draft,
  setDraft,
  onSubmit,
  loading,
  history,
  onRunHistory,
  onClearHistory,
  setNames,
}: {
  draft: Query
  setDraft: (q: Query) => void
  onSubmit: (q: Query) => void
  loading: boolean
  history: HistoryEntry[]
  onRunHistory: (search: string) => void
  onClearHistory: () => void
  setNames: Map<string, string>
}) {
  const patch = (p: Partial<Query>) => setDraft({ ...draft, ...p })
  const submit = () => onSubmit(draft)

  return (
    <form
      className="sidebar scroll"
      onSubmit={(e) => {
        e.preventDefault()
        submit()
      }}
    >
      <div className="section">
        <div className="row">
          <button className="btn primary grow" type="submit" disabled={loading}>
            {loading ? <span className="spinner" /> : '⌕'} Search
          </button>
          <button className="btn ghost" type="button" onClick={() => onSubmit({ ...EMPTY_QUERY, imageAvailable: draft.imageAvailable })}>
            Reset
          </button>
        </div>
        <div className="tiny faint" style={{ marginTop: 8 }}>{describeQuery(draft, setNames)}</div>
      </div>

      <Section title="Who & what">
        <Field label="Creator" hint="creator">
          <ChipInput
            values={draft.creator}
            onChange={(creator) => patch({ creator })}
            placeholder="Rembrandt van Rijn ⏎"
            suggestions={CREATOR_SUGGESTIONS}
          />
        </Field>
        <Field label="Object type" hint="type">
          <ChipInput values={draft.type} onChange={(type) => patch({ type })} placeholder="painting ⏎" suggestions={TYPE_SUGGESTIONS} />
        </Field>
        <Field label="Material" hint="material">
          <ChipInput
            values={draft.material}
            onChange={(material) => patch({ material })}
            placeholder="canvas ⏎"
            suggestions={MATERIAL_SUGGESTIONS}
          />
        </Field>
        <Field label="Technique" hint="technique">
          <ChipInput
            values={draft.technique}
            onChange={(technique) => patch({ technique })}
            placeholder="etching ⏎"
            suggestions={TECHNIQUE_SUGGESTIONS}
          />
        </Field>
        <Field label="Person or group depicted" hint="aboutActor">
          <ChipInput values={draft.aboutActor} onChange={(aboutActor) => patch({ aboutActor })} placeholder="Napoleon Bonaparte ⏎" />
        </Field>
        <p className="tiny faint" style={{ margin: '2px 0 0' }}>
          Repeated values are combined with <b>AND</b>, not OR — two creators means objects credited to both.
        </p>
      </Section>

      <Section title="Words & dates">
        <Field label="Title contains" hint="title">
          <input type="text" value={draft.title} onChange={(e) => patch({ title: e.target.value })} placeholder="Night Watch" />
        </Field>
        <Field label="Description contains" hint="description">
          <input type="text" value={draft.description} onChange={(e) => patch({ description: e.target.value })} placeholder="winter landscape" />
        </Field>
        <Field label="Creation date" hint="creationDate · * ?">
          <input type="text" value={draft.creationDate} onChange={(e) => patch({ creationDate: e.target.value })} placeholder="1642 or 16??" />
        </Field>
        <Field label="Object number" hint="objectNumber · * ?">
          <input
            type="text"
            value={draft.objectNumber}
            onChange={(e) => patch({ objectNumber: e.target.value })}
            placeholder="SK-C-5 or SK-A-1*"
          />
        </Field>
        <p className="tiny faint" style={{ margin: '2px 0 0' }}>
          Wildcards work on the two fields marked <code className="mono">* ?</code> only: <code className="mono">*</code> any run of
          characters, <code className="mono">?</code> exactly one.
        </p>
      </Section>

      <SetPicker values={draft.memberOfSetId} onChange={(memberOfSetId) => patch({ memberOfSetId })} />

      <Section title="Images">
        <div className="row tight wrap">
          {(
            [
              ['true', 'With image'],
              ['false', 'Without image'],
              ['', 'Either'],
            ] as const
          ).map(([value, label]) => (
            <button
              key={label}
              type="button"
              className="btn sm"
              aria-pressed={draft.imageAvailable === value}
              style={draft.imageAvailable === value ? { borderColor: 'var(--accent-dim)', color: 'var(--accent)' } : undefined}
              onClick={() => patch({ imageAvailable: value })}
            >
              {label}
            </button>
          ))}
        </div>
        <p className="tiny faint" style={{ margin: '6px 0 0' }}>
          <code className="mono">imageAvailable</code> — objects without an image have metadata only and cannot be zoomed or transformed.
        </p>
      </Section>

      <Section title="Example searches">
        <div className="chips">
          {EXAMPLES.map((ex) => (
            <button
              key={ex.label}
              type="button"
              className="chip tag"
              onClick={() => onSubmit({ ...ex.query, imageAvailable: draft.imageAvailable || 'true' })}
            >
              {ex.label}
            </button>
          ))}
        </div>
      </Section>

      {history.length > 0 && (
        <Section
          title="Recent searches"
          defaultOpen={false}
          right={
            <button type="button" className="btn sm ghost" onClick={onClearHistory}>
              Clear
            </button>
          }
        >
          <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
            {history.map((h) => (
              <button
                key={h.search + h.at}
                type="button"
                className="btn sm ghost"
                style={{ justifyContent: 'space-between', textAlign: 'left' }}
                onClick={() => onRunHistory(h.search)}
                title={h.label}
              >
                <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{h.label}</span>
                <span className="tiny faint nowrap">{h.total.toLocaleString()}</span>
              </button>
            ))}
          </div>
        </Section>
      )}
    </form>
  )
}

/**
 * `memberOfSetId` takes opaque numeric set ids. The only published list of them
 * is OAI-PMH's ListSets, so it is harvested once (server-side, cached 12h) and
 * presented as a searchable picker rather than asking the user to guess numbers.
 */
function SetPicker({ values, onChange }: { values: string[]; onChange: (next: string[]) => void }) {
  const [sets, setSets] = useState<OaiSet[] | null>(null)
  const [loading, setLoading] = useState(false)
  const [filter, setFilter] = useState('')
  const toast = useToast()

  useEffect(() => {
    // Pre-load if the query already references sets, so chips can show names.
    if (values.length && !sets && !loading) void load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [values.length])

  async function load() {
    setLoading(true)
    try {
      setSets(await api.sets())
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not load sets')
    } finally {
      setLoading(false)
    }
  }

  const byId = useMemo(() => new Map((sets ?? []).map((s) => [s.id, s.name])), [sets])
  const matches = useMemo(() => {
    if (!sets) return []
    const f = filter.trim().toLowerCase()
    if (!f) return sets.slice(0, 40)
    return sets.filter((s) => s.name.toLowerCase().includes(f) || s.id.includes(f)).slice(0, 60)
  }, [sets, filter])

  return (
    <Section title="Collection sets" defaultOpen={false} right={<span className="tiny faint">{sets ? `${sets.length}` : ''}</span>}>
      {values.length > 0 && (
        <div className="chips" style={{ marginBottom: 8 }}>
          {values.map((id) => (
            <span className="chip" key={id} title={id}>
              <span>{byId.get(id) ?? id}</span>
              <button onClick={() => onChange(values.filter((v) => v !== id))} aria-label={`Remove set ${id}`}>
                ×
              </button>
            </span>
          ))}
        </div>
      )}
      {!sets ? (
        <button className="btn sm wide" type="button" onClick={load} disabled={loading}>
          {loading ? <Spinner label="Harvesting ListSets…" /> : 'Load set list from OAI-PMH'}
        </button>
      ) : (
        <>
          <input type="search" placeholder="Filter sets…" value={filter} onChange={(e) => setFilter(e.target.value)} />
          <div style={{ maxHeight: 210, overflowY: 'auto', marginTop: 6 }}>
            {matches.map((s) => (
              <button
                key={s.id}
                type="button"
                className="btn sm ghost wide"
                style={{ justifyContent: 'space-between', textAlign: 'left', marginBottom: 2 }}
                disabled={values.includes(s.id)}
                onClick={() => onChange([...values, s.id])}
              >
                <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{s.name}</span>
                <span className="tiny faint mono nowrap">{s.id}</span>
              </button>
            ))}
            {!matches.length && <p className="tiny faint">No sets match “{filter}”.</p>}
          </div>
        </>
      )}
    </Section>
  )
}
