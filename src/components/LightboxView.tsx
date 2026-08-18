import { useMemo, useState } from 'react'
import { buildUrl, squareThumbUrl, thumbUrl, type Transform } from '../lib/iiif'
import { useLightbox, type LightboxItem } from '../lib/store'
import { CopyButton, downloadText, useToast } from './ui'

const EXPORT_TRANSFORM: Transform = {
  region: { kind: 'full' },
  size: { kind: 'w', w: 1600 },
  rotation: 0,
  mirror: false,
  quality: 'default',
  format: 'jpg',
}

/** The user's working set: saved objects, exportable in a few useful shapes. */
export function LightboxView({ navigate }: { navigate: (hash: string) => void }) {
  const { items, remove, clear } = useLightbox()
  const toast = useToast()
  const [size, setSize] = useState(170)
  const [sort, setSort] = useState<'added' | 'title' | 'creator' | 'date'>('added')

  const sorted = useMemo(() => {
    const copy = [...items]
    if (sort === 'added') return copy
    return copy.sort((a, b) => {
      const key = (i: LightboxItem) =>
        sort === 'title' ? (i.title ?? '').toLowerCase() : sort === 'creator' ? (i.creator ?? '￿').toLowerCase() : (i.date ?? '￿')
      const ka = key(a)
      const kb = key(b)
      return ka < kb ? -1 : ka > kb ? 1 : 0
    })
  }, [items, sort])

  const withImages = sorted.filter((i) => i.iiifId)

  const exportJson = () => {
    const payload = sorted.map((i) => ({
      id: i.id,
      objectNumber: i.objectNumber,
      title: i.title,
      creator: i.creator,
      date: i.date,
      lodUri: `https://id.rijksmuseum.nl/${i.id}`,
      iiifId: i.iiifId,
      infoJson: i.iiifId ? `https://iiif.micr.io/${i.iiifId}/info.json` : undefined,
      manifest: i.iiifId ? `https://iiif.micr.io/${i.iiifId}/manifest` : undefined,
      image: i.iiifId ? buildUrl(i.iiifId, EXPORT_TRANSFORM) : undefined,
    }))
    downloadText(JSON.stringify(payload, null, 2), 'rijksmuseum-lightbox.json', 'application/json')
    toast(`Exported ${payload.length} records`)
  }

  const exportCsv = () => {
    const rows = [
      ['id', 'objectNumber', 'title', 'creator', 'date', 'iiifId', 'imageUrl', 'lodUri'],
      ...sorted.map((i) => [
        i.id,
        i.objectNumber ?? '',
        i.title ?? '',
        i.creator ?? '',
        i.date ?? '',
        i.iiifId ?? '',
        i.iiifId ? buildUrl(i.iiifId, EXPORT_TRANSFORM) : '',
        `https://id.rijksmuseum.nl/${i.id}`,
      ]),
    ]
    downloadText(rows.map((r) => r.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(',')).join('\n'), 'rijksmuseum-lightbox.csv', 'text/csv')
  }

  /** A self-contained page that keeps working offline-ish (images stay hotlinked). */
  const exportHtml = () => {
    const cards = withImages
      .map(
        (i) => `    <figure>
      <a href="${buildUrl(i.iiifId!, EXPORT_TRANSFORM)}"><img src="${squareThumbUrl(i.iiifId!, 400)}" alt="${escapeAttr(i.title ?? '')}" loading="lazy"></a>
      <figcaption><b>${escapeHtml(i.title ?? i.id)}</b><br>${escapeHtml(i.creator ?? '')}${i.date ? ` · ${escapeHtml(i.date)}` : ''}<br>
      <a href="https://id.rijksmuseum.nl/${i.id}">${i.objectNumber ?? i.id}</a></figcaption>
    </figure>`,
      )
      .join('\n')
    const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Rijksmuseum contact sheet</title>
<style>
  body{background:#111;color:#eee;font:14px/1.5 system-ui,sans-serif;margin:0;padding:28px}
  h1{font-weight:500;font-size:20px}
  .sheet{display:grid;grid-template-columns:repeat(auto-fill,minmax(200px,1fr));gap:16px}
  figure{margin:0} img{width:100%;aspect-ratio:1;object-fit:cover;border-radius:4px;background:#222}
  figcaption{font-size:11px;color:#999;margin-top:6px} a{color:#7fb6d9}
</style></head>
<body>
  <h1>Rijksmuseum contact sheet — ${withImages.length} object${withImages.length === 1 ? '' : 's'}</h1>
  <p style="color:#888;font-size:12px">Images served by the Rijksmuseum IIIF Image API. Check each record for its rights statement.</p>
  <div class="sheet">
${cards}
  </div>
</body></html>`
    downloadText(html, 'rijksmuseum-contact-sheet.html', 'text/html')
    toast('Contact sheet exported')
  }

  const iiifCollection = () => {
    // A minimal IIIF Presentation 3.0 Collection so the selection opens in Mirador.
    const collection = {
      '@context': 'http://iiif.io/api/presentation/3/context.json',
      id: 'https://example.org/rijksmuseum-lightbox/collection.json',
      type: 'Collection',
      label: { en: ['Rijksmuseum Image Browser selection'] },
      items: withImages.map((i) => ({
        id: `https://iiif.micr.io/${i.iiifId}/manifest`,
        type: 'Manifest',
        label: { en: [i.title ?? i.id] },
        thumbnail: [{ id: squareThumbUrl(i.iiifId!, 200), type: 'Image', format: 'image/jpeg' }],
      })),
    }
    downloadText(JSON.stringify(collection, null, 2), 'rijksmuseum-collection.json', 'application/json')
    toast('IIIF Collection exported — openable in Mirador')
  }

  if (!items.length) {
    return (
      <div className="empty">
        <h2>Your lightbox is empty</h2>
        <p className="small" style={{ maxWidth: 440, margin: '0 auto 16px' }}>
          Star objects while browsing to collect them here. From there you can export metadata, generate a contact sheet, build a IIIF
          Collection, or apply one crop across the whole set in the studio.
        </p>
        <button className="btn primary" onClick={() => navigate('#/search?imageAvailable=true')}>
          Start browsing
        </button>
      </div>
    )
  }

  return (
    <div className="content">
      <div className="toolbar">
        <b>{items.length}</b>
        <span className="dim small">saved · {withImages.length} with images</span>
        <select value={sort} onChange={(e) => setSort(e.target.value as typeof sort)} style={{ width: 'auto' }}>
          <option value="added">Order added</option>
          <option value="title">Title</option>
          <option value="creator">Creator</option>
          <option value="date">Date</option>
        </select>
        <input type="range" min={110} max={340} step={10} value={size} onChange={(e) => setSize(Number(e.target.value))} />
        <div className="spacer" />
        <button className="btn sm" onClick={exportJson}>
          JSON
        </button>
        <button className="btn sm" onClick={exportCsv}>
          CSV
        </button>
        <button className="btn sm" onClick={exportHtml} disabled={!withImages.length}>
          Contact sheet
        </button>
        <button className="btn sm" onClick={iiifCollection} disabled={!withImages.length}>
          IIIF Collection
        </button>
        <CopyButton text={withImages.map((i) => buildUrl(i.iiifId!, EXPORT_TRANSFORM)).join('\n')} label="Copy image URLs" />
        <button
          className="btn sm danger"
          onClick={() => {
            if (confirm(`Remove all ${items.length} saved objects?`)) clear()
          }}
        >
          Clear
        </button>
      </div>

      <div className="scroll" style={{ padding: 16 }}>
        <div className="contact-sheet" style={{ gridTemplateColumns: `repeat(auto-fill, minmax(${size}px, 1fr))` }}>
          {sorted.map((i) => (
            <figure key={i.id}>
              <div style={{ position: 'relative' }}>
                {i.iiifId ? (
                  <img
                    src={squareThumbUrl(i.iiifId, Math.round(size * 1.5))}
                    alt={i.title ?? ''}
                    loading="lazy"
                    style={{ cursor: 'pointer' }}
                    onClick={() => navigate(`#/object/${i.id}`)}
                  />
                ) : (
                  <div
                    style={{ aspectRatio: 1, background: 'var(--bg-2)', borderRadius: 3, cursor: 'pointer' }}
                    onClick={() => navigate(`#/object/${i.id}`)}
                  />
                )}
                <button
                  className="star on"
                  style={{ position: 'absolute', top: 5, right: 5, opacity: 1 }}
                  onClick={() => remove(i.id)}
                  aria-label="Remove"
                  title="Remove from lightbox"
                >
                  ×
                </button>
              </div>
              <figcaption>
                <span style={{ color: 'var(--fg-dim)', fontWeight: 600 }}>{i.title ?? i.id}</span>
                <span>
                  {i.creator ?? ''}
                  {i.date ? ` · ${i.date}` : ''}
                </span>
                {i.iiifId && (
                  <span className="row tight">
                    <button className="btn sm ghost" onClick={() => navigate(`#/studio/${i.iiifId}?from=${i.id}`)}>
                      studio
                    </button>
                    <a className="btn sm ghost" href={thumbUrl(i.iiifId, 2000)} target="_blank" rel="noreferrer">
                      2000px
                    </a>
                  </span>
                )}
              </figcaption>
            </figure>
          ))}
        </div>
      </div>
    </div>
  )
}

function escapeHtml(s: string) {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}
function escapeAttr(s: string) {
  return escapeHtml(s).replace(/"/g, '&quot;')
}
