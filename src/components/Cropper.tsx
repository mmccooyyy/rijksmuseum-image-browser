import { useCallback, useEffect, useRef, useState } from 'react'
import { fmtInt, regionRect, thumbUrl, type ImageInfo, type Region } from '../lib/iiif'

type Drag =
  | { mode: 'new'; startX: number; startY: number }
  | { mode: 'move'; startX: number; startY: number; orig: Box }
  | { mode: 'resize'; corner: 'nw' | 'ne' | 'sw' | 'se'; orig: Box }

/** Normalised 0–1 box in image space. */
interface Box {
  x: number
  y: number
  w: number
  h: number
}

/**
 * Drag a crop rectangle directly on a downscaled preview. Coordinates are kept
 * normalised so the same gesture yields a pixel region on a 14,000px scan and on
 * a 600px one, and so switching between px and pct region modes is lossless.
 */
export function Cropper({
  iiifId,
  info,
  region,
  onChange,
  aspect,
}: {
  iiifId: string
  info: ImageInfo
  region: Region
  onChange: (region: Region) => void
  /** Optional locked width/height ratio for the selection. */
  aspect?: number | null
}) {
  const host = useRef<HTMLDivElement | null>(null)
  const [drag, setDrag] = useState<Drag | null>(null)
  const [live, setLive] = useState<Box | null>(null)
  const liveRef = useRef<Box | null>(null)
  const setLiveBox = useCallback((b: Box | null) => {
    // Mirrored into a ref so pointerup can read the newest box even if the last
    // pointermove has not painted yet.
    liveRef.current = b
    setLive(b)
  }, [])

  const rect = regionRect(region, info)
  const box: Box =
    live ??
    (region.kind === 'full'
      ? { x: 0, y: 0, w: 1, h: 1 }
      : { x: rect.x / info.width, y: rect.y / info.height, w: rect.w / info.width, h: rect.h / info.height })

  const isFull = region.kind === 'full' && !live

  const toLocal = useCallback((e: PointerEvent | React.PointerEvent) => {
    const el = host.current
    if (!el) return { x: 0, y: 0 }
    const r = el.getBoundingClientRect()
    return {
      x: clamp01((e.clientX - r.left) / r.width),
      y: clamp01((e.clientY - r.top) / r.height),
    }
  }, [])

  const commit = useCallback(
    (b: Box) => {
      const px = {
        x: Math.round(b.x * info.width),
        y: Math.round(b.y * info.height),
        w: Math.max(1, Math.round(b.w * info.width)),
        h: Math.max(1, Math.round(b.h * info.height)),
      }
      // Keep the caller's chosen region flavour rather than forcing px.
      if (region.kind === 'pct') {
        onChange({
          kind: 'pct',
          x: round2(b.x * 100),
          y: round2(b.y * 100),
          w: round2(b.w * 100),
          h: round2(b.h * 100),
        })
      } else {
        onChange({ kind: 'px', ...px })
      }
    },
    [info.width, info.height, onChange, region.kind],
  )

  useEffect(() => {
    if (!drag) return

    const onMove = (e: PointerEvent) => {
      const p = toLocal(e)
      if (drag.mode === 'new') {
        setLiveBox(applyAspect(fromPoints(drag.startX, drag.startY, p.x, p.y), aspect, info))
      } else if (drag.mode === 'move') {
        const dx = p.x - drag.startX
        const dy = p.y - drag.startY
        setLiveBox({
          x: clamp01(drag.orig.x + dx, 1 - drag.orig.w),
          y: clamp01(drag.orig.y + dy, 1 - drag.orig.h),
          w: drag.orig.w,
          h: drag.orig.h,
        })
      } else {
        const o = drag.orig
        const anchorX = drag.corner === 'nw' || drag.corner === 'sw' ? o.x + o.w : o.x
        const anchorY = drag.corner === 'nw' || drag.corner === 'ne' ? o.y + o.h : o.y
        setLiveBox(applyAspect(fromPoints(anchorX, anchorY, p.x, p.y), aspect, info))
      }
    }

    const onUp = () => {
      setDrag(null)
      // Read the box from the ref rather than inside a setState updater — the
      // updater must stay pure, and commit() calls the parent's setState.
      const b = liveRef.current
      setLiveBox(null)
      if (b && b.w > 0.004 && b.h > 0.004) commit(b)
    }

    addEventListener('pointermove', onMove)
    addEventListener('pointerup', onUp)
    addEventListener('pointercancel', onUp)
    return () => {
      removeEventListener('pointermove', onMove)
      removeEventListener('pointerup', onUp)
      removeEventListener('pointercancel', onUp)
    }
  }, [drag, aspect, commit, toLocal, info, setLiveBox])

  const selPx = {
    x: Math.round(box.x * info.width),
    y: Math.round(box.y * info.height),
    w: Math.round(box.w * info.width),
    h: Math.round(box.h * info.height),
  }

  return (
    <>
      <div
        className="cropper"
        ref={host}
        onPointerDown={(e) => {
          if (e.button !== 0) return
          e.preventDefault()
          const p = toLocal(e)
          setLiveBox({ x: p.x, y: p.y, w: 0, h: 0 })
          setDrag({ mode: 'new', startX: p.x, startY: p.y })
        }}
      >
        <img src={thumbUrl(iiifId, 520)} alt="Crop preview" draggable={false} />
        {!isFull && (
          <div
            className="sel"
            style={{
              left: `${box.x * 100}%`,
              top: `${box.y * 100}%`,
              width: `${box.w * 100}%`,
              height: `${box.h * 100}%`,
            }}
            onPointerDown={(e) => {
              e.stopPropagation()
              e.preventDefault()
              const p = toLocal(e)
              setDrag({ mode: 'move', startX: p.x, startY: p.y, orig: box })
            }}
          >
            {(['nw', 'ne', 'sw', 'se'] as const).map((corner) => (
              <span
                key={corner}
                className={`h ${corner}`}
                onPointerDown={(e) => {
                  e.stopPropagation()
                  e.preventDefault()
                  setDrag({ mode: 'resize', corner, orig: box })
                }}
              />
            ))}
            <span className="dims">
              {fmtInt(selPx.w)} × {fmtInt(selPx.h)} at {fmtInt(selPx.x)},{fmtInt(selPx.y)}
            </span>
          </div>
        )}
      </div>
      <p className="tiny faint" style={{ margin: '10px 0 8px' }}>
        {isFull ? 'Drag on the image to crop.' : 'Drag inside to move, corners to resize. Coordinates below stay in sync.'}
      </p>
    </>
  )
}

function fromPoints(x1: number, y1: number, x2: number, y2: number): Box {
  return { x: Math.min(x1, x2), y: Math.min(y1, y2), w: Math.abs(x2 - x1), h: Math.abs(y2 - y1) }
}

/** Constrain a box to a width/height ratio expressed in source pixels. */
function applyAspect(b: Box, aspect: number | null | undefined, info: ImageInfo): Box {
  if (!aspect) return b
  // The box is normalised, so the target normalised ratio has to account for the
  // image's own aspect before comparing.
  const target = aspect * (info.height / info.width)
  const byWidth = { ...b, h: b.w / target }
  const byHeight = { ...b, w: b.h * target }
  const chosen = byWidth.h <= 1 - b.y ? byWidth : byHeight
  return {
    x: b.x,
    y: b.y,
    w: Math.min(chosen.w, 1 - b.x),
    h: Math.min(chosen.h, 1 - b.y),
  }
}

function clamp01(v: number, max = 1) {
  return Math.min(max, Math.max(0, v))
}

function round2(v: number) {
  return Math.round(v * 100) / 100
}
