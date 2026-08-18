import { useEffect, useRef, useState } from 'react'
import OpenSeadragon from 'openseadragon'
import { infoUrl } from '../lib/iiif'

/**
 * Tiled deep-zoom viewer driven straight off the IIIF image service.
 *
 * OpenSeadragon is handed the info.json URL, so it negotiates tile sizes and
 * scale factors from the service description rather than us guessing — which is
 * what makes a 14645×12158 scan navigable without downloading it.
 */
export function DeepZoom({
  iiifId,
  onViewportRegion,
}: {
  iiifId: string
  /** Reports the visible rectangle in source pixels, for "crop to what I see". */
  onViewportRegion?: (rect: { x: number; y: number; w: number; h: number }) => void
}) {
  const host = useRef<HTMLDivElement | null>(null)
  const viewer = useRef<OpenSeadragon.Viewer | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [ready, setReady] = useState(false)
  const regionCb = useRef(onViewportRegion)
  regionCb.current = onViewportRegion

  useEffect(() => {
    if (!host.current) return
    setReady(false)
    setError(null)

    const v = OpenSeadragon({
      element: host.current,
      tileSources: infoUrl(iiifId),
      crossOriginPolicy: 'Anonymous',
      showNavigationControl: false,
      showNavigator: true,
      navigatorPosition: 'BOTTOM_RIGHT',
      navigatorHeight: 82,
      navigatorWidth: 108,
      navigatorBackground: '#0e0f12',
      navigatorBorderColor: '#3a4046',
      minZoomImageRatio: 0.55,
      maxZoomPixelRatio: 3,
      visibilityRatio: 0.7,
      constrainDuringPan: true,
      animationTime: 0.5,
      springStiffness: 8,
      gestureSettingsMouse: { clickToZoom: false, dblClickToZoom: true, scrollToZoom: true },
      immediateRender: false,
      preserveViewport: false,
      blendTime: 0.1,
    })
    viewer.current = v

    v.addHandler('open', () => setReady(true))
    v.addHandler('open-failed', (e: { message?: string }) => setError(e?.message ?? 'The image service refused this request.'))

    const report = () => {
      const item = v.world.getItemAt(0)
      if (!item || !regionCb.current) return
      const bounds = v.viewport.getBounds(true)
      const tl = item.viewportToImageCoordinates(bounds.x, bounds.y)
      const br = item.viewportToImageCoordinates(bounds.x + bounds.width, bounds.y + bounds.height)
      const size = item.getContentSize()
      const x = Math.max(0, Math.round(tl.x))
      const y = Math.max(0, Math.round(tl.y))
      regionCb.current({
        x,
        y,
        w: Math.min(size.x - x, Math.round(br.x - tl.x)),
        h: Math.min(size.y - y, Math.round(br.y - tl.y)),
      })
    }
    v.addHandler('animation-finish', report)

    return () => {
      v.destroy()
      viewer.current = null
    }
  }, [iiifId])

  const cmd = (fn: (v: OpenSeadragon.Viewer) => void) => () => {
    if (viewer.current) fn(viewer.current)
  }

  return (
    <div className="osd">
      {/*
        Sized with width/height rather than `inset: 0`, because OpenSeadragon
        forces `position: relative` on its container element — which makes inset
        offsets inert and collapses the viewer to zero height.
      */}
      <div ref={host} style={{ width: '100%', height: '100%' }} />
      {error ? (
        <div className="empty" style={{ position: 'absolute', inset: 0, display: 'grid', placeContent: 'center' }}>
          <h2>Deep zoom unavailable</h2>
          <p className="small">{error}</p>
        </div>
      ) : (
        <>
          <div className="osd-bar">
            <button onClick={cmd((v) => v.viewport.zoomBy(1.6).applyConstraints())} title="Zoom in">
              +
            </button>
            <button onClick={cmd((v) => v.viewport.zoomBy(0.625).applyConstraints())} title="Zoom out">
              −
            </button>
            <button onClick={cmd((v) => v.viewport.goHome())} title="Fit to window">
              ⤢
            </button>
            <button onClick={cmd((v) => v.setFullScreen(true))} title="Full screen">
              ⛶
            </button>
          </div>
          {!ready && (
            <div className="osd-hint" style={{ top: 14, bottom: 'auto', left: '50%', transform: 'translateX(-50%)' }}>
              Loading tiles…
            </div>
          )}
          <div className="osd-hint">scroll to zoom · drag to pan · double-click to zoom in</div>
        </>
      )}
    </div>
  )
}
