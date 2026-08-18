/**
 * IIIF Image API 3.0 URL construction and validation.
 *
 *   {base}/{identifier}/{region}/{size}/{rotation}/{quality}.{format}
 *
 * The Rijksmuseum's images are served by Micrio at https://iiif.micr.io at
 * compliance level 2. Which of the optional behaviours are actually permitted
 * varies per image and is advertised in `info.json` → `extraFeatures`, so every
 * builder option here is validated against the live info document rather than
 * assumed. `maxArea` is also enforced, because exceeding it is the single most
 * common cause of an otherwise well-formed request coming back as an error.
 */

export const IIIF_BASE = 'https://iiif.micr.io'

/**
 * The hard output cap the service actually enforces, in pixels — 6500×6500.
 *
 * Every Rijksmuseum image advertises `maxArea: 17550000` in info.json, but the
 * service happily serves well past that and instead rejects requests above
 * 42.25 MP with "The output would be N MP, but the maximum is 42.25". Both
 * numbers matter for different reasons, so validation reports the advertised
 * figure as advisory and this one as the real failure threshold.
 */
export const SERVICE_MAX_AREA = 42_250_000

export interface ImageInfo {
  id: string
  width: number
  height: number
  qualities?: string[]
  formats?: string[]
  profile?: string
  maxArea?: number
  maxWidth?: number
  maxHeight?: number
  tiles?: { width: number; height?: number; scaleFactors: number[] }[]
  extraFeatures?: string[]
  preferredFormats?: string[]
}

export type Region =
  | { kind: 'full' }
  | { kind: 'square' }
  | { kind: 'px'; x: number; y: number; w: number; h: number }
  | { kind: 'pct'; x: number; y: number; w: number; h: number }

export type Size =
  | { kind: 'max'; upscale?: boolean }
  | { kind: 'w'; w: number; upscale?: boolean }
  | { kind: 'h'; h: number; upscale?: boolean }
  | { kind: 'wh'; w: number; h: number; upscale?: boolean }
  | { kind: 'confined'; w: number; h: number; upscale?: boolean }
  | { kind: 'pct'; pct: number; upscale?: boolean }

export interface Transform {
  region: Region
  size: Size
  rotation: number
  mirror: boolean
  quality: string
  format: string
}

export const DEFAULT_TRANSFORM: Transform = {
  region: { kind: 'full' },
  size: { kind: 'w', w: 1200 },
  rotation: 0,
  mirror: false,
  quality: 'default',
  format: 'jpg',
}

/** Client-side pixel adjustments layered on top of the IIIF result. */
export interface Adjustments {
  brightness: number
  contrast: number
  saturate: number
  hueRotate: number
  blur: number
  sepia: number
  grayscale: number
  invert: number
  opacity: number
}

export const NO_ADJUSTMENTS: Adjustments = {
  brightness: 100,
  contrast: 100,
  saturate: 100,
  hueRotate: 0,
  blur: 0,
  sepia: 0,
  grayscale: 0,
  invert: 0,
  opacity: 100,
}

export function adjustmentsAreDefault(a: Adjustments): boolean {
  return (Object.keys(NO_ADJUSTMENTS) as (keyof Adjustments)[]).every((k) => a[k] === NO_ADJUSTMENTS[k])
}

/** A CSS/canvas `filter` string. Empty when nothing is adjusted. */
export function cssFilter(a: Adjustments): string {
  if (adjustmentsAreDefault(a)) return ''
  const parts: string[] = []
  if (a.brightness !== 100) parts.push(`brightness(${a.brightness}%)`)
  if (a.contrast !== 100) parts.push(`contrast(${a.contrast}%)`)
  if (a.saturate !== 100) parts.push(`saturate(${a.saturate}%)`)
  if (a.hueRotate !== 0) parts.push(`hue-rotate(${a.hueRotate}deg)`)
  if (a.blur !== 0) parts.push(`blur(${a.blur}px)`)
  if (a.sepia !== 0) parts.push(`sepia(${a.sepia}%)`)
  if (a.grayscale !== 0) parts.push(`grayscale(${a.grayscale}%)`)
  if (a.invert !== 0) parts.push(`invert(${a.invert}%)`)
  if (a.opacity !== 100) parts.push(`opacity(${a.opacity}%)`)
  return parts.join(' ')
}

