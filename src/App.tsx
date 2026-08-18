import { useEffect, useMemo, useState } from 'react'
import { queryFromParams, useRoute } from './lib/route'
import { useLightbox } from './lib/store'
import { api } from './lib/api'
import { BrowseView } from './components/BrowseView'
import { ObjectView } from './components/ObjectView'
import { StudioView } from './components/StudioView'
import { OaiView } from './components/OaiView'
import { ChangesView } from './components/ChangesView'
import { LightboxView } from './components/LightboxView'
import { VocabView } from './components/VocabView'
import { AboutView } from './components/AboutView'

const NAV: { key: string; label: string; hash: string }[] = [
  { key: 'search', label: 'Browse', hash: '#/search?imageAvailable=true' },
  { key: 'studio', label: 'Studio', hash: '#/studio' },
  { key: 'lightbox', label: 'Lightbox', hash: '#/lightbox' },
  { key: 'oai', label: 'Harvest', hash: '#/oai' },
  { key: 'changes', label: 'Activity', hash: '#/changes' },
  { key: 'about', label: 'API', hash: '#/about' },
]

export default function App() {
  const { route, navigate } = useRoute()
  const lightbox = useLightbox()
  const [setNames, setSetNames] = useState<Map<string, string>>(new Map())

  const view = route.parts[0] ?? 'search'
  const query = useMemo(() => queryFromParams(route.params), [route.hash])
  const pageToken = route.params.get('pageToken')

  // Set names are only needed to label memberOfSetId filters, so they load
  // lazily and only once a query actually references a set.
  useEffect(() => {
    if (setNames.size || !route.params.getAll('memberOfSetId').length) return
    api
      .sets()
      .then((sets) => setSetNames(new Map(sets.map((s) => [s.id, s.name]))))
      .catch(() => {})
  }, [route.hash, setNames.size])

  useEffect(() => {
    const titles: Record<string, string> = {
      search: 'Browse',
      object: 'Object',
      studio: 'Transform studio',
      lightbox: 'Lightbox',
      oai: 'OAI-PMH',
      changes: 'Activity',
      vocab: 'Vocabulary',
      actor: 'Actor',
      about: 'API',
    }
    document.title = `${titles[view] ?? 'Browse'} · Rijksmuseum Image Browser`
  }, [view])

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <b>Rijksmuseum</b>
          <span>Image Browser</span>
        </div>
        <nav className="nav">
          {NAV.map((item) => (
            <button
              key={item.key}
              aria-current={
                view === item.key || (item.key === 'search' && view === 'object') || (item.key === 'about' && (view === 'vocab' || view === 'actor'))
                  ? 'page'
                  : undefined
              }
              onClick={() => navigate(item.hash)}
            >
              {item.label}
              {item.key === 'lightbox' && lightbox.items.length > 0 && <span className="count">{lightbox.items.length}</span>}
            </button>
          ))}
        </nav>
      </header>

      <div className="main" style={{ display: 'flex' }}>
        {view === 'search' && <BrowseView query={query} pageToken={pageToken} navigate={navigate} setNames={setNames} />}

        {view === 'object' && route.parts[1] && <ObjectView id={route.parts[1]} navigate={navigate} />}

        {view === 'studio' && (
          <StudioView iiifId={route.parts[1] ?? null} fromObject={route.params.get('from')} navigate={navigate} />
        )}

        {view === 'lightbox' && <LightboxView navigate={navigate} />}
        {view === 'oai' && <OaiView navigate={navigate} />}
        {view === 'changes' && <ChangesView navigate={navigate} />}
        {(view === 'vocab' || view === 'actor') && route.parts[1] && (
          <VocabView id={route.parts[1]} kind={view === 'actor' ? 'actor' : 'vocab'} navigate={navigate} />
        )}
        {view === 'about' && <AboutView navigate={navigate} />}

        {!['search', 'object', 'studio', 'lightbox', 'oai', 'changes', 'vocab', 'actor', 'about'].includes(view) && (
          <div className="empty">
            <h2>Nothing here</h2>
            <p className="small">
              <code className="mono">#/{route.parts.join('/')}</code> is not a view in this app.
            </p>
            <button className="btn" onClick={() => navigate('#/search?imageAvailable=true')}>
              Go to browse
            </button>
          </div>
        )}
      </div>
    </div>
  )
}
