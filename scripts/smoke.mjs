/**
 * End-to-end smoke test: drives the running app through every view, asserting
 * that real data renders and that no console/page errors occur along the way.
 *
 *   node scripts/smoke.mjs [baseUrl]
 */
import { chromium } from 'playwright'
import { mkdirSync } from 'node:fs'

const base = process.argv[2] ?? 'http://localhost:5199'
const shots = 'screenshots'
mkdirSync(shots, { recursive: true })

const browser = await chromium.launch()
const page = await browser.newPage({ viewport: { width: 1560, height: 980 } })

const problems = []
page.on('console', (m) => {
  if (m.type() !== 'error') return
  const text = m.text()
  // The response listener below reports failing requests with their URL, so the
  // generic browser message for the same failure is redundant.
  if (/Failed to load resource/.test(text)) return
  problems.push(`console: ${text}`)
})
page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`))
const upstream = []

/** Requests where a 4xx is the documented, intended answer. */
const EXPECTED_4XX = [
  // Capability discovery: the resolver replies 406 and lists what it can serve.
  /_profile=__unsupported__/,
  // The resilience step deliberately asks for an identifier that does not exist.
  /id\.rijksmuseum\.nl\/99999999999/,
]

/** A 406 from the resolver means "no such profile for this resource" — data, not a fault. */
const isProfileMiss = (r) => r.status() === 406 && /id\.rijksmuseum\.nl\/.*_profile=/.test(r.url())

page.on('response', (r) => {
  if (r.status() < 400) return
  const url = r.url()
  if (EXPECTED_4XX.some((re) => re.test(url)) || isProfileMiss(r)) return
  // In the static build every Rijksmuseum request comes from the page itself, so
  // third-party failures are the service's rather than the app's — iiif.micr.io
  // for instance has genuine size-dependent faults. Only our own origin is ours.
  const ours = new URL(url).origin === new URL(base).origin
  ;(ours ? problems : upstream).push(`http ${r.status()}: ${url}`)
})

const steps = []
let failures = 0

async function step(name, fn) {
  process.stdout.write(`… ${name}`)
  const before = problems.length
  try {
    await fn()
    const fresh = problems.slice(before)
    if (fresh.length) throw new Error(fresh.join(' | '))
    process.stdout.write(`\r✔ ${name}\n`)
    steps.push({ name, ok: true })
  } catch (err) {
    failures++
    process.stdout.write(`\r✖ ${name}\n    ${err.message}\n`)
    steps.push({ name, ok: false })
  }
}

const shot = (n) => page.screenshot({ path: `${shots}/${n}.png`, fullPage: false })

/** Poll a Node-side predicate, optionally refreshing state from the page first. */
async function waitUntil(predicate, timeout, describe, refresh) {
  const deadline = Date.now() + timeout
  while (Date.now() < deadline) {
    if (refresh) await refresh()
    if (predicate()) return
    await page.waitForTimeout(400)
  }
  if (refresh) await refresh()
  if (predicate()) return
  throw new Error(describe())
}
// Every view lives at the same path, so `goto` to a new hash is a same-document
// navigation that leaves React state (studio transform, chosen tab) in place.
// Reloading guarantees each step starts from a clean mount. Note this also
// discards the in-page cache, so a static-mode run does considerably more network
// work than a real session would — hence the generous per-step timeouts.
const go = async (hash) => {
  await page.goto(`${base}/${hash}`, { waitUntil: 'domcontentloaded' })
  await page.reload({ waitUntil: 'domcontentloaded' })
  await page.waitForTimeout(250)
}

// --------------------------------------------------------------- browse
await step('browse: search renders results with metadata and images', async () => {
  await go('#/search?creator=Rembrandt+van+Rijn&type=painting&imageAvailable=true')
  await page.waitForSelector('.card .meta .t', { timeout: 45000 })
  const total = await page.locator('.toolbar b').first().innerText()
  if (!/^\d/.test(total)) throw new Error(`no result total, got "${total}"`)
  const cards = await page.locator('.card').count()
  if (cards < 10) throw new Error(`expected a page of cards, got ${cards}`)
  await page.waitForSelector('.card img.thumb', { timeout: 30000 })
  await page.waitForFunction(
    () => [...document.querySelectorAll('.card img.thumb')].filter((i) => i.naturalWidth > 0).length >= 3,
    null,
    { timeout: 45000 },
  )
  await shot('01-browse')
})

await step('browse: facets appear and refine the query', async () => {
  await page.waitForSelector('.facet button', { timeout: 30000 })
  const label = await page.locator('.facet li button').first().innerText()
  await page.locator('.facet li button').first().click()
  await page.waitForTimeout(1200)
  if (!page.url().includes('=')) throw new Error('refining did not change the query')
  if (!(await page.locator('.chip').count())) throw new Error(`refinement chip for "${label}" missing`)
})

await step('browse: the sidebar is a single scroll container', async () => {
  // A nested `.sidebar scroll` used to squeeze the search form into its own
  // 316px-tall scroller, which is what made the facet panel feel enormous.
  const boxes = await page.evaluate(() =>
    [...document.querySelectorAll('.sidebar')].map((e) => ({ h: Math.round(e.getBoundingClientRect().height), scrollH: e.scrollHeight })),
  )
  if (boxes.length !== 1) throw new Error(`expected one sidebar container, found ${boxes.length}`)
  if (boxes[0].scrollH < 1000) throw new Error(`sidebar content looks clipped: ${JSON.stringify(boxes[0])}`)
})

await step('browse: the facet panel collapses and remembers the choice', async () => {
  const section = page.locator('.section.collapsible', { hasText: 'Refine from this page' })
  const header = section.locator('h3 span[role=button]')
  await header.waitFor({ timeout: 30000 })
  if (!(await page.locator('.facet').count())) throw new Error('facets should start expanded')
  const openH = (await section.boundingBox()).height

  await header.click()
  await page.waitForTimeout(400)
  if (await page.locator('.facet').count()) throw new Error('facets did not collapse')
  const closedH = (await section.boundingBox()).height
  if (closedH > 90 || closedH >= openH) throw new Error(`collapsing reclaimed nothing: ${openH} -> ${closedH}`)

  // The choice is persisted, so it survives a reload rather than springing back.
  await page.reload({ waitUntil: 'domcontentloaded' })
  await page.waitForSelector('.section.collapsible h3', { timeout: 45000 })
  await page.waitForTimeout(2000)
  if (await page.locator('.facet').count()) throw new Error('collapse did not persist across a reload')

  // And it reopens, including from the keyboard.
  const reopened = page.locator('.section.collapsible', { hasText: 'Refine from this page' }).locator('h3 span[role=button]')
  await reopened.focus()
  await page.keyboard.press('Enter')
  await page.waitForTimeout(400)
  if (!(await page.locator('.facet').count())) throw new Error('Enter did not reopen the facet panel')
})

await step('browse: layout, density and sort controls work', async () => {
  await go('#/search?type=print&creationDate=16%3F%3F&imageAvailable=true')
  await page.waitForSelector('.card .meta .t', { timeout: 45000 })
  await page.locator('.toolbar .seg button').nth(1).click() // grid
  await page.waitForSelector('.grid .card.fixed')
  await page.locator('.toolbar .seg button').nth(2).click() // list
  await page.waitForSelector('.list .row-item')
  await page.selectOption('.toolbar select', 'title')
  await page.waitForTimeout(300)
  await page.locator('.toolbar .seg button').nth(0).click() // masonry
  await page.waitForSelector('.masonry .card')
  await shot('02-layouts')
})

await step('browse: empty result explains the AND semantics', async () => {
  await go('#/search?creator=Rembrandt+van+Rijn&creator=Johannes+Vermeer&imageAvailable=true')
  await page.waitForSelector('.empty h2', { timeout: 30000 })
  const text = await page.locator('.empty').innerText()
  if (!/ANDed/.test(text)) throw new Error('no explanation of AND semantics on the empty state')
})

// Titles only settle once every id on the page has been resolved, so each
// snapshot waits for the "all resolved" marker rather than a fixed delay.
const settled = async (expectedPage) => {
  // Match the settled label (`page 2 · 100 of …`), not the in-flight one.
  await page.waitForFunction((n) => document.querySelector('.pager span')?.innerText.includes(`page ${n} ·`), expectedPage, {
    timeout: 45000,
  })
  await page.waitForFunction(() => /All \d+ records/.test(document.body.innerText), null, { timeout: 60000 })
  return {
    page: await page.locator('.pager span').innerText(),
    titles: (await page.locator('.card .meta .t').allInnerTexts()).slice(0, 5).join('|'),
  }
}

await step('browse: paging forward and back keeps working', async () => {
  await go('#/search?type=print&imageAvailable=true')
  const first = await settled(1)
  if (!first.titles) throw new Error('page 1 rendered no titles')

  await page.locator('.pager button', { hasText: 'Next' }).click()
  const second = await settled(2)
  if (!page.url().includes('pageToken=')) throw new Error('pageToken not in the URL after paging')
  if (second.titles === first.titles) throw new Error('page 2 shows the same records as page 1')

  await page.locator('.pager button', { hasText: 'Prev' }).click()
  const back = await settled(1)
  if (back.titles !== first.titles) throw new Error('going back did not restore page 1')
  if (!(await page.locator('.pager button', { hasText: 'Prev' }).isDisabled())) {
    throw new Error('Prev should be disabled on page 1')
  }
})

// --------------------------------------------------------------- object
await step('object: detail view renders deep zoom and full metadata', async () => {
  await go('#/object/200107928')
  await page.waitForSelector('.title-block h1', { timeout: 40000 })
  const title = await page.locator('.title-block h1').innerText()
  if (!/Nachtwacht/i.test(title)) throw new Error(`unexpected title "${title}"`)
  const body = await page.locator('.info').innerText()
  for (const expected of ['Rembrandt van Rijn', '1642', 'SK-C-5']) {
    if (!body.includes(expected)) throw new Error(`detail panel is missing "${expected}"`)
  }
  // The viewer must have a real box and must actually fetch tiles. Checking only
  // that a canvas exists let a zero-height container pass while rendering nothing.
  await page.waitForFunction(
    () => {
      const c = document.querySelector('.osd canvas')
      return c instanceof HTMLCanvasElement && c.width > 400 && c.height > 300
    },
    null,
    { timeout: 45000 },
  )
  const hostBox = await page.evaluate(() => {
    const h = document.querySelector('.osd > div')
    const r = h.getBoundingClientRect()
    return { w: Math.round(r.width), h: Math.round(r.height) }
  })
  if (hostBox.h < 300) throw new Error(`viewer container collapsed to ${hostBox.w}x${hostBox.h}`)

  // Sample the drawing surface. Counting tile requests looked appealing but is
  // unreliable: a remount serves the same tiles from the memory cache, which
  // emits no response events. Painted pixels are the thing we actually care about
  // and they survive caching. Reading them back requires an untainted canvas,
  // which is itself a check that crossOriginPolicy is set correctly.
  let painted = { litPct: 0 }
  await waitUntil(
    () => painted.litPct > 30,
    40000,
    () => `deep-zoom canvas is blank (${JSON.stringify(painted)}) — the viewer is not rendering`,
    async () => {
      painted = await page.evaluate(() => {
        const c = [...document.querySelectorAll('.osd canvas')].sort((a, b) => b.width * b.height - a.width * a.height)[0]
        if (!c) return { err: 'no canvas' }
        const ctx = c.getContext('2d')
        if (!ctx) return { err: 'no 2d context' }
        let data
        try {
          data = ctx.getImageData(0, 0, c.width, c.height).data
        } catch (e) {
          return { err: `canvas is tainted: ${e.message}` }
        }
        let lit = 0
        let total = 0
        for (let i = 0; i < data.length; i += 4 * 97) {
          total++
          if (data[i] > 16 || data[i + 1] > 16 || data[i + 2] > 16) lit++
        }
        return { size: `${c.width}x${c.height}`, litPct: Math.round((lit / total) * 100) }
      })
    },
  )
  await shot('03-object')
})

await step('object: every tab renders its content', async () => {
  for (const [tab, needle] of [
    ['Iconography', 'Iconclass'],
    ['Provenance', 'Kloveniersdoelen'],
    ['Related', 'Related objects'],
    ['Image', 'maxArea'],
  ]) {
    await page.locator('.tabs button', { hasText: tab }).click()
    await page.waitForTimeout(900)
    const text = await page.locator('.info').innerText()
    if (!text.toLowerCase().includes(needle.toLowerCase())) throw new Error(`${tab} tab does not mention "${needle}"`)
  }
  await page.locator('.tabs button', { hasText: 'Iconography' }).click()
  await page.waitForTimeout(400)
  await shot('04-iconography')
})

await step('object: raw data inspector loads several profiles', async () => {
  await page.locator('.tabs button', { hasText: 'Raw data' }).click()
  await page.waitForSelector('pre.code', { timeout: 30000 })
  // These chips must come from asking the resolver what it supports (which it
  // answers with a 406 carrying the list), not from a hard-coded fallback.
  const chips = (await page.locator('.chips .chip.tag').allInnerTexts()).map((t) => t.trim()).sort()
  const expected = ['dc', 'edm', 'edm-framed', 'la', 'la-framed', 'oai_dc']
  if (JSON.stringify(chips) !== JSON.stringify(expected)) {
    throw new Error(`discovered profiles were ${JSON.stringify(chips)}, expected ${JSON.stringify(expected)}`)
  }
  const dc = await page.locator('pre.code').innerText()
  if (!dc.includes('purl.org/dc/terms')) throw new Error('dc profile body looks wrong')
  for (const profile of ['edm-framed', 'la-framed', 'oai_dc']) {
    await page.locator('.chip.tag', { hasText: new RegExp(`^${profile}$`) }).click()
    await page.waitForTimeout(2200)
    const body = await page.locator('pre.code').innerText()
    if (body.length < 200) throw new Error(`profile ${profile} returned almost nothing`)
  }
  await shot('05-rawdata')
})

// --------------------------------------------------------------- studio
await step('studio: loads info.json and previews a transform', async () => {
  await go('#/studio/PJEZO?from=200107928')
  await page.waitForSelector('.preview-wrap img', { timeout: 40000 })
  await page.waitForFunction(() => document.querySelector('.preview-wrap img')?.naturalWidth > 0, null, { timeout: 45000 })
  const url = await page.locator('.urlbar .url').innerText()
  if (!/iiif\.micr\.io\/PJEZO\/full\/\d+,\/0\/default\.jpg/.test(url.replace(/\s+/g, ''))) {
    throw new Error(`unexpected initial URL: ${url}`)
  }
  await shot('06-studio')
})

await step('studio: region modes rebuild the URL', async () => {
  await page.locator('.section', { hasText: 'Region — crop' }).locator('button', { hasText: 'square' }).click()
  await page.waitForTimeout(500)
  if (!(await page.locator('.urlbar .url').innerText()).includes('square')) throw new Error('square region not in the URL')
  await page.locator('.section', { hasText: 'Region — crop' }).locator('button', { hasText: 'pct:' }).click()
  await page.waitForTimeout(500)
  if (!(await page.locator('.urlbar .url').innerText()).includes('pct:')) throw new Error('pct region not in the URL')
  await page.waitForFunction(() => document.querySelector('.preview-wrap img')?.naturalWidth > 0, null, { timeout: 40000 })
})

await step('studio: drag-crop on the preview produces a pixel region', async () => {
  const region = page.locator('.section', { hasText: 'Region — crop' })
  // Start from `full` so the drag lands on bare image rather than on top of an
  // existing selection, which would move it instead of drawing a new one.
  await region.getByRole('button', { name: 'full', exact: true }).click()
  await page.waitForTimeout(500)
  // The crop preview has no intrinsic height until it loads, so measuring before
  // then reads a box that shifts under the pointer.
  await page.waitForFunction(
    () => {
      const i = document.querySelector('.cropper img')
      return i && i.complete && i.naturalWidth > 0
    },
    null,
    { timeout: 30000 },
  )
  await page.locator('.cropper').scrollIntoViewIfNeeded()
  await page.waitForTimeout(400)
  const box = await page.locator('.cropper').boundingBox()
  if (box.y < 0 || box.y + box.height > 980) throw new Error(`cropper is off-screen at y=${box.y}`)
  await page.mouse.move(box.x + box.width * 0.3, box.y + box.height * 0.3)
  await page.mouse.down()
  await page.mouse.move(box.x + box.width * 0.62, box.y + box.height * 0.68, { steps: 12 })
  await page.mouse.up()
  await page.waitForTimeout(700)
  const url = (await page.locator('.urlbar .url').innerText()).replace(/\s+/g, '')
  const m = /PJEZO\/(\d+),(\d+),(\d+),(\d+)\//.exec(url)
  if (!m) throw new Error(`drag did not yield a pixel region, URL was ${url}`)
  const [, x, y, w, h] = m.map(Number)
  // A drag from 30%/30% to 62%/68% of a 14645x12158 image.
  if (Math.abs(x - 0.30 * 14645) > 500 || Math.abs(y - 0.30 * 12158) > 500) throw new Error(`crop origin wrong: ${x},${y}`)
  if (Math.abs(w - 0.32 * 14645) > 800 || Math.abs(h - 0.38 * 12158) > 800) throw new Error(`crop size wrong: ${w}x${h}`)
  const dims = await page.locator('.cropper .sel .dims').innerText()
  if (!dims.includes('×')) throw new Error(`selection readout missing dimensions: "${dims}"`)

  // The selection dims its surroundings with a 9999px spread shadow. Without
  // clipping on .cropper that veil covered the whole panel and never went away,
  // and the readout collided with the text below the preview.
  const overlay = await page.evaluate(() => {
    const crop = document.querySelector('.cropper')
    const label = document.querySelector('.cropper .sel .dims')
    const cr = crop.getBoundingClientRect()
    const lr = label.getBoundingClientRect()
    return {
      overflow: getComputedStyle(crop).overflow,
      labelContained: lr.top >= cr.top - 1 && lr.bottom <= cr.bottom + 1,
    }
  })
  if (overlay.overflow !== 'hidden') throw new Error(`.cropper must clip its overlay, got overflow=${overlay.overflow}`)
  if (!overlay.labelContained) throw new Error('the selection readout escapes the preview box')
  await page.locator('button', { hasText: 'Clear crop' }).click()
  await page.waitForTimeout(600)
  if (!(await page.locator('.urlbar .url').innerText()).includes('full')) throw new Error('Clear crop did not reset the region')
  await page.waitForFunction(() => document.querySelector('.preview-wrap img')?.naturalWidth > 0, null, { timeout: 40000 })
  await shot('07-studio-crop')
})

await step('studio: presets, quality and format apply', async () => {
  await page.locator('.chip.tag', { hasText: 'Greyscale print' }).click()
  await page.waitForTimeout(600)
  let url = (await page.locator('.urlbar .url').innerText()).replace(/\s+/g, '')
  if (!url.includes('gray.png')) throw new Error(`greyscale preset produced ${url}`)
  await page.locator('.chip.tag', { hasText: 'Square avatar 512' }).click()
  await page.waitForTimeout(600)
  url = (await page.locator('.urlbar .url').innerText()).replace(/\s+/g, '')
  if (!url.includes('square/512,512')) throw new Error(`avatar preset produced ${url}`)
  await page.locator('.chip.tag', { hasText: 'WebP contact sheet' }).click()
  await page.waitForTimeout(600)
  if (!(await page.locator('.urlbar .url').innerText()).includes('webp')) throw new Error('webp preset failed')
})

await step('studio: over-large size is reported as an error, not previewed', async () => {
  await page.locator('.chip.tag', { hasText: 'Full, 1200px' }).click()
  await page.waitForTimeout(400)
  // Type a width past the 42.25 MP ceiling.
  await page
    .locator('.section', { hasText: 'Size — scale' })
    .getByRole('button', { name: 'w,h', exact: true })
    .click()
  await page.waitForTimeout(300)
  const inputs = page.locator('.section', { hasText: 'Size — scale' }).locator('input[type=number]')
  await inputs.nth(0).fill('9000')
  await inputs.nth(1).fill('9000')
  await page.waitForTimeout(700)
  const notes = await page.locator('.urlbar .note.err').allInnerTexts()
  if (!notes.some((n) => /42\.25 MP/.test(n))) throw new Error(`expected a maxArea error, saw ${JSON.stringify(notes)}`)
  if (!(await page.locator('.preview-wrap .empty').isVisible())) throw new Error('preview should be suppressed while invalid')
  await shot('08-studio-error')
})

await step('studio: a service-side failure degrades gracefully', async () => {
  // This exact request is legal per info.json but crashes the service, which
  // makes it a good check that a failed preview is explained rather than broken.
  await go('#/studio/PJEZO')
  await page.waitForSelector('.preview-wrap img', { timeout: 40000 })
  await page.locator('.section.collapsible h3', { hasText: 'Load from a URL' }).click()
  await page.waitForTimeout(300)
  const loader = page.locator('.section', { hasText: 'Load from a URL' })
  await loader.locator('input[type=text]').fill('https://iiif.micr.io/PJEZO/full/1200,/0/gray.webp')
  await loader.locator('button', { hasText: 'Parse URL' }).click()
  await page.waitForSelector('.preview-wrap .empty', { timeout: 30000 })
  const text = await page.locator('.preview-wrap .empty').innerText()
  if (!/refused this request/i.test(text)) throw new Error(`unexpected failure state: ${text}`)
  if (!(await page.locator('button', { hasText: 'Try again' }).isVisible())) throw new Error('no retry offered')
  await shot('08b-studio-upstream-failure')
})

await step('studio: mirroring is disabled because the service refuses it', async () => {
  await go('#/studio/PJEZO')
  await page.waitForSelector('.preview-wrap img', { timeout: 40000 })
  const mirror = page.locator('button', { hasText: 'mirror' })
  if (!(await mirror.isDisabled())) throw new Error('mirror should be disabled for this service')
})

await step('studio: client-side adjustments filter the preview', async () => {
  await page.locator('.chip.tag', { hasText: 'Full, 1200px' }).click()
  await page.waitForTimeout(500)
  await page.locator('.section.collapsible h3', { hasText: 'Client-side adjustments' }).click()
  await page.waitForTimeout(300)
  const sepia = page.locator('.section', { hasText: 'Client-side adjustments' }).locator('input[type=range]').nth(4)
  await sepia.fill('80')
  await page.waitForTimeout(600)
  const filter = await page.locator('.preview-wrap img').evaluate((el) => getComputedStyle(el).filter)
  if (!/sepia/.test(filter)) throw new Error(`expected a sepia filter, got "${filter}"`)
  if (!(await page.locator('.pill.accent', { hasText: 'client filters on' }).isVisible())) {
    throw new Error('client-filter indicator missing')
  }
  if (!(await page.locator('button', { hasText: 'With filters' }).isVisible())) {
    throw new Error('composited download button missing')
  }
  await shot('09-studio-adjust')
})

await step('studio: pasting a IIIF URL decomposes it into the controls', async () => {
  await page.locator('.section.collapsible h3', { hasText: 'Load from a URL' }).click()
  await page.waitForTimeout(300)
  const section = page.locator('.section', { hasText: 'Load from a URL' })
  await section.locator('input[type=text]').fill('https://iiif.micr.io/PJEZO/pct:41,44,14,13/^800,/90/gray.png')
  await section.locator('button', { hasText: 'Parse URL' }).click()
  await page.waitForTimeout(700)
  const url = (await page.locator('.urlbar .url').innerText()).replace(/\s+/g, '')
  if (url !== 'https://iiif.micr.io/PJEZO/pct:41,44,14,13/^800,/90/gray.png') throw new Error(`round-trip gave ${url}`)
})

// --------------------------------------------------------------- lightbox
await step('lightbox: starring on the grid persists to the lightbox view', async () => {
  await go('#/search?creator=Johannes+Vermeer&imageAvailable=true')
  await page.waitForSelector('.card .meta .t', { timeout: 45000 })
  const cards = page.locator('.card')
  const n = Math.min(3, await cards.count())
  for (let i = 0; i < n; i++) {
    await cards.nth(i).scrollIntoViewIfNeeded()
    await cards.nth(i).hover()
    await cards.nth(i).locator('.star').click()
    await page.waitForTimeout(250)
  }
  // The badge lives in the nav, fed by the same store the grid writes to — this
  // is what caught the per-component-state bug.
  await page.waitForSelector('.nav .count', { timeout: 10000 })
  const badge = await page.locator('.nav .count').innerText()
  if (Number(badge) < n) throw new Error(`badge says ${badge}, expected at least ${n}`)
  const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('rijks.lightbox.v1') ?? '[]').length)
  if (stored < n) throw new Error(`localStorage holds ${stored}, expected ${n}`)
  await page.locator('.nav button', { hasText: 'Lightbox' }).click()
  await page.waitForSelector('.contact-sheet figure', { timeout: 20000 })
  const figures = await page.locator('.contact-sheet figure').count()
  if (figures < n) throw new Error(`lightbox shows ${figures} of ${n} saved`)
  // Titles rendering is not enough — the saved iiifId has to still resolve.
  await page.waitForFunction(
    (want) => [...document.querySelectorAll('.contact-sheet img')].filter((i) => i.naturalWidth > 0).length >= want,
    n,
    { timeout: 40000 },
  )
  await shot('10-lightbox')
})

await step('lightbox: exports are wired up', async () => {
  for (const label of ['JSON', 'CSV', 'Contact sheet', 'IIIF Collection']) {
    const btn = page.locator('.toolbar button', { hasText: new RegExp(`^${label}$`) })
    if (!(await btn.isVisible()) || (await btn.isDisabled())) throw new Error(`${label} export unavailable`)
  }
  const [download] = await Promise.all([
    page.waitForEvent('download', { timeout: 15000 }),
    page.locator('.toolbar button', { hasText: /^IIIF Collection$/ }).click(),
  ])
  if (!/collection\.json$/.test(download.suggestedFilename())) throw new Error(`unexpected filename ${download.suggestedFilename()}`)
})

await step('studio: batch apply reuses one crop across the lightbox', async () => {
  await go('#/studio/PJEZO')
  await page.waitForSelector('.preview-wrap img', { timeout: 40000 })
  await page.locator('.section.collapsible h3', { hasText: 'Batch apply' }).click()
  await page.waitForTimeout(400)
  const section = page.locator('.section', { hasText: 'Batch apply' })
  await section.locator('.contact-sheet img').first().waitFor({ timeout: 30000 })
  const text = await section.innerText()
  if (!/Export \d+ URLs/.test(text)) throw new Error('batch export button missing')
  await shot('11-batch')
})

// --------------------------------------------------------------- data views
await step('harvest: OAI-PMH Identify and ListSets return parsed data', async () => {
  await go('#/oai')
  await page.waitForSelector('.dl dd', { timeout: 60000 })
  const identify = await page.locator('.content').innerText()
  if (!identify.includes('Rijksmuseum OAI-PMH API')) throw new Error('Identify did not render')
  await page.locator('.sidebar button', { hasText: 'ListSets' }).click()
  await page.locator('.sidebar button', { hasText: 'Send request' }).click()
  await page.waitForSelector('table.tbl tbody tr', { timeout: 40000 })
  const rows = await page.locator('table.tbl tbody tr').count()
  if (rows < 10) throw new Error(`ListSets returned only ${rows} rows`)
  await shot('12-oai-sets')
})

await step('harvest: ListRecords pages with a resumptionToken', async () => {
  await page.locator('.sidebar button', { hasText: 'ListRecords' }).click()
  await page.locator('.sidebar button', { hasText: 'Send request' }).click()
  await page.waitForSelector('table.tbl tbody tr', { timeout: 60000 })
  const first = await page.locator('table.tbl tbody tr').first().innerText()
  const next = page.locator('.sidebar button', { hasText: 'Fetch next page' })
  if (!(await next.isVisible())) throw new Error('no resumptionToken surfaced for ListRecords')
  await next.click()
  await page.waitForTimeout(4000)
  const second = await page.locator('table.tbl tbody tr').first().innerText()
  if (first === second) throw new Error('resumptionToken paging returned the same first row')
  await shot('13-oai-records')
})

await step('harvest: XML and JSON views both render', async () => {
  await page.locator('.toolbar .seg button', { hasText: 'XML' }).click()
  await page.waitForSelector('pre.code', { timeout: 20000 })
  if (!(await page.locator('pre.code').innerText()).includes('OAI-PMH')) throw new Error('XML view empty')
  await page.locator('.toolbar .seg button', { hasText: 'JSON' }).click()
  await page.waitForTimeout(600)
  if (!(await page.locator('pre.code').innerText()).includes('"OAI-PMH"')) throw new Error('JSON view empty')
})

await step('activity: change discovery feed renders and pages', async () => {
  await go('#/changes')
  await page.waitForSelector('table.tbl tbody tr', { timeout: 40000 })
  const rows = await page.locator('table.tbl tbody tr').count()
  if (rows < 5) throw new Error(`only ${rows} activity rows`)
  const firstWhen = await page.locator('table.tbl tbody tr td').first().innerText()
  await page.locator('.toolbar button', { hasText: 'Older' }).click()
  await page.waitForTimeout(3500)
  const laterWhen = await page.locator('table.tbl tbody tr td').first().innerText()
  if (firstWhen === laterWhen) throw new Error('paging older did not change the feed')
  await page.locator('.toolbar button', { hasText: 'Newest' }).click()
  await page.waitForTimeout(2500)

  // The stream is often entirely bibliographic records, which have no dc profile
  // and therefore no thumbnail; the button is disabled in that case rather than
  // resolving nothing.
  const resolve = page.locator('.toolbar button', { hasText: 'Resolve thumbnails' })
  if (await resolve.isEnabled()) {
    await resolve.click()
    await page.waitForTimeout(4000)
  }
  const kinds = await page.locator('table.tbl tbody .pill.kind').allInnerTexts()
  if (!kinds.length) throw new Error('no record-kind classification rendered')
  if (!kinds.every((k) => ['library', 'object', 'other'].includes(k.trim()))) {
    throw new Error(`unexpected record kinds: ${JSON.stringify([...new Set(kinds)])}`)
  }
  await shot('14-activity')
})

await step('vocabulary: concept navigation and search hand-off', async () => {
  await go('#/vocab/2208')
  await page.waitForSelector('h1', { timeout: 60000 })
  const text = await page.locator('.scroll').innerText()
  if (!/painting/i.test(text)) throw new Error('concept label missing')
  if (!/narrower/i.test(text)) throw new Error('narrower relations missing')
  await page.locator('.chip.tag', { hasText: 'panel painting' }).click()
  await page.waitForTimeout(2500)
  if (!/panel painting/i.test(await page.locator('h1').innerText())) throw new Error('navigating to a narrower term failed')
  await shot('15-vocab')
})

await step('vocabulary: actor profile resolves with authority links', async () => {
  await go('#/actor/2103429')
  await page.waitForSelector('h1', { timeout: 60000 })
  const text = await page.locator('.scroll').innerText()
  for (const needle of ['Rembrandt', '1606', '1669', 'Wikidata']) {
    if (!text.includes(needle)) throw new Error(`actor page missing "${needle}"`)
  }
  await page.locator('button', { hasText: 'Objects created by this actor' }).click()
  await page.waitForSelector('.card .meta .t', { timeout: 45000 })
  if (!page.url().includes('creator=')) throw new Error('actor hand-off did not build a creator search')
  await shot('16-actor')
})

await step('api reference: capability map renders with live cache stats', async () => {
  await go('#/about')
  await page.waitForSelector('.pill', { timeout: 20000 })
  const text = await page.locator('.scroll').innerText().then((t) => t.toLowerCase())
  for (const needle of ['Search API', 'IIIF Image API 3.0', 'OAI-PMH', 'Change Discovery', 'cache entries']) {
    if (!text.includes(needle.toLowerCase())) throw new Error(`capability map missing "${needle}"`)
  }
  await shot('17-about')
})

await step('routing: an unknown hash shows a not-found view', async () => {
  await go('#/nonsense')
  await page.waitForSelector('.empty h2', { timeout: 15000 })
  if (!(await page.locator('.empty').innerText()).includes('Nothing here')) throw new Error('no not-found view')
})

await step('resilience: a bad object id fails gracefully', async () => {
  await go('#/object/99999999999')
  await page.waitForSelector('.empty h2', { timeout: 40000 })
  const text = await page.locator('.empty').innerText()
  if (!/No record for/i.test(text)) throw new Error(`unexpected error view: ${text}`)
})

await step('resilience: a non-object identifier is classified, not shown as an error', async () => {
  // 2103429 is Rembrandt the actor: it resolves, but has no dc profile.
  await go('#/object/2103429')
  await page.waitForSelector('.empty h2', { timeout: 40000 })
  const text = await page.locator('.empty').innerText()
  if (!/Not a collection object/i.test(text)) throw new Error(`expected the not-an-object state, got: ${text}`)
  if (!/la-framed/.test(text)) throw new Error('the state should name the profiles that are available')
  await page.locator('button', { hasText: 'actor explorer' }).click()
  await page.waitForSelector('h1', { timeout: 30000 })
  if (!/Rembrandt/i.test(await page.locator('h1').innerText())) throw new Error('hand-off to the actor explorer failed')
})

await browser.close()

console.log(`\n${steps.filter((s) => s.ok).length}/${steps.length} steps passed`)
if (problems.length) {
  console.log(`\n${problems.length} app problem(s):`)
  for (const p of [...new Set(problems)].slice(0, 20)) console.log(`  - ${p}`)
}
if (upstream.length) {
  console.log(`\n${upstream.length} upstream service failure(s) (not app faults):`)
  for (const u of [...new Set(upstream)].slice(0, 10)) console.log(`  - ${u}`)
}
console.log(`Screenshots in ./${shots}/`)
process.exit(failures ? 1 : 0)