// ---------------------------------------------------------------------------
// Serialisation
// ---------------------------------------------------------------------------

const num = (n: number) => String(Math.round(n * 100) / 100)

export function regionToString(r: Region): string {
  switch (r.kind) {
    case 'full':
      return 'full'
    case 'square':
      return 'square'
    case 'px':
      return [r.x, r.y, r.w, r.h].map((v) => String(Math.round(v))).join(',')
    case 'pct':
      return `pct:${[r.x, r.y, r.w, r.h].map(num).join(',')}`
  }
}

export function sizeToString(s: Size): string {
  const up = s.upscale ? '^' : ''
  switch (s.kind) {
    case 'max':
      return `${up}max`
    case 'w':
      return `${up}${Math.round(s.w)},`
    case 'h':
      return `${up},${Math.round(s.h)}`
    case 'wh':
      return `${up}${Math.round(s.w)},${Math.round(s.h)}`
    case 'confined':
      return `${up}!${Math.round(s.w)},${Math.round(s.h)}`
    case 'pct':
      return `${up}pct:${num(s.pct)}`
  }
}

export function rotationToString(rotation: number, mirror: boolean): string {
  const deg = ((rotation % 360) + 360) % 360
  return `${mirror ? '!' : ''}${num(deg)}`
}

export function buildUrl(iiifId: string, t: Transform, base = IIIF_BASE): string {
  return [
    base,
    encodeURIComponent(iiifId),
    regionToString(t.region),
    sizeToString(t.size),
    rotationToString(t.rotation, t.mirror),
    `${t.quality}.${t.format}`,
  ].join('/')
}

/** Convenience for thumbnails and previews: `/full/{w},/0/default.jpg`. */
export function thumbUrl(iiifId: string, width: number, base = IIIF_BASE): string {
  return `${base}/${encodeURIComponent(iiifId)}/full/${Math.round(width)},/0/default.jpg`
}

export function squareThumbUrl(iiifId: string, size: number, base = IIIF_BASE): string {
  return `${base}/${encodeURIComponent(iiifId)}/square/${Math.round(size)},${Math.round(size)}/0/default.jpg`
}

export function infoUrl(iiifId: string, base = IIIF_BASE): string {
  return `${base}/${encodeURIComponent(iiifId)}/info.json`
}

export function manifestUrl(iiifId: string, base = IIIF_BASE): string {
  return `${base}/${encodeURIComponent(iiifId)}/manifest`
}

// ---------------------------------------------------------------------------
// Parsing (so a pasted IIIF URL can be loaded back into the builder)
// ---------------------------------------------------------------------------

export interface ParsedUrl {
  iiifId: string
  transform: Transform
}

export function parseUrl(input: string): ParsedUrl | null {
  let path: string
  try {
    path = new URL(input.trim()).pathname
  } catch {
    path = input.trim()
  }
  // `new URL().pathname` percent-encodes characters that are legal in IIIF
  // segments — notably `^` for upscaling and `!` for confined sizes — so each
  // segment is decoded before being parsed.
  const parts = path
    .split('/')
    .filter(Boolean)
    .map((p) => {
      try {
        return decodeURIComponent(p)
      } catch {
        return p
      }
    })
  if (parts.length < 5) return null
  const [filename, rotationRaw, sizeRaw, regionRaw, iiifId] = [
    parts[parts.length - 1],
    parts[parts.length - 2],
    parts[parts.length - 3],
    parts[parts.length - 4],
    parts[parts.length - 5],
  ]
  const dot = filename.lastIndexOf('.')
  if (dot < 1) return null
  const quality = filename.slice(0, dot)
  const format = filename.slice(dot + 1)

  const region = parseRegion(regionRaw)
  const size = parseSize(sizeRaw)
  if (!region || !size) return null
  const mirror = rotationRaw.startsWith('!')
  const rotation = Number(mirror ? rotationRaw.slice(1) : rotationRaw)
  if (!Number.isFinite(rotation)) return null

  return { iiifId, transform: { region, size, rotation, mirror, quality, format } }
}

