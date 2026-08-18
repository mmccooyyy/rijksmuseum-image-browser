import { useCallback, useEffect, useMemo, useState } from 'react'
import { api } from '../lib/api'
import {
  DEFAULT_TRANSFORM,
  NO_ADJUSTMENTS,
  PRESETS,
  SERVICE_MAX_AREA,
  adjustmentsAreDefault,
  buildUrl,
  cssFilter,
  fmtInt,
  largestAllowedWidth,
  outputSize,
  parseUrl,
  regionRect,
  regionToString,
  rotatedSize,
  rotationToString,
  sizeToString,
  thumbUrl,
  validate,
  type Adjustments,
  type ImageInfo,
  type Region,
  type Size,
  type Transform,
} from '../lib/iiif'
import { useLightbox } from '../lib/store'
import { Cropper } from './Cropper'
import { CopyButton, Field, JsonBlock, Section, Slider, Spinner, downloadBlob, downloadText, useDebounced, useToast } from './ui'

const ASPECTS: { label: string; value: number | null }[] = [
  { label: 'free', value: null },
  { label: '1:1', value: 1 },
  { label: '4:3', value: 4 / 3 },
  { label: '3:4', value: 3 / 4 },
  { label: '16:9', value: 16 / 9 },
  { label: '3:2', value: 3 / 2 },
]

