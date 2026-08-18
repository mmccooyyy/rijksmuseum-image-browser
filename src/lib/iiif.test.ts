/**
 * Checks the URL builder and validator against outcomes measured directly
 * against https://iiif.micr.io. Run with:  node --test src/lib/iiif.test.ts
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  DEFAULT_TRANSFORM,
  buildUrl,
  largestAllowedWidth,
  outputSize,
  parseUrl,
  regionRect,
  rotatedSize,
  validate,
  type ImageInfo,
  type Transform,
} from './iiif.ts'

/** The real info.json for PJEZO (The Night Watch). */
const PJEZO: ImageInfo = {
  id: 'https://iiif.micr.io/PJEZO',
  width: 14645,
  height: 12158,
  qualities: ['default', 'gray', 'color'],
  formats: ['jpg', 'png', 'webp'],
  profile: 'level2',
  maxArea: 17550000,
  tiles: [{ width: 1024, height: 1024, scaleFactors: [1, 2, 4, 8, 16] }],
  extraFeatures: [
    'baseUriRedirect', 'cors', 'jsonldMediaType', 'regionByPct', 'regionByPx', 'regionSquare',
    'rotationBy90s', 'sizeByConfinedWh', 'sizeByH', 'sizeByPct', 'sizeByW', 'sizeByWh', 'sizeUpscaling',
  ],
}

const t = (over: Partial<Transform>): Transform => ({ ...DEFAULT_TRANSFORM, ...over })
const errors = (tr: Transform) => validate(tr, PJEZO).filter((i) => i.level === 'error')
const warnings = (tr: Transform) => validate(tr, PJEZO).filter((i) => i.level === 'warning')

test('serialises each path segment per IIIF Image API 3.0', () => {
  assert.equal(buildUrl('PJEZO', DEFAULT_TRANSFORM), 'https://iiif.micr.io/PJEZO/full/1200,/0/default.jpg')
  assert.equal(
    buildUrl('PJEZO', t({ region: { kind: 'pct', x: 41, y: 44, w: 14, h: 13 }, size: { kind: 'max' } })),
    'https://iiif.micr.io/PJEZO/pct:41,44,14,13/max/0/default.jpg',
  )
  assert.equal(
    buildUrl('PJEZO', t({ region: { kind: 'px', x: 6000, y: 5400, w: 2000, h: 1600 }, size: { kind: 'confined', w: 800, h: 600 } })),
    'https://iiif.micr.io/PJEZO/6000,5400,2000,1600/!800,600/0/default.jpg',
  )
  assert.equal(
    buildUrl('PJEZO', t({ region: { kind: 'square' }, size: { kind: 'wh', w: 512, h: 512 }, rotation: 90, quality: 'gray', format: 'png' })),
    'https://iiif.micr.io/PJEZO/square/512,512/90/gray.png',
  )
  assert.equal(buildUrl('PJEZO', t({ size: { kind: 'w', w: 2000, upscale: true } })), 'https://iiif.micr.io/PJEZO/full/^2000,/0/default.jpg')
  assert.equal(buildUrl('PJEZO', t({ size: { kind: 'h', h: 600 } })), 'https://iiif.micr.io/PJEZO/full/,600/0/default.jpg')
  assert.equal(buildUrl('PJEZO', t({ size: { kind: 'pct', pct: 50 } })), 'https://iiif.micr.io/PJEZO/full/pct:50/0/default.jpg')
  assert.equal(buildUrl('PJEZO', t({ mirror: true, rotation: 90 })), 'https://iiif.micr.io/PJEZO/full/1200,/!90/default.jpg')
})

test('parseUrl round-trips every region and size form', () => {
  for (const url of [
    'https://iiif.micr.io/PJEZO/full/1200,/0/default.jpg',
    'https://iiif.micr.io/PJEZO/square/512,512/90/gray.png',
    'https://iiif.micr.io/PJEZO/pct:41,44,14,13/max/180/default.webp',
    'https://iiif.micr.io/PJEZO/6000,5400,2000,1600/!800,600/270/color.jpg',
    'https://iiif.micr.io/PJEZO/full/^2000,/0/default.jpg',
    'https://iiif.micr.io/PJEZO/full/,600/0/default.jpg',
    'https://iiif.micr.io/PJEZO/full/pct:50/0/default.jpg',
  ]) {
    const parsed = parseUrl(url)
    if (!parsed) throw new Error(`should parse ${url}`)
    assert.equal(parsed.iiifId, 'PJEZO')
    assert.equal(buildUrl(parsed.iiifId, parsed.transform), url, `round-trip ${url}`)
  }
  assert.equal(parseUrl('not a url'), null)
  assert.equal(parseUrl('https://example.org/too/short'), null)
})

test('regionRect resolves and clamps every region form', () => {
  assert.deepEqual(regionRect({ kind: 'full' }, PJEZO), { x: 0, y: 0, w: 14645, h: 12158 })
  // Largest centred square on a landscape image.
  assert.deepEqual(regionRect({ kind: 'square' }, PJEZO), { x: 1243, y: 0, w: 12158, h: 12158 })
  assert.deepEqual(regionRect({ kind: 'px', x: 100, y: 200, w: 300, h: 400 }, PJEZO), { x: 100, y: 200, w: 300, h: 400 })
  // Regions running off the edge are clipped by the service, not rejected.
  assert.deepEqual(regionRect({ kind: 'px', x: 14000, y: 0, w: 5000, h: 100 }, PJEZO), { x: 14000, y: 0, w: 645, h: 100 })
  const pct = regionRect({ kind: 'pct', x: 50, y: 50, w: 50, h: 50 }, PJEZO)
  assert.deepEqual(pct, { x: 7322.5, y: 6079, w: 7322.5, h: 6079 })
})