function parseRegion(raw: string): Region | null {
  if (raw === 'full') return { kind: 'full' }
  if (raw === 'square') return { kind: 'square' }
  const pct = raw.startsWith('pct:')
  const nums = (pct ? raw.slice(4) : raw).split(',').map(Number)
  if (nums.length !== 4 || nums.some((n) => !Number.isFinite(n))) return null
  const [x, y, w, h] = nums
  return pct ? { kind: 'pct', x, y, w, h } : { kind: 'px', x, y, w, h }
}

function parseSize(raw: string): Size | null {
  let s = raw
  const upscale = s.startsWith('^')
  if (upscale) s = s.slice(1)
  if (s === 'max' || s === 'full') return { kind: 'max', upscale }
  if (s.startsWith('pct:')) {
    const pct = Number(s.slice(4))
    return Number.isFinite(pct) ? { kind: 'pct', pct, upscale } : null
  }
  const confined = s.startsWith('!')
  if (confined) s = s.slice(1)
  const [wRaw, hRaw] = s.split(',')
  const w = wRaw === '' ? undefined : Number(wRaw)
  const h = hRaw === undefined || hRaw === '' ? undefined : Number(hRaw)
  if (confined) return w != null && h != null ? { kind: 'confined', w, h, upscale } : null
  if (w != null && h != null) return { kind: 'wh', w, h, upscale }
  if (w != null) return { kind: 'w', w, upscale }
  if (h != null) return { kind: 'h', h, upscale }
  return null
}

// ---------------------------------------------------------------------------
// Geometry + validation
// ---------------------------------------------------------------------------

export interface Rect {
  x: number
  y: number
  w: number
  h: number
}

/** Pixel rectangle a region selects out of the source image, clamped to bounds. */
export function regionRect(region: Region, info: Pick<ImageInfo, 'width' | 'height'>): Rect {
  const { width: W, height: H } = info
  let r: Rect
  switch (region.kind) {
    case 'full':
      r = { x: 0, y: 0, w: W, h: H }
      break
    case 'square': {
      const s = Math.min(W, H)
      r = { x: Math.floor((W - s) / 2), y: Math.floor((H - s) / 2), w: s, h: s }
      break
    }
    case 'px':
      r = { x: region.x, y: region.y, w: region.w, h: region.h }
      break
    case 'pct':
      r = {
        x: (region.x / 100) * W,
        y: (region.y / 100) * H,
        w: (region.w / 100) * W,
        h: (region.h / 100) * H,
      }
      break
  }
  const x = clamp(r.x, 0, W)
  const y = clamp(r.y, 0, H)
  return { x, y, w: clamp(r.w, 0, W - x), h: clamp(r.h, 0, H - y) }
}

/** Output pixel dimensions the server will produce, before rotation. */
export function outputSize(size: Size, region: Rect): { w: number; h: number } {
  const { w: rw, h: rh } = region
  if (rw <= 0 || rh <= 0) return { w: 0, h: 0 }
  const fit = (w: number, h: number) => ({ w: Math.max(1, Math.round(w)), h: Math.max(1, Math.round(h)) })
  switch (size.kind) {
    case 'max':
      return fit(rw, rh)
    case 'w':
      return fit(size.w, (size.w / rw) * rh)
    case 'h':
      return fit((size.h / rh) * rw, size.h)
    case 'wh':
      return fit(size.w, size.h)
    case 'confined': {
      const scale = Math.min(size.w / rw, size.h / rh)
      return fit(rw * scale, rh * scale)
    }
    case 'pct':
      return fit((size.pct / 100) * rw, (size.pct / 100) * rh)
  }
}

/** Dimensions after the rotation step, which swaps axes at 90° and 270°. */
export function rotatedSize(out: { w: number; h: number }, rotation: number): { w: number; h: number } {
  const deg = ((rotation % 360) + 360) % 360
  const swaps = deg === 90 || deg === 270
  return swaps ? { w: out.h, h: out.w } : out
}

export interface Issue {
  level: 'error' | 'warning'
  message: string
}

const FEATURE_FOR_REGION: Record<Region['kind'], string | null> = {
  full: null,
  square: 'regionSquare',
  px: 'regionByPx',
  pct: 'regionByPct',
}

const FEATURE_FOR_SIZE: Record<Size['kind'], string | null> = {
  max: null,
  w: 'sizeByW',
  h: 'sizeByH',
  wh: 'sizeByWh',
  confined: 'sizeByConfinedWh',
  pct: 'sizeByPct',
}