export function StudioView({
  iiifId,
  fromObject,
  navigate,
}: {
  iiifId: string | null
  fromObject: string | null
  navigate: (hash: string) => void
}) {
  const toast = useToast()
  const lightbox = useLightbox()
  const [info, setInfo] = useState<ImageInfo | null>(null)
  const [infoError, setInfoError] = useState<string | null>(null)
  const [transform, setTransform] = useState<Transform>(DEFAULT_TRANSFORM)
  const [adjust, setAdjust] = useState<Adjustments>(NO_ADJUSTMENTS)
  const [aspect, setAspect] = useState<number | null>(null)
  const [pasted, setPasted] = useState('')
  const [showInfoJson, setShowInfoJson] = useState(false)
  const [objectTitle, setObjectTitle] = useState<string | null>(null)

  // --------------------------------------------------------------- load
  useEffect(() => {
    if (!iiifId) return
    const ctrl = new AbortController()
    setInfo(null)
    setInfoError(null)
    api
      .info(iiifId, ctrl.signal)
      .then((i) => {
        setInfo(i)
        // Start at something that definitely renders: full image, sensible width.
        setTransform((t) => ({
          ...t,
          size: { kind: 'w', w: Math.min(1200, largestAllowedWidth(i)) },
          quality: i.qualities?.includes(t.quality) ? t.quality : (i.qualities?.[0] ?? 'default'),
          format: i.formats?.includes(t.format) ? t.format : (i.formats?.[0] ?? 'jpg'),
        }))
      })
      .catch((err: unknown) => {
        if ((err as Error)?.name !== 'AbortError') setInfoError(err instanceof Error ? err.message : 'Could not load info.json')
      })
    return () => ctrl.abort()
  }, [iiifId])

  useEffect(() => {
    if (!fromObject) return setObjectTitle(null)
    api
      .object(fromObject)
      .then((d) => setObjectTitle(d.title ?? null))
      .catch(() => setObjectTitle(null))
  }, [fromObject])

  // --------------------------------------------------------------- derived
  const url = useMemo(() => (iiifId ? buildUrl(iiifId, transform) : ''), [iiifId, transform])
  const issues = useMemo(() => (info ? validate(transform, info) : []), [transform, info])
  const errors = issues.filter((i) => i.level === 'error')

  // The preview is debounced so dragging a slider does not hammer the CDN. It is
  // validated against the *debounced* transform, not the live one: otherwise a
  // lagging URL from an invalid intermediate state gets requested the moment the
  // live state becomes valid again, which the service answers with a 400.
  const debouncedTransform = useDebounced(transform, 320)
  const previewUrl = useMemo(() => (iiifId ? buildUrl(iiifId, debouncedTransform) : ''), [iiifId, debouncedTransform])
  const previewValid = useMemo(
    () => Boolean(info) && validate(debouncedTransform, info!).every((i) => i.level !== 'error'),
    [debouncedTransform, info],
  )

  // A legal request can still fail: the service has size-dependent faults in
  // some quality/format paths, which no amount of info.json inspection predicts.
  const [previewFailed, setPreviewFailed] = useState(false)
  useEffect(() => setPreviewFailed(false), [previewUrl])
  const rect = info ? regionRect(transform.region, info) : null
  const out = rect ? rotatedSize(outputSize(transform.size, rect), transform.rotation) : null
  const filter = cssFilter(adjust)

  const patch = useCallback((p: Partial<Transform>) => setTransform((t) => ({ ...t, ...p })), [])

  if (!iiifId) {
    return <StudioPicker navigate={navigate} onPaste={setPasted} pasted={pasted} />
  }

  return (
    <div className="studio">
      <div className="controls scroll">
        <div className="section">
          <div className="tiny faint" style={{ marginBottom: 4 }}>
            IIIF image
          </div>
          <div className="row tight">
            <b className="mono grow" style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>
              {iiifId}
            </b>
            {fromObject && (
              <button className="btn sm ghost" onClick={() => navigate(`#/object/${fromObject}`)}>
                object
              </button>
            )}
          </div>
          {objectTitle && <div className="small dim" style={{ marginTop: 4 }}>{objectTitle}</div>}
          {info && (
            <div className="tiny faint mono" style={{ marginTop: 6 }}>
              source {fmtInt(info.width)} × {fmtInt(info.height)} · {info.profile}
            </div>
          )}
        </div>

        {infoError && (
          <div className="section">
            <div className="note err">{infoError}</div>
          </div>
        )}

        {info && (
          <>
            <Section title="Presets">
              <div className="chips">
                {PRESETS.map((p) => (
                  <button key={p.name} className="chip tag" title={p.hint} onClick={() => setTransform(p.apply(info, transform))}>
                    {p.name}
                  </button>
                ))}
              </div>
              <button
                className="btn sm wide"
                style={{ marginTop: 8 }}
                onClick={() => {
                  setTransform({ ...DEFAULT_TRANSFORM, size: { kind: 'w', w: Math.min(1200, largestAllowedWidth(info)) } })
                  setAdjust(NO_ADJUSTMENTS)
                }}
              >
                Reset everything
              </button>
            </Section>

            <Section title="Region — crop">
              <RegionControls
                iiifId={iiifId}
                info={info}
                region={transform.region}
                onChange={(region) => patch({ region })}
                aspect={aspect}
                setAspect={setAspect}
              />
            </Section>

            <Section title="Size — scale">
              <SizeControls size={transform.size} info={info} rect={rect} onChange={(size) => patch({ size })} />
            </Section>

            <Section title="Rotation & mirror">
              <div className="row tight wrap" style={{ marginBottom: 8 }}>
                {[0, 90, 180, 270].map((deg) => (
                  <button
                    key={deg}
                    className="btn sm"
                    aria-pressed={transform.rotation === deg}
                    style={transform.rotation === deg ? { borderColor: 'var(--accent-dim)', color: 'var(--accent)' } : undefined}
                    onClick={() => patch({ rotation: deg })}
                  >
                    {deg}°
                  </button>
                ))}
                <button
                  className="btn sm"
                  aria-pressed={transform.mirror}
                  disabled={!info.extraFeatures?.includes('mirroring')}
                  style={transform.mirror ? { borderColor: 'var(--accent-dim)', color: 'var(--accent)' } : undefined}
                  onClick={() => patch({ mirror: !transform.mirror })}
                  title={
                    info.extraFeatures?.includes('mirroring')
                      ? 'Mirror horizontally before rotating (! prefix)'
                      : 'This service does not implement mirroring and rejects the ! prefix'
                  }
                >
                  ⇄ mirror
                </button>
              </div>
              {info.extraFeatures?.includes('rotationArbitrary') ? (
                <Slider label="Arbitrary angle" value={transform.rotation} min={0} max={359} unit="°" onChange={(rotation) => patch({ rotation })} />
              ) : (
                <p className="tiny faint" style={{ margin: 0 }}>
                  This service advertises <code className="mono">rotationBy90s</code> only, so arbitrary angles are unavailable.
                </p>
              )}
            </Section>

            <Section title="Quality & format">
              <Field label="Quality" hint="quality">
                <select value={transform.quality} onChange={(e) => patch({ quality: e.target.value })}>
                  {(info.qualities ?? ['default']).map((q) => (
                    <option key={q} value={q}>
                      {q}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Format" hint="format">
                <select value={transform.format} onChange={(e) => patch({ format: e.target.value })}>
                  {(info.formats ?? ['jpg']).map((f) => (
                    <option key={f} value={f}>
                      {f}
                    </option>
                  ))}
                </select>
              </Field>
              <p className="tiny faint" style={{ margin: 0 }}>
                Both lists come from <code className="mono">info.json</code>, not a hard-coded set — <code className="mono">gray</code> is
                a server-side conversion, unlike the client filters below.
              </p>
            </Section>

            <Section title="Client-side adjustments" defaultOpen={false}>
              <p className="tiny faint" style={{ margin: '0 0 10px' }}>
                Applied in the browser on top of the IIIF result, so these go beyond what the Image API itself offers. The composited
                download bakes them in.
              </p>
              <Slider label="Brightness" value={adjust.brightness} min={0} max={250} unit="%" onChange={(v) => setAdjust({ ...adjust, brightness: v })} />
              <Slider label="Contrast" value={adjust.contrast} min={0} max={250} unit="%" onChange={(v) => setAdjust({ ...adjust, contrast: v })} />
              <Slider label="Saturation" value={adjust.saturate} min={0} max={300} unit="%" onChange={(v) => setAdjust({ ...adjust, saturate: v })} />
              <Slider label="Hue rotate" value={adjust.hueRotate} min={0} max={360} unit="°" onChange={(v) => setAdjust({ ...adjust, hueRotate: v })} />
              <Slider label="Sepia" value={adjust.sepia} min={0} max={100} unit="%" onChange={(v) => setAdjust({ ...adjust, sepia: v })} />
              <Slider label="Greyscale" value={adjust.grayscale} min={0} max={100} unit="%" onChange={(v) => setAdjust({ ...adjust, grayscale: v })} />
              <Slider label="Invert" value={adjust.invert} min={0} max={100} unit="%" onChange={(v) => setAdjust({ ...adjust, invert: v })} />
              <Slider label="Blur" value={adjust.blur} min={0} max={24} unit="px" onChange={(v) => setAdjust({ ...adjust, blur: v })} />
              <Slider label="Opacity" value={adjust.opacity} min={10} max={100} unit="%" onChange={(v) => setAdjust({ ...adjust, opacity: v })} />
              <button className="btn sm wide" style={{ marginTop: 6 }} onClick={() => setAdjust(NO_ADJUSTMENTS)} disabled={adjustmentsAreDefault(adjust)}>
                Clear adjustments
              </button>
            </Section>

            <Section title="Batch apply" defaultOpen={false}>
              <p className="tiny faint" style={{ margin: '0 0 8px' }}>
                Reuse this exact region/size/rotation across every image saved in the lightbox. Region is expressed as percentages so it
                remains meaningful on differently sized scans.
              </p>
              <BatchApply transform={transform} items={lightbox.items} info={info} />
            </Section>

            <Section title="info.json" defaultOpen={false}>
              <button className="btn sm wide" onClick={() => setShowInfoJson(!showInfoJson)}>
                {showInfoJson ? 'Hide' : 'Show'} full image service description
              </button>
              {showInfoJson && (
                <div style={{ marginTop: 8 }}>
                  <JsonBlock value={info} maxHeight={300} />
                </div>
              )}
            </Section>

            <Section title="Load from a URL" defaultOpen={false}>
              <p className="tiny faint" style={{ margin: '0 0 6px' }}>
                Paste any IIIF Image API URL to decompose it back into these controls.
              </p>
              <input
                type="text"
                placeholder="https://iiif.micr.io/PJEZO/pct:41,44,14,13/800,/0/default.jpg"
                value={pasted}
                onChange={(e) => setPasted(e.target.value)}
              />
              <button
                className="btn sm wide"
                style={{ marginTop: 6 }}
                disabled={!pasted.trim()}
                onClick={() => {
                  const parsed = parseUrl(pasted)
                  if (!parsed) return toast('Could not parse that as a IIIF Image API URL')
                  if (parsed.iiifId !== iiifId) {
                    navigate(`#/studio/${parsed.iiifId}`)
                    toast(`Switched to image ${parsed.iiifId}`)
                    return
                  }
                  setTransform(parsed.transform)
                  toast('Controls updated from URL')
                }}
              >
                Parse URL
              </button>
            </Section>
          </>
        )}

        {!info && !infoError && (
          <div className="section">
            <Spinner label="Fetching info.json…" />
          </div>
        )}
      </div>

      <div className="canvas-area">
        <div className="toolbar">
          <span className="tiny faint">Output</span>
          {out ? (
            <b className="mono">
              {fmtInt(out.w)} × {fmtInt(out.h)}
            </b>
          ) : (
            <span className="dim">—</span>
          )}
          {out && (
            <span
              className={`pill ${transform.size.kind === 'max' ? '' : out.w * out.h > SERVICE_MAX_AREA ? 'err' : 'ok'}`}
              title={`The service refuses output above ${(SERVICE_MAX_AREA / 1e6).toFixed(2)} MP`}
            >
              {transform.size.kind === 'max'
                ? 'max — service clamps'
                : `${((out.w * out.h) / 1e6).toFixed(1)} of ${(SERVICE_MAX_AREA / 1e6).toFixed(2)} MP`}
            </span>
          )}
          {rect && info && (
            <span className="tiny faint mono">
              region {fmtInt(rect.w)}×{fmtInt(rect.h)} of {fmtInt(info.width)}×{fmtInt(info.height)}
            </span>
          )}
          {filter && <span className="pill accent">client filters on</span>}
          <div className="spacer" />
          <DownloadButtons url={url} filter={filter} transform={transform} iiifId={iiifId} disabled={errors.length > 0} />
        </div>

        <div className="preview-wrap">
          {errors.length > 0 ? (
            <div className="empty">
              <h2>This request would fail</h2>
              <p className="small">Fix the errors listed below to render a preview.</p>
            </div>
          ) : previewFailed ? (
            <div className="empty">
              <h2>The image service refused this request</h2>
              <p className="small" style={{ maxWidth: 520, margin: '0 auto 14px' }}>
                Every parameter here is legal for this image, so this is the service failing rather than the request being wrong. It has
                known soft spots — greyscale WebP, for instance, crashes at some widths but not others. Nudge the size, or switch format or
                quality.
              </p>
              <div className="row" style={{ justifyContent: 'center' }}>
                <button className="btn" onClick={() => setPreviewFailed(false)}>
                  Try again
                </button>
                <a className="btn ghost" href={previewUrl} target="_blank" rel="noreferrer">
                  See the response ↗
                </a>
              </div>
            </div>
          ) : previewValid ? (
            <img
              key={previewUrl}
              src={previewUrl}
              alt="Transformed"
              style={{ filter: filter || undefined }}
              crossOrigin="anonymous"
              onError={() => setPreviewFailed(true)}
            />
          ) : (
            <Spinner label="Updating preview…" />
          )}
        </div>

        <div className="urlbar">
          <UrlDisplay iiifId={iiifId} transform={transform} />
          <div className="row wrap">
            <CopyButton text={url} label="Copy URL" className="btn sm" />
            <a className="btn sm ghost" href={url} target="_blank" rel="noreferrer">
              Open ↗
            </a>
            <CopyButton text={`<img src="${url}" alt="" width="${out?.w ?? ''}" height="${out?.h ?? ''}">`} label="Copy <img>" />
            <CopyButton text={`curl -O '${url}'`} label="Copy curl" />
            <div className="spacer" />
            <span className="tiny faint mono">
              {regionToString(transform.region)} / {sizeToString(transform.size)} / {rotationToString(transform.rotation, transform.mirror)} /{' '}
              {transform.quality}.{transform.format}
            </span>
          </div>
          {issues.length > 0 && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
              {issues.map((issue, i) => (
                <div key={i} className={`note ${issue.level === 'error' ? 'err' : 'warn'}`}>
                  {issue.message}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

// ---------------------------------------------------------------- URL display

/** The URL with each IIIF path segment coloured, so the grammar is visible. */
function UrlDisplay({ iiifId, transform }: { iiifId: string; transform: Transform }) {
  return (
    <div className="url">
      https://iiif.micr.io/<b>{iiifId}</b>/<span className="seg-r">{regionToString(transform.region)}</span>/
      <span className="seg-s">{sizeToString(transform.size)}</span>/
      <span className="seg-o">{rotationToString(transform.rotation, transform.mirror)}</span>/
      <span className="seg-q">
        {transform.quality}.{transform.format}
      </span>
    </div>
  )
}

// ---------------------------------------------------------------- region

function RegionControls({
  iiifId,
  info,
  region,
  onChange,
  aspect,
  setAspect,
}: {
  iiifId: string
  info: ImageInfo
  region: Region
  onChange: (r: Region) => void
  aspect: number | null
  setAspect: (a: number | null) => void
}) {
  const rect = regionRect(region, info)

  const setKind = (kind: Region['kind']) => {
    if (kind === 'full') return onChange({ kind: 'full' })
    if (kind === 'square') return onChange({ kind: 'square' })
    if (kind === 'px') return onChange({ kind: 'px', x: Math.round(rect.x), y: Math.round(rect.y), w: Math.round(rect.w), h: Math.round(rect.h) })
    return onChange({
      kind: 'pct',
      x: round2((rect.x / info.width) * 100),
      y: round2((rect.y / info.height) * 100),
      w: round2((rect.w / info.width) * 100),
      h: round2((rect.h / info.height) * 100),
    })
  }

  return (
    <>
      <div className="row tight wrap" style={{ marginBottom: 8 }}>
        {(
          [
            ['full', 'full'],
            ['square', 'square'],
            ['px', 'x,y,w,h'],
            ['pct', 'pct:'],
          ] as [Region['kind'], string][]
        ).map(([kind, label]) => (
          <button
            key={kind}
            className="btn sm"
            aria-pressed={region.kind === kind}
            style={region.kind === kind ? { borderColor: 'var(--accent-dim)', color: 'var(--accent)' } : undefined}
            onClick={() => setKind(kind)}
          >
            {label}
          </button>
        ))}
      </div>

      <Cropper iiifId={iiifId} info={info} region={region} onChange={onChange} aspect={aspect} />

      {region.kind !== 'full' && (
        <button
          className="btn sm wide"
          style={{ marginBottom: 8 }}
          onClick={() => onChange({ kind: 'full' })}
          title="Clear the selection so you can draw a fresh one"
        >
          Clear crop
        </button>
      )}

      <div className="row tight wrap" style={{ marginBottom: 8 }}>
        <span className="tiny faint">ratio</span>
        {ASPECTS.map((a) => (
          <button
            key={a.label}
            className="btn sm ghost"
            aria-pressed={aspect === a.value}
            style={aspect === a.value ? { color: 'var(--accent)', borderColor: 'var(--accent-dim)' } : undefined}
            onClick={() => setAspect(a.value)}
          >
            {a.label}
          </button>
        ))}
      </div>

      {region.kind === 'px' && (
        <div className="row tight">
          {(['x', 'y', 'w', 'h'] as const).map((k) => (
            <label key={k} style={{ flex: 1 }}>
              <div className="tiny faint">{k}</div>
              <input
                type="number"
                value={region[k]}
                min={0}
                onChange={(e) => onChange({ ...region, [k]: Math.max(0, Number(e.target.value) || 0) })}
              />
            </label>
          ))}
        </div>
      )}

      {region.kind === 'pct' && (
        <div className="row tight">
          {(['x', 'y', 'w', 'h'] as const).map((k) => (
            <label key={k} style={{ flex: 1 }}>
              <div className="tiny faint">{k}%</div>
              <input
                type="number"
                value={region[k]}
                min={0}
                max={100}
                step={0.5}
                onChange={(e) => onChange({ ...region, [k]: Math.min(100, Math.max(0, Number(e.target.value) || 0)) })}
              />
            </label>
          ))}
        </div>
      )}

      {region.kind === 'square' && (
        <p className="tiny faint" style={{ margin: 0 }}>
          <code className="mono">square</code> takes the largest centred square — {fmtInt(rect.w)}px here — without you computing offsets.
        </p>
      )}
    </>
  )
}

// ---------------------------------------------------------------- size

function SizeControls({
  size,
  info,
  rect,
  onChange,
}: {
  size: Size
  info: ImageInfo
  rect: { x: number; y: number; w: number; h: number } | null
  onChange: (s: Size) => void
}) {
  const maxW = largestAllowedWidth(info)
  const kinds: [Size['kind'], string, string][] = [
    ['max', 'max', 'largest the service will serve'],
    ['w', 'w,', 'width, proportional height'],
    ['h', ',h', 'height, proportional width'],
    ['wh', 'w,h', 'exact — may distort'],
    ['confined', '!w,h', 'fit inside a box'],
    ['pct', 'pct:n', 'percentage of the region'],
  ]

  const current = (kind: Size['kind']): Size => {
    const w = 'w' in size ? size.w : Math.round(rect?.w ?? info.width)
    const h = 'h' in size ? size.h : Math.round(rect?.h ?? info.height)
    const upscale = size.upscale
    switch (kind) {
      case 'max':
        return { kind: 'max', upscale }
      case 'w':
        return { kind: 'w', w: Math.min(w, maxW), upscale }
      case 'h':
        return { kind: 'h', h, upscale }
      case 'wh':
        return { kind: 'wh', w: Math.min(w, maxW), h, upscale }
      case 'confined':
        return { kind: 'confined', w: Math.min(w, maxW), h, upscale }
      case 'pct':
        return { kind: 'pct', pct: 50, upscale }
    }
  }

  return (
    <>
      <div className="row tight wrap" style={{ marginBottom: 8 }}>
        {kinds.map(([kind, label, hint]) => (
          <button
            key={kind}
            className="btn sm"
            title={hint}
            aria-pressed={size.kind === kind}
            style={size.kind === kind ? { borderColor: 'var(--accent-dim)', color: 'var(--accent)' } : undefined}
            onClick={() => onChange(current(kind))}
          >
            {label}
          </button>
        ))}
      </div>

      {size.kind === 'w' && (
        <Slider label="Width" value={size.w} min={16} max={Math.max(64, info.width)} unit="px" onChange={(w) => onChange({ ...size, w })} />
      )}
      {size.kind === 'h' && (
        <Slider label="Height" value={size.h} min={16} max={Math.max(64, info.height)} unit="px" onChange={(h) => onChange({ ...size, h })} />
      )}
      {(size.kind === 'wh' || size.kind === 'confined') && (
        <div className="row tight">
          <label style={{ flex: 1 }}>
            <div className="tiny faint">width</div>
            <input type="number" min={1} value={size.w} onChange={(e) => onChange({ ...size, w: Math.max(1, Number(e.target.value) || 1) })} />
          </label>
          <label style={{ flex: 1 }}>
            <div className="tiny faint">height</div>
            <input type="number" min={1} value={size.h} onChange={(e) => onChange({ ...size, h: Math.max(1, Number(e.target.value) || 1) })} />
          </label>
        </div>
      )}
      {size.kind === 'pct' && (
        <Slider label="Scale" value={size.pct} min={1} max={200} step={1} unit="%" onChange={(pct) => onChange({ ...size, pct })} />
      )}

      <label className="row tight tiny" style={{ marginTop: 8, cursor: 'pointer' }}>
        <input
          type="checkbox"
          checked={Boolean(size.upscale)}
          disabled={!info.extraFeatures?.includes('sizeUpscaling')}
          onChange={(e) => onChange({ ...size, upscale: e.target.checked })}
          style={{ width: 'auto' }}
        />
        <span className={info.extraFeatures?.includes('sizeUpscaling') ? '' : 'faint'}>
          Allow upscaling (<code className="mono">^</code> prefix)
        </span>
      </label>

      <p className="tiny faint" style={{ margin: '8px 0 0' }}>
        Largest single request for this image is about <b>{fmtInt(maxW)}px</b> wide — the service caps output at{' '}
        {(SERVICE_MAX_AREA / 1e6).toFixed(2)} MP. Its <code className="mono">info.json</code> advertises a lower{' '}
        <code className="mono">maxArea</code> of {fmtInt(info.maxArea ?? 0)}px, which it does not in fact enforce. Past the real ceiling, use{' '}
        <code className="mono">max</code> (which clamps) or the deep-zoom viewer, which fetches tiles instead.
      </p>
    </>
  )
}

// ---------------------------------------------------------------- downloads

function DownloadButtons({
  url,
  filter,
  transform,
  iiifId,
  disabled,
}: {
  url: string
  filter: string
  transform: Transform
  iiifId: string
  disabled: boolean
}) {
  const toast = useToast()
  const [busy, setBusy] = useState(false)
  const baseName = `${iiifId}_${regionToString(transform.region).replace(/[:,]/g, '-')}_${sizeToString(transform.size).replace(
    /[:,^!]/g,
    '-',
  )}`

  const direct = async () => {
    setBusy(true)
    try {
      const res = await fetch(url)
      if (!res.ok) throw new Error(`Image service returned ${res.status}`)
      downloadBlob(await res.blob(), `${baseName}.${transform.format}`)
      toast('Downloaded the IIIF result')
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Download failed')
    } finally {
      setBusy(false)
    }
  }

  /**
   * Bake the client-side filters into pixels. iiif.micr.io sends
   * `access-control-allow-origin: *`, so an anonymous-CORS image can be drawn to
   * a canvas without tainting it and the result stays exportable.
   */
  const composited = async () => {
    setBusy(true)
    try {
      const img = new Image()
      img.crossOrigin = 'anonymous'
      await new Promise<void>((resolve, reject) => {
        img.onload = () => resolve()
        img.onerror = () => reject(new Error('Could not load the image for compositing'))
        img.src = url
      })
      const canvas = document.createElement('canvas')
      canvas.width = img.naturalWidth
      canvas.height = img.naturalHeight
      const ctx = canvas.getContext('2d')
      if (!ctx) throw new Error('Canvas unavailable')
      ctx.filter = filter || 'none'
      ctx.drawImage(img, 0, 0)
      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'))
      if (!blob) throw new Error('Encoding failed')
      downloadBlob(blob, `${baseName}_adjusted.png`)
      toast('Downloaded with adjustments baked in')
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Compositing failed')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="row tight">
      <button className="btn sm" onClick={direct} disabled={disabled || busy}>
        {busy ? <span className="spinner" /> : '↓'} Download
      </button>
      {filter && (
        <button className="btn sm primary" onClick={composited} disabled={disabled || busy} title="Rasterise the client-side filters">
          ↓ With filters
        </button>
      )}
    </div>
  )
}

// ---------------------------------------------------------------- batch

function BatchApply({
  transform,
  items,
  info,
}: {
  transform: Transform
  items: { id: string; iiifId?: string; title?: string }[]
  info: ImageInfo
}) {
  const toast = useToast()
  const withImages = items.filter((i) => i.iiifId)

  // Percentage regions are portable across images; pixel ones are not, so they
  // are converted before being reused on other scans.
  const portable = useMemo<Transform>(() => {
    if (transform.region.kind !== 'px') return transform
    const r = transform.region
    return {
      ...transform,
      region: {
        kind: 'pct',
        x: round2((r.x / info.width) * 100),
        y: round2((r.y / info.height) * 100),
        w: round2((r.w / info.width) * 100),
        h: round2((r.h / info.height) * 100),
      },
    }
  }, [transform, info.width, info.height])

  const urls = withImages.map((i) => buildUrl(i.iiifId!, portable))

  if (!withImages.length) {
    return <p className="tiny faint" style={{ margin: 0 }}>Nothing in the lightbox yet — star objects while browsing.</p>
  }

  return (
    <>
      <div className="row wrap" style={{ marginBottom: 8 }}>
        <button
          className="btn sm"
          onClick={() => {
            downloadText(urls.join('\n'), 'iiif-urls.txt')
            toast(`Exported ${urls.length} URLs`)
          }}
        >
          Export {urls.length} URLs
        </button>
        <CopyButton text={urls.join('\n')} label="Copy list" />
        <CopyButton text={urls.map((u) => `curl -O '${u}'`).join('\n')} label="Copy curl script" />
      </div>
      <div className="contact-sheet">
        {withImages.slice(0, 12).map((i, idx) => (
          <figure key={i.id}>
            <a href={urls[idx]} target="_blank" rel="noreferrer">
              <img src={buildUrl(i.iiifId!, { ...portable, size: { kind: 'w', w: 240 } })} alt={i.title ?? i.id} loading="lazy" />
            </a>
            <figcaption>{i.title ?? i.id}</figcaption>
          </figure>
        ))}
      </div>
      {withImages.length > 12 && <p className="tiny faint">Previewing 12 of {withImages.length}; the export covers all of them.</p>}
    </>
  )
}

// ---------------------------------------------------------------- picker

function StudioPicker({
  navigate,
  pasted,
  onPaste,
}: {
  navigate: (hash: string) => void
  pasted: string
  onPaste: (v: string) => void
}) {
  const lightbox = useLightbox()
  const toast = useToast()

  return (
    <div className="scroll" style={{ padding: 24, width: '100%' }}>
      <h2 style={{ fontFamily: 'var(--serif)', fontWeight: 500 }}>Transform studio</h2>
      <p className="dim small" style={{ maxWidth: 620 }}>
        Pick an image to work on. Open any object from the browser and press <b>Transform studio</b>, paste a IIIF Image API URL, or start
        from something you have saved.
      </p>

      <div style={{ maxWidth: 620, margin: '18px 0' }}>
        <Field label="IIIF Image API URL or bare identifier" hint="iiif.micr.io/{id}/…">
          <input
            type="text"
            value={pasted}
            placeholder="https://iiif.micr.io/PJEZO/full/max/0/default.jpg — or just PJEZO"
            onChange={(e) => onPaste(e.target.value)}
            onKeyDown={(e) => {
              if (e.key !== 'Enter') return
              const parsed = parseUrl(pasted)
              const bare = /^[A-Za-z0-9._-]{2,64}$/.test(pasted.trim()) ? pasted.trim() : null
              const id = parsed?.iiifId ?? bare
              if (id) navigate(`#/studio/${id}`)
              else toast('Could not read an image identifier from that')
            }}
          />
        </Field>
        <button
          className="btn primary"
          onClick={() => {
            const parsed = parseUrl(pasted)
            const bare = /^[A-Za-z0-9._-]{2,64}$/.test(pasted.trim()) ? pasted.trim() : null
            const id = parsed?.iiifId ?? bare
            if (id) navigate(`#/studio/${id}`)
            else toast('Could not read an image identifier from that')
          }}
        >
          Open in studio
        </button>
        <button className="btn ghost" style={{ marginLeft: 8 }} onClick={() => navigate('#/studio/PJEZO')}>
          Try The Night Watch
        </button>
      </div>

      {lightbox.items.filter((i) => i.iiifId).length > 0 && (
        <>
          <h3 className="tiny faint" style={{ textTransform: 'uppercase', letterSpacing: '.6px' }}>
            From your lightbox
          </h3>
          <div className="contact-sheet" style={{ maxWidth: 900 }}>
            {lightbox.items
              .filter((i) => i.iiifId)
              .map((i) => (
                <figure key={i.id} style={{ cursor: 'pointer' }} onClick={() => navigate(`#/studio/${i.iiifId}?from=${i.id}`)}>
                  <img src={thumbUrl(i.iiifId!, 300)} alt={i.title ?? ''} loading="lazy" />
                  <figcaption>{i.title ?? i.id}</figcaption>
                </figure>
              ))}
          </div>
        </>
      )}
    </div>
  )
}

function round2(v: number) {
  return Math.round(v * 100) / 100
}
