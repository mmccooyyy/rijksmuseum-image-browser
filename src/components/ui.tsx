import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'

// ---------------------------------------------------------------- toasts

const ToastCtx = createContext<(message: string) => void>(() => {})

export function ToastProvider({ children }: { children: ReactNode }) {
  const [message, setMessage] = useState<string | null>(null)
  const timer = useRef<number | undefined>(undefined)

  const show = useCallback((text: string) => {
    setMessage(text)
    clearTimeout(timer.current)
    timer.current = setTimeout(() => setMessage(null), 2200) as unknown as number
  }, [])

  useEffect(() => () => clearTimeout(timer.current), [])

  return (
    <ToastCtx.Provider value={show}>
      {children}
      {message && <div className="toast" role="status">{message}</div>}
    </ToastCtx.Provider>
  )
}

export const useToast = () => useContext(ToastCtx)

// ---------------------------------------------------------------- primitives

export function Spinner({ label }: { label?: string }) {
  return (
    <span className="row tight dim small">
      <span className="spinner" /> {label}
    </span>
  )
}

export function CopyButton({ text, label = 'Copy', className = 'btn sm ghost' }: { text: string; label?: string; className?: string }) {
  const toast = useToast()
  return (
    <button
      className={className}
      onClick={async (e) => {
        e.stopPropagation()
        try {
          await navigator.clipboard.writeText(text)
          toast('Copied to clipboard')
        } catch {
          toast('Clipboard blocked by the browser')
        }
      }}
    >
      {label}
    </button>
  )
}

export function Section({
  title,
  children,
  defaultOpen = true,
  right,
  storageKey,
}: {
  title: string
  children: ReactNode
  defaultOpen?: boolean
  right?: ReactNode
  /** When set, the open/closed choice is remembered across reloads. */
  storageKey?: string
}) {
  const key = storageKey ? `rijks.section.${storageKey}` : null
  const [open, setOpen] = useState(() => {
    if (!key) return defaultOpen
    try {
      const saved = localStorage.getItem(key)
      return saved === null ? defaultOpen : saved === '1'
    } catch {
      return defaultOpen
    }
  })

  const toggle = () => {
    const next = !open
    setOpen(next)
    if (!key) return
    try {
      localStorage.setItem(key, next ? '1' : '0')
    } catch {
      /* quota exceeded — the choice just will not persist */
    }
  }

  return (
    <div className="section collapsible">
      <h3>
        <span
          role="button"
          tabIndex={0}
          aria-expanded={open}
          onClick={toggle}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault()
              toggle()
            }
          }}
          style={{ flex: 1, display: 'flex', gap: 6 }}
        >
          <span style={{ width: 8, display: 'inline-block' }}>{open ? '▾' : '▸'}</span>
          {title}
        </span>
        {right}
      </h3>
      {open && children}
    </div>
  )
}

export function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <div className="field">
      <label>
        <span>{label}</span>
        {hint && <code>{hint}</code>}
      </label>
      {children}
    </div>
  )
}

export function Slider({
  label,
  value,
  min,
  max,
  step = 1,
  unit = '',
  onChange,
}: {
  label: string
  value: number
  min: number
  max: number
  step?: number
  unit?: string
  onChange: (v: number) => void
}) {
  return (
    <div className="slider">
      <div className="stack">
        <label>
          <span>{label}</span>
        </label>
        <input type="range" min={min} max={max} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} />
      </div>
      <div className="val">
        {value}
        {unit}
      </div>
    </div>
  )
}

/** Free-text list input: type, press Enter, get a removable chip. */
export function ChipInput({
  values,
  onChange,
  placeholder,
  suggestions,
}: {
  values: string[]
  onChange: (next: string[]) => void
  placeholder?: string
  suggestions?: string[]
}) {
  const [draft, setDraft] = useState('')
  const listId = useMemo(() => `dl-${Math.random().toString(36).slice(2)}`, [])

  const commit = () => {
    const v = draft.trim()
    if (v && !values.includes(v)) onChange([...values, v])
    setDraft('')
  }

  return (
    <>
      <input
        type="text"
        value={draft}
        placeholder={placeholder}
        list={suggestions?.length ? listId : undefined}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault()
            commit()
          } else if (e.key === 'Backspace' && !draft && values.length) {
            onChange(values.slice(0, -1))
          }
        }}
        onBlur={commit}
      />
      {suggestions?.length ? (
        <datalist id={listId}>
          {suggestions.map((s) => (
            <option key={s} value={s} />
          ))}
        </datalist>
      ) : null}
      {values.length > 0 && (
        <div className="chips" style={{ marginTop: 5 }}>
          {values.map((v) => (
            <span className="chip" key={v} title={v}>
              <span>{v}</span>
              <button onClick={() => onChange(values.filter((x) => x !== v))} aria-label={`Remove ${v}`}>
                ×
              </button>
            </span>
          ))}
        </div>
      )}
    </>
  )
}