/**
 * Check a transform against what `info.json` says the image actually supports.
 * Returns errors (the request will fail) and warnings (it will succeed but
 * probably not do what was intended).
 */
export function validate(t: Transform, info: ImageInfo): Issue[] {
  const issues: Issue[] = []
  const features = new Set(info.extraFeatures ?? [])
  const has = (f: string | null) => f === null || features.has(f)

  const regionFeature = FEATURE_FOR_REGION[t.region.kind]
  if (!has(regionFeature)) {
    issues.push({ level: 'error', message: `This image does not advertise "${regionFeature}", so ${t.region.kind} regions may be rejected.` })
  }
  const sizeFeature = FEATURE_FOR_SIZE[t.size.kind]
  if (!has(sizeFeature)) {
    issues.push({ level: 'error', message: `This image does not advertise "${sizeFeature}", so this size form may be rejected.` })
  }
  if (t.size.upscale && !features.has('sizeUpscaling')) {
    issues.push({ level: 'error', message: 'Upscaling (^) is not advertised for this image.' })
  }

  const rect = regionRect(t.region, info)
  if (rect.w <= 0 || rect.h <= 0) {
    issues.push({ level: 'error', message: 'The region falls entirely outside the image, so there are no pixels to return.' })
    return issues
  }
  if (t.region.kind === 'px') {
    const r = t.region
    if (r.x + r.w > info.width || r.y + r.h > info.height) {
      issues.push({
        level: 'warning',
        message: `The region extends past the image (${info.width}×${info.height}); IIIF clips it to ${Math.round(rect.w)}×${Math.round(rect.h)}.`,
      })
    }
  }
  if (t.region.kind === 'pct') {
    const r = t.region
    if (r.x + r.w > 100 || r.y + r.h > 100) {
      issues.push({ level: 'warning', message: 'The percentage region extends past 100%; IIIF clips it to the image edge.' })
    }
  }

  const out = outputSize(t.size, rect)
  if (!t.size.upscale && (out.w > rect.w + 1 || out.h > rect.h + 1)) {
    issues.push({
      level: 'error',
      message: `Requested ${out.w}×${out.h} is larger than the ${Math.round(rect.w)}×${Math.round(rect.h)} region. Enable upscaling (^) or reduce the size.`,
    })
  }
  if (t.size.kind === 'wh') {
    const srcAspect = rect.w / rect.h
    const outAspect = out.w / out.h
    if (Math.abs(srcAspect - outAspect) / srcAspect > 0.01) {
      issues.push({ level: 'warning', message: 'Exact w,h does not preserve the aspect ratio — the image will be distorted. Use !w,h to fit instead.' })
    }
  }

  // `max` means "the largest the service is willing to serve", so the service
  // silently clamps it and there is nothing to warn about. Explicit sizes are
  // the ones that get rejected.
  const area = out.w * out.h
  if (t.size.kind !== 'max') {
    if (area > SERVICE_MAX_AREA) {
      issues.push({
        level: 'error',
        message: `Output would be ${(area / 1e6).toFixed(1)} MP; the service refuses anything above ${(SERVICE_MAX_AREA / 1e6).toFixed(
          2,
        )} MP. At this region's shape the ceiling is about ${fmtInt(Math.floor(Math.sqrt((SERVICE_MAX_AREA * rect.w) / rect.h)))}px wide.`,
      })
    } else if (info.maxArea && area > info.maxArea) {
      issues.push({
        level: 'warning',
        message: `Output is ${fmtInt(area)}px, past the ${fmtInt(
          info.maxArea,
        )}px this image advertises as maxArea. The service currently serves it anyway, but a strict IIIF client would refuse to ask.`,
      })
    }
  }
  if (info.maxWidth && out.w > info.maxWidth) issues.push({ level: 'error', message: `Output width exceeds maxWidth ${info.maxWidth}.` })
  if (info.maxHeight && out.h > info.maxHeight) issues.push({ level: 'error', message: `Output height exceeds maxHeight ${info.maxHeight}.` })

  const deg = ((t.rotation % 360) + 360) % 360
  if (deg % 90 !== 0 && !features.has('rotationArbitrary')) {
    issues.push({ level: 'error', message: 'Only rotations of 0, 90, 180 or 270 are accepted for this image.' })
  } else if (deg % 90 === 0 && deg !== 0 && !features.has('rotationBy90s')) {
    issues.push({ level: 'error', message: '"rotationBy90s" is not advertised for this image.' })
  }
  if (t.mirror && !features.has('mirroring')) {
    issues.push({
      level: 'error',
      message: 'Mirroring (the ! prefix) is not advertised for this image, and this service rejects it outright. Flip the image locally instead.',
    })
  }

  if (info.qualities?.length && !info.qualities.includes(t.quality)) {
    issues.push({ level: 'error', message: `Quality "${t.quality}" is not offered. Available: ${info.qualities.join(', ')}.` })
  }
  if (info.formats?.length && !info.formats.includes(t.format)) {
    issues.push({ level: 'error', message: `Format "${t.format}" is not offered. Available: ${info.formats.join(', ')}.` })
  }
  return issues
}