test('outputSize implements each size form', () => {
  const region = { x: 0, y: 0, w: 1000, h: 500 }
  assert.deepEqual(outputSize({ kind: 'max' }, region), { w: 1000, h: 500 })
  assert.deepEqual(outputSize({ kind: 'w', w: 200 }, region), { w: 200, h: 100 })
  assert.deepEqual(outputSize({ kind: 'h', h: 100 }, region), { w: 200, h: 100 })
  assert.deepEqual(outputSize({ kind: 'wh', w: 300, h: 300 }, region), { w: 300, h: 300 })
  // !w,h fits inside the box, preserving the ratio.
  assert.deepEqual(outputSize({ kind: 'confined', w: 300, h: 300 }, region), { w: 300, h: 150 })
  assert.deepEqual(outputSize({ kind: 'pct', pct: 25 }, region), { w: 250, h: 125 })
})

test('rotation swaps the output axes at 90 and 270', () => {
  assert.deepEqual(rotatedSize({ w: 100, h: 50 }, 0), { w: 100, h: 50 })
  assert.deepEqual(rotatedSize({ w: 100, h: 50 }, 90), { w: 50, h: 100 })
  assert.deepEqual(rotatedSize({ w: 100, h: 50 }, 180), { w: 100, h: 50 })
  assert.deepEqual(rotatedSize({ w: 100, h: 50 }, 270), { w: 50, h: 100 })
})

// The following expectations were each confirmed with a live request; the
// comment records the status code the service returned.
test('accepts the transforms the service serves', () => {
  assert.deepEqual(errors(DEFAULT_TRANSFORM), [], 'full/1200, -> 200')
  assert.deepEqual(errors(t({ region: { kind: 'square' }, size: { kind: 'wh', w: 512, h: 512 } })), [], 'square/512,512 -> 200')
  assert.deepEqual(errors(t({ region: { kind: 'pct', x: 41, y: 44, w: 14, h: 13 }, size: { kind: 'max' } })), [], 'pct region, max -> 200')
  assert.deepEqual(errors(t({ region: { kind: 'px', x: 6000, y: 5400, w: 2000, h: 1600 }, size: { kind: 'max' } })), [], 'px region -> 200')
  assert.deepEqual(errors(t({ size: { kind: 'max' }, quality: 'gray', format: 'png' })), [], 'full/max gray.png -> 200')
  assert.deepEqual(errors(t({ rotation: 90 })), [], 'rotation 90 -> 200')
  assert.deepEqual(errors(t({ size: { kind: 'confined', w: 1200, h: 1200 }, format: 'webp' })), [], '!1200,1200 webp -> 200')
  assert.deepEqual(errors(t({ size: { kind: 'w', w: 4200 } })), [], '4200, -> 200')
})

test('max is exempt from the area cap because the service clamps it', () => {
  // full/max on a 178 MP source returned 7133x5922, i.e. clamped rather than refused.
  assert.deepEqual(errors(t({ size: { kind: 'max' } })), [])
})

test('rejects output above the 42.25 MP service ceiling', () => {
  // full/8000, -> 400 "The output would be 53.128MP, but the maximum is 42.25"
  const e = errors(t({ size: { kind: 'w', w: 8000 } }))
  assert.equal(e.length, 1)
  assert.match(e[0].message, /42\.25 MP/)
  // full/^20000, -> 400 for the same reason, even though sizeUpscaling is advertised.
  assert.ok(errors(t({ size: { kind: 'w', w: 20000, upscale: true } })).length > 0)
})

test('treats the understated advertised maxArea as advisory, not fatal', () => {
  // full/6000, is 29.9 MP: past the advertised 17.55 MP but served with 200.
  const tr = t({ size: { kind: 'w', w: 6000 } })
  assert.deepEqual(errors(tr), [])
  assert.match(warnings(tr)[0].message, /advertises as maxArea/)
})

test('rejects mirroring and arbitrary rotation, which this service refuses', () => {
  // full/1200,/!90 -> 400 "No rotation specified"
  assert.match(errors(t({ mirror: true, rotation: 90 }))[0].message, /Mirroring/)
  // full/1200,/45 -> 400 "Unsupported rotation. Valid values: [0, 90, 180, 270]"
  assert.match(errors(t({ rotation: 45 }))[0].message, /0, 90, 180 or 270/)
})

test('rejects upscaling without the ^ prefix', () => {
  // A width past the region needs ^; without it the service refuses.
  assert.match(errors(t({ size: { kind: 'w', w: 20000 } }))[0].message, /larger than the/)
})

test('rejects qualities and formats the image does not offer', () => {
  assert.match(errors(t({ quality: 'bitonal' }))[0].message, /not offered/)
  assert.match(errors(t({ format: 'tif' }))[0].message, /not offered/)
})

test('warns when exact w,h would distort', () => {
  assert.match(warnings(t({ size: { kind: 'wh', w: 800, h: 800 } }))[0].message, /distorted/)
})

test('flags a region that selects no pixels', () => {
  assert.match(errors(t({ region: { kind: 'px', x: 20000, y: 0, w: 100, h: 100 } }))[0].message, /outside the image/)
})

test('largestAllowedWidth matches the width the service actually served', () => {
  // full/max came back 7133px wide; the estimate should land within a pixel or two.
  assert.ok(Math.abs(largestAllowedWidth(PJEZO) - 7133) <= 2, `got ${largestAllowedWidth(PJEZO)}`)
  // A small image is never upscaled by this bound.
  assert.equal(largestAllowedWidth({ ...PJEZO, width: 800, height: 600 }), 800)
})