// ---------------------------------------------------------------- code views

/** Minimal JSON syntax highlighting. Cheap, and good enough for an inspector. */
export function JsonBlock({ value, maxHeight }: { value: unknown; maxHeight?: number | string }) {
  const html = useMemo(() => {
    const text = typeof value === 'string' ? value : JSON.stringify(value, null, 2)
    return highlightJson(text)
  }, [value])
  return <pre className="code" style={{ maxHeight }} dangerouslySetInnerHTML={{ __html: html }} />
}

export function TextBlock({ text, maxHeight, language }: { text: string; maxHeight?: number | string; language?: 'xml' | 'json' | 'text' }) {
  const html = useMemo(() => {
    if (language === 'json') return highlightJson(text)
    if (language === 'xml') return highlightXml(text)
    return escapeHtml(text)
  }, [text, language])
  return <pre className="code" style={{ maxHeight }} dangerouslySetInnerHTML={{ __html: html }} />
}

function escapeHtml(s: string) {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

function highlightJson(text: string) {
  return escapeHtml(text)
    .replace(/(&quot;(?:\\.|[^&\\]|&(?!quot;))*&quot;)(\s*:)/g, '<span class="k">$1</span>$2')
    .replace(/:\s*(&quot;(?:\\.|[^&\\]|&(?!quot;))*&quot;)/g, ': <span class="s">$1</span>')
    .replace(/\b(-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)\b/g, '<span class="n">$1</span>')
    .replace(/\b(true|false|null)\b/g, '<span class="b">$1</span>')
}

function highlightXml(text: string) {
  return escapeHtml(text)
    .replace(/(&lt;\/?)([\w:.-]+)/g, '$1<span class="tag">$2</span>')
    .replace(/([\w:.-]+)=(&quot;[^&]*?&quot;)/g, '<span class="attr">$1</span>=<span class="s">$2</span>')
}

/** Pretty-print XML with indentation, for OAI-PMH responses. */
export function formatXml(xml: string): string {
  const compact = xml.replace(/>\s+</g, '><').trim()
  let depth = 0
  return compact
    .replace(/></g, '>\n<')
    .split('\n')
    .map((line) => {
      if (/^<\/[^>]+>/.test(line)) depth = Math.max(0, depth - 1)
      const out = '  '.repeat(depth) + line
      if (/^<[^!?/][^>]*[^/]>$/.test(line) && !/^<[^>]+>.*<\/[^>]+>$/.test(line)) depth++
      return out
    })
    .join('\n')
}

// ---------------------------------------------------------------- utilities

/** Debounce a value; used to keep live URL previews from hammering the CDN. */
export function useDebounced<T>(value: T, ms: number): T {
  const [debounced, setDebounced] = useState(value)
  useEffect(() => {
    const t = setTimeout(() => setDebounced(value), ms)
    return () => clearTimeout(t)
  }, [value, ms])
  return debounced
}

export function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 5000)
}

export function downloadText(text: string, filename: string, type = 'text/plain') {
  downloadBlob(new Blob([text], { type: `${type};charset=utf-8` }), filename)
}

export function ExternalLinks({ urls }: { urls: string[] }) {
  if (!urls.length) return null
  const label = (u: string) => {
    if (u.includes('wikidata')) return 'Wikidata'
    if (u.includes('rkd.nl')) return 'RKD'
    if (u.includes('viaf.org')) return 'VIAF'
    if (u.includes('ulan')) return 'Getty ULAN'
    if (u.includes('vocab.getty.edu/aat')) return 'Getty AAT'
    if (u.includes('tgn')) return 'Getty TGN'
    if (u.includes('geonames')) return 'GeoNames'
    if (u.includes('id.rijksmuseum.nl')) return 'Rijksmuseum LOD'
    try {
      return new URL(u).hostname.replace(/^www\./, '')
    } catch {
      return u
    }
  }
  return (
    <div className="chips">
      {urls.map((u) => (
        <a className="chip tag" key={u} href={u} target="_blank" rel="noreferrer" title={u}>
          {label(u)} ↗
        </a>
      ))}
    </div>
  )
}