/**
 * The widest single request the service will actually serve for this image,
 * bounded by the real 42.25 MP cap rather than the advertised maxArea (which
 * this service undersells — see SERVICE_MAX_AREA).
 */
export function largestAllowedWidth(info: ImageInfo): number {
  const scale = Math.sqrt(SERVICE_MAX_AREA / (info.width * info.height))
  return Math.max(1, Math.floor(info.width * Math.min(1, scale)))
}

function clamp(v: number, lo: number, hi: number) {
  return Math.min(hi, Math.max(lo, v))
}

export function fmtInt(n: number): string {
  return new Intl.NumberFormat('en-US').format(Math.round(n))
}

// ---------------------------------------------------------------------------
// Presets
// ---------------------------------------------------------------------------

export interface Preset {
  name: string
  hint: string
  apply: (info: ImageInfo, current: Transform) => Transform
}

export const PRESETS: Preset[] = [
  {
    name: 'Full, 1200px',
    hint: 'full/1200,/0/default.jpg',
    apply: (_i, c) => ({ ...c, region: { kind: 'full' }, size: { kind: 'w', w: 1200 }, rotation: 0, mirror: false }),
  },
  {
    name: 'Square avatar 512',
    hint: 'square/512,512/0/default.jpg',
    apply: (_i, c) => ({ ...c, region: { kind: 'square' }, size: { kind: 'wh', w: 512, h: 512 } }),
  },
  {
    name: 'Centre detail 20%',
    hint: 'pct:40,40,20,20 at full scale',
    apply: (_i, c) => ({ ...c, region: { kind: 'pct', x: 40, y: 40, w: 20, h: 20 }, size: { kind: 'max' } }),
  },
  {
    name: 'Greyscale print',
    hint: 'quality=gray, PNG',
    apply: (i, c) => ({
      ...c,
      quality: i.qualities?.includes('gray') ? 'gray' : c.quality,
      format: i.formats?.includes('png') ? 'png' : c.format,
      size: { kind: 'w', w: Math.min(2400, largestAllowedWidth(i)) },
    }),
  },
  {
    name: 'Hero banner 2400×800',
    hint: 'centre band, exact w,h',
    apply: (i, c) => {
      const bandH = Math.round(i.height / 3)
      return {
        ...c,
        region: { kind: 'px', x: 0, y: Math.round((i.height - bandH) / 2), w: i.width, h: bandH },
        size: { kind: 'confined', w: 2400, h: 800 },
      }
    },
  },
  {
    name: 'Maximum permitted',
    hint: 'largest single request under maxArea',
    apply: (i, c) => ({ ...c, region: { kind: 'full' }, size: { kind: 'w', w: largestAllowedWidth(i) } }),
  },
  {
    name: 'WebP contact sheet 400px',
    hint: 'small, modern format',
    apply: (i, c) => ({
      ...c,
      region: { kind: 'full' },
      size: { kind: 'w', w: 400 },
      format: i.formats?.includes('webp') ? 'webp' : c.format,
    }),
  },
  {
    name: 'Rotate 90°',
    hint: 'rotation segment',
    apply: (_i, c) => ({ ...c, rotation: 90, mirror: false }),
  },
  {
    name: 'Half scale',
    hint: 'pct:50 of the current region',
    apply: (_i, c) => ({ ...c, size: { kind: 'pct', pct: 50 } }),
  },
]
