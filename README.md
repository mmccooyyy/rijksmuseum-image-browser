# Rijksmuseum Image Browser

A local web app for searching, browsing, deep-zooming and transforming the Rijksmuseum's open
collection — around **735,000 objects with images** — built directly on the public data services at
[data.rijksmuseum.nl](https://data.rijksmuseum.nl/tutorials/). **No API key is required for any of it.**

```bash
npm install
npm run dev          # http://localhost:5173
```

That is the whole setup. For a production build:

```bash
npm run build && npm start
```

---

## Hosting it on GitHub Pages

The app runs in two interchangeable modes, so it works both locally with a server
and on a purely static host:

| | `proxy` (default) | `direct` (GitHub Pages) |
|---|---|---|
| Reaches the APIs via | local Node middleware at `/api` | the browser, straight to `data.rijksmuseum.nl` and `iiif.micr.io` |
| Caching | shared across reloads and visitors | per browser tab |
| Used by | `npm run dev`, `npm start` | `npm run build:static`, CI deploy |

Static hosting is possible because every Rijksmuseum endpoint answers real GETs
with `access-control-allow-origin: *` and needs no API key, so the browser can
call them itself. The proxy's three jobs — caching, bounded fan-out when
resolving 100 identifiers per search page, and OAI-PMH XML→JSON — all move into
the page, because `src/lib/rijks.mjs` is deliberately isomorphic and is the
*same* file the server uses. Only the transport differs; no component knows which
mode it is in.

Because routing is hash-based (`#/object/200107928`), Pages needs no `404.html`
SPA-fallback trick — deep links resolve against `index.html` for free.

**To enable it:** in the repository, go to **Settings → Pages → Source: GitHub
Actions**. The workflow in `.github/workflows/deploy.yml` then typechecks, runs
the unit tests, builds with `VITE_API_MODE=direct` and `VITE_BASE=/<repo>/`, and
publishes on every push to `main`. Free for public repositories.

To check the static build locally before pushing:

```bash
npm run preview:static      # http://localhost:5175/rijksmuseum-image-browser/
```

The API tab shows which mode the running build is in.

**Trade-off worth knowing:** without the shared server cache, each visitor's
browser resolves records itself, so the first search page is a little slower than
it is locally. The concurrency cap and in-tab caching still apply, so it remains
a well-behaved client of a free public API.

---

## What it does

### Browse — the Search API, fully exposed

Every one of the Search API's eleven parameters gets a control: `creator`, `type`, `material`,
`technique`, `title`, `description`, `creationDate`, `aboutActor`, `objectNumber`, `memberOfSetId`
and `imageAvailable`.

- **Repeatable parameters** (creator, type, material, technique, aboutActor, memberOfSetId) use chip
  inputs, because the API **ANDs** repeated values — two creators means an object credited to both,
  which is usually zero results. The UI says so, and the empty state reminds you.
- **Wildcards** (`*`, `?`) are supported on `objectNumber` and `creationDate` only, and those two
  fields are labelled accordingly. `SK-A-1*`, `16??`.
- **`memberOfSetId` takes opaque numeric ids.** The only published list of them is OAI-PMH's
  `ListSets`, so the app harvests all ~2,000 sets (following resumptionTokens, cached server-side for
  12h) and offers them as a searchable picker.
- **Paging** uses the API's forward-only `pageToken`, 100 results per page. The app keeps a token
  trail so *Prev* works too, and the page number reflects the page **on screen** rather than the one
  being fetched.
- **Masonry / grid / list** layouts, a card-size slider, and client-side sorting by title, date or
  creator over the resolved page.
- **Facets** — creator, object type, material, depicted subject, and a decade histogram — are computed
  from the page's resolved records, since the API returns no aggregations. They are labelled as local
  counts, and clicking one adds a real filter and re-queries.
- Export the page as CSV, save it to the lightbox, or copy the exact upstream API URL.

Search returns bare identifiers, so each record needs its own resolver request. The first 24 arrive
with the search itself; the rest stream in continuously until the page is complete.

### Object — every profile the resolver publishes

- **Deep zoom** via OpenSeadragon driven off `info.json`, so tile sizes and scale factors come from
  the service description. A 14,645 × 12,158 scan of *The Night Watch* is navigable without
  downloading it.
- **Overview** — bilingual titles, alternative titles, description, dimensions, credit line, current
  location, materials, sets, rights. Creators carry birth/death dates and places, occupations, and
  `sameAs` links out to Wikidata, RKD, VIAF and Getty ULAN.
- **Iconography** — subject terms split into persons depicted and
  [Iconclass](https://iconclass.org/) notations with their codes.
- **Provenance** — the full ownership narrative where published.
- **Related** — `dcterms:relation` and `dcterms:isReferencedBy` resolved into real thumbnails and
  bibliographic titles.
- **Image** — dimensions, compliance level, formats, qualities, tile size, `maxArea`, the advertised
  `extraFeatures`, quick downloads, and the manifest URL ready to paste into Mirador.
- **Raw data** — the same record in every profile the resolver offers (`dc`, `edm-framed`,
  `la-framed`, `edm`, `oai_dc`, `la`), syntax-highlighted and copyable. Which profiles exist is
  *discovered*, by requesting an unknown one and letting the resolver enumerate its own capabilities.

### Transform studio — the IIIF Image API as a control panel

The URL grammar is `{id}/{region}/{size}/{rotation}/{quality}.{format}`, and each segment is a
control, colour-coded in a live URL preview.

- **Region** — `full`, `square`, pixel `x,y,w,h`, or `pct:`, with **drag-to-crop directly on the
  preview** (drag to draw, drag inside to move, corners to resize, optional locked aspect ratio).
  Coordinates stay in sync with the numeric fields, and switching between px and pct is lossless.
- **Size** — `max`, `w,`, `,h`, `w,h`, `!w,h` (confined), `pct:n`, plus the `^` upscaling prefix.
- **Rotation** — 0/90/180/270, with arbitrary angles offered only if the image advertises
  `rotationArbitrary`.
- **Quality and format** — read from `info.json`, not hard-coded.
- **Client-side adjustments** — brightness, contrast, saturation, hue, sepia, greyscale, invert, blur
  and opacity, layered on top of the IIIF result. These go beyond what the Image API offers, and the
  "With filters" download rasterises them into the pixels.
- **Validation** against the live `info.json`: unsupported region/size forms, upscaling without `^`,
  aspect distortion from exact `w,h`, output past the service's area ceiling, and qualities or
  formats the image does not offer. Errors suppress the preview rather than firing a request that
  will fail.
- **Presets**, an **inverse parser** (paste any IIIF URL to decompose it back into the controls), and
  **batch apply** — reuse one crop across every image in the lightbox, exported as a URL list or a
  curl script. Pixel regions are converted to percentages first so they stay meaningful on
  differently sized scans.
- Copy the URL, an `<img>` tag, or a curl command.

### Lightbox

Star objects anywhere in the app; they persist in `localStorage` and sync across tabs. Export as
JSON, CSV, a standalone HTML contact sheet, or a **IIIF Presentation 3.0 Collection** that opens in
Mirador or Universal Viewer.

### Harvest — OAI-PMH

All six verbs (`Identify`, `ListMetadataFormats`, `ListSets`, `ListIdentifiers`, `ListRecords`,
`GetRecord`) with selective harvesting by set and `from`/`until`, resumptionToken paging, and parsed,
raw-XML and JSON views. This is the only interface that supports incremental synchronisation, and the
only published source of the set ids the search sidebar reuses.

### Activity — IIIF Change Discovery

A newest-first feed of every create, update and delete. Each record emits one event per
serialisation, so rows are collapsed per object with the underlying event count shown, and thumbnails
can be resolved on demand. The root collection advertises only `last`, so the stream is walked
backwards through `prev`.

### Vocabulary explorer

Concepts resolve as SKOS and actors as Linked Art. Navigate broader / narrower / related terms, see
name variants and biographical notes, follow authority links, and hand any term straight back into a
search as a type, material or technique.

### API reference

A live capability map of every endpoint, what this app does with it, and the quirks worth knowing —
with running cache statistics.

---

## What I learned probing the APIs

Several of these are not in the documentation and shaped the implementation:

- **`maxArea` in `info.json` is wrong.** Every image advertises `maxArea: 17550000` (17.55 MP), but
  the service serves well past it and instead rejects output above **42.25 MP** (6500 × 6500) with
  `"The output would be N MP, but the maximum is 42.25"`. The studio treats the advertised figure as
  advisory and the real ceiling as the hard error.
- **`size=max` is clamped, not rejected.** `full/max` on a 178 MP source returns 7133 × 5922, so it is
  exempt from the area check.
- **Mirroring is unimplemented.** `mirroring` is absent from `extraFeatures` and any `!` rotation
  prefix returns `400 "No rotation specified"` — so the control is disabled rather than merely warned
  about.
- **The service has size-dependent faults.** `full/1200,/0/gray.webp` returns
  `400 "RuntimeError: memory access out of bounds"`, while 800, 1000 and 1100 px all succeed. No
  amount of `info.json` inspection predicts this, so a failed preview is explained with a retry
  rather than left as a broken image.
- **Unknown `_profile` values are a feature, but the status code hides it.** Requesting a profile that
  does not exist makes the resolver return its own capability list — with HTTP **406**, not 200. Treat
  406 as an error and you throw away the only clean way to tell an object from an actor from a concept.
  This app allows 406 explicitly for those requests.
- **Unknown identifiers do not 404 consistently.** Non-object ids resolve to a profile list, so the
  object view detects that and offers the vocabulary or actor explorer instead.
- **`dc` is often Dutch-only.** *The Night Watch* has just `"De Nachtwacht"` in `dc`; `edm-framed`
  carries both languages plus provenance, Iconclass notations, related objects and credit lines —
  which is why the detail view merges the two.
- **EDM coordinates are transposed.** Amsterdam comes back as `lat 4.916667 / long 52.35`, the wrong
  way round for WGS84. They are shown verbatim and labelled as published, not plotted on a map.
- **The Search API has no facets, no sort and no page size.** Anything resembling those in this app is
  computed client-side over the loaded page, and labelled as such.

---

## How it is put together

```
src/lib/
  rijks.mjs      Rijksmuseum client, shared by the Node proxy and the browser: search,
                 resolver, IIIF, OAI-PMH, change discovery, response caching, request
                 coalescing, retries, bounded fan-out, and the JSON-LD flattening the
                 `dc`/`edm-framed` shapes need. Plain .mjs with JSDoc so both runtimes
                 import it with no build step.
  api.ts         the proxy and direct backends behind one `Api` interface
  iiif.ts        IIIF Image API 3.0 URL builder, parser, geometry and validator
  iiif.test.ts   unit tests, with expectations pinned to live-measured service behaviour
  route.ts       hash routing; every view is linkable
  store.ts       localStorage-backed stores shared via useSyncExternalStore
server/
  api.mjs        the /api surface, as plain connect middleware over src/lib/rijks.mjs
  index.mjs      production server (serves dist/ + the same middleware)
src/components/  one file per view, plus Cropper, DeepZoom and shared UI primitives
scripts/smoke.mjs  end-to-end Playwright test over all views against the real APIs
.github/workflows/deploy.yml  builds the static variant and publishes to Pages
```

**Why there is a local proxy at all,** given that CORS is open everywhere: response caching that
survives reloads and is shared between visitors, bounded concurrency when resolving 100 identifiers
per search page, and XML→JSON conversion for OAI-PMH. Images always load straight from the CDN.

The `/api` middleware is a plain connect handler, so the *same* function is mounted into the Vite dev
server (via a small plugin in `vite.config.ts`) and into Express for `npm start`. In the static build
the ternary selecting the backend folds at compile time, so the proxy code is tree-shaken out of the
bundle entirely.

## Tests

```bash
npm test             # IIIF builder/validator unit tests (node --test)
npm run typecheck
npm run smoke                                              # against `npm run dev` on :5173
npm run smoke -- http://localhost:5175/rijksmuseum-image-browser   # against the static build
```

The suite is transport-agnostic, so it is run against both modes — the static build has to pass the
same 29 scenarios as the proxied one.

`npm run smoke` drives 29 scenarios through a real browser against the live APIs: search, facet
refinement, layouts, paging both directions, deep zoom (asserted on **painted canvas pixels**, since
counting tile requests is defeated by the browser's memory cache), every object tab, every metadata
profile, the studio's region/size/preset/validation/adjustment/parse paths, graceful handling of the
service's own failures, lightbox persistence and exports, all OAI-PMH verbs with resumptionToken
paging, the change feed, the vocabulary explorer, and error states. It distinguishes app faults from
upstream image-service faults and reports them separately.

Bugs this suite caught during development, all since fixed: `useLightbox` creating independent state
per component so the nav badge never updated; OpenSeadragon overwriting its container's `position`
and collapsing the viewer to zero height; a debounced preview requesting a stale invalid URL;
`setState` called inside a state updater in the cropper; `new URL().pathname` percent-encoding `^` and
breaking upscale parsing; and a pager that showed the requested page number over the previous page's
contents.

## Notes

Images are served by the Rijksmuseum's IIIF endpoint and much of the collection is Public Domain Mark
1.0, but rights vary per object — each record shows its own rights statement. Check it before reusing
an image.
