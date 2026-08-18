/**
 * Rijksmuseum data services client — shared by the Node proxy and the browser.
 *
 * This module is deliberately isomorphic: it uses only fetch, AbortController,
 * Map and timers, so the exact same caching, request-coalescing, retry and
 * JSON-LD-flattening logic runs server-side behind /api during local
 * development and directly in the page for the static GitHub Pages build.
 *
 * Endpoints used (all public, no API key — see https://data.rijksmuseum.nl/docs/):
 *   Search API        GET https://data.rijksmuseum.nl/search/collection
 *   LOD resolver      GET https://id.rijksmuseum.nl/{id}?_profile={token}
 *   IIIF Image API    GET https://iiif.micr.io/{iiifId}/info.json | /manifest | /{region}/{size}/{rot}/{q}.{fmt}
 *   OAI-PMH           GET https://data.rijksmuseum.nl/oai?verb=...
 *   Change Discovery  GET https://data.rijksmuseum.nl/cd/collection.json
 */
import { XMLParser } from 'fast-xml-parser'

export const SEARCH_URL = 'https://data.rijksmuseum.nl/search/collection'
export const ID_BASE = 'https://id.rijksmuseum.nl'
export const IIIF_BASE = 'https://iiif.micr.io'
export const OAI_URL = 'https://data.rijksmuseum.nl/oai'
export const CD_ROOT = 'https://data.rijksmuseum.nl/cd/collection.json'

const UA = 'rijksmuseum-image-browser/1.0'
const IS_NODE = typeof process !== 'undefined' && Boolean(process.versions?.node)

/** Parameters the Search API accepts. Ones marked repeatable may appear many times. */
export const SEARCH_PARAMS = [
  { name: 'creator', repeatable: true },
  { name: 'type', repeatable: true },
  { name: 'material', repeatable: true },
  { name: 'technique', repeatable: true },
  { name: 'title', repeatable: false },
  { name: 'description', repeatable: false },
  { name: 'creationDate', repeatable: false, wildcards: true },
  { name: 'aboutActor', repeatable: true },
  { name: 'objectNumber', repeatable: false, wildcards: true },
  { name: 'memberOfSetId', repeatable: true },
  { name: 'imageAvailable', repeatable: false },
  { name: 'pageToken', repeatable: false },
]

/** Metadata profiles the resolver exposes, per resource kind. */
export const PROFILES = {
  object: ['dc', 'edm-framed', 'la-framed', 'edm', 'oai_dc', 'la'],
  actor: ['la-framed', 'la'],
  concept: ['skos-framed', 'la-framed', 'skos', 'la'],
}

// ---------------------------------------------------------------------------
// Caching + fetch plumbing
// ---------------------------------------------------------------------------

const TTL = {
  search: 5 * 60_000,
  object: 60 * 60_000,
  iiif: 24 * 60 * 60_000,
  sets: 12 * 60 * 60_000,
  changes: 60_000,
}

const cache = new Map() // key -> { value, expires }
let cacheHits = 0
let cacheMisses = 0
let upstreamCalls = 0

function cacheGet(key) {
  const hit = cache.get(key)
  if (!hit) return undefined
  if (hit.expires < Date.now()) {
    cache.delete(key)
    return undefined
  }
  cacheHits++
  // refresh LRU position
  cache.delete(key)
  cache.set(key, hit)
  return hit.value
}

function cacheSet(key, value, ttl) {
  cache.set(key, { value, expires: Date.now() + ttl })
  // Bound memory: the resolver records are small (1–5 KB) but a long browse
  // session can touch tens of thousands of them.
  while (cache.size > 8000) cache.delete(cache.keys().next().value)
}

export function cacheStats() {
  return { entries: cache.size, hits: cacheHits, misses: cacheMisses, upstreamCalls }
}

export function clearCache() {
  cache.clear()
  cacheHits = cacheMisses = upstreamCalls = 0
}

const inflight = new Map()

/**
 * Fetch with caching, request coalescing, retry-on-429/5xx and a timeout.
 *
 * `allow` lists statuses whose body should be returned rather than thrown. The
 * resolver answers 406 for an unsupported profile but puts its capability list
 * in the body, so that response is data, not an error.
 */
async function get(url, { ttl = TTL.object, accept = 'application/json', parse = 'json', allow = [] } = {}) {
  const key = `${parse}:${accept}:${allow.join('|')}:${url}`
  const cached = cacheGet(key)
  if (cached !== undefined) return cached
  if (inflight.has(key)) return inflight.get(key)

  const task = (async () => {
    let lastErr
    for (let attempt = 0; attempt < 3; attempt++) {
      const ctrl = new AbortController()
      const timer = setTimeout(() => ctrl.abort(), 20_000)
      try {
        upstreamCalls++
        const res = await fetch(url, {
          // User-Agent is a forbidden header in browsers, so it is only sent
          // when this module runs under Node.
          headers: IS_NODE ? { Accept: accept, 'User-Agent': UA } : { Accept: accept },
          signal: ctrl.signal,
          redirect: 'follow',
        })
        if (res.status === 429 || res.status >= 500) throw new HttpError(res.status, `upstream ${res.status}`, url)
        if (!res.ok && !allow.includes(res.status)) throw new HttpError(res.status, `upstream ${res.status} for ${url}`, url)
        const value = parse === 'json' ? await res.json() : await res.text()
        cacheMisses++
        cacheSet(key, value, ttl)
        return value
      } catch (err) {
        lastErr = err
        if (err instanceof HttpError && err.status < 500 && err.status !== 429) throw err
        await new Promise((r) => setTimeout(r, 250 * 2 ** attempt))
      } finally {
        clearTimeout(timer)
      }
    }
    throw lastErr
  })().finally(() => inflight.delete(key))

  inflight.set(key, task)
  return task
}

export class HttpError extends Error {
  constructor(status, message, url) {
    super(message)
    this.status = status
    this.url = url
  }
}

/** Run `worker` over `items` with bounded concurrency, preserving order. */
async function mapLimit(items, limit, worker) {
  const out = new Array(items.length)
  let cursor = 0
  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (true) {
      const i = cursor++
      if (i >= items.length) return
      out[i] = await worker(items[i], i)
    }
  })
  await Promise.all(runners)
  return out
}

// ---------------------------------------------------------------------------
// JSON-LD literal helpers
//
// The `dc` profile emits values that are, unpredictably, scalars / arrays /
// language-tagged objects / node references. These flatten all of those shapes.
// ---------------------------------------------------------------------------

const asArray = (v) => (v == null ? [] : Array.isArray(v) ? v : [v])

/** Pick a plain string out of a literal, preferring `lang` then English then anything. */
export function literal(value, lang = 'en') {
  for (const v of asArray(value)) {
    if (typeof v === 'string') return v
    if (v && typeof v === 'object') {
      if (typeof v['@value'] === 'string') {
        // handled by the language pass below
      } else if (v.title != null) return literal(v.title, lang)
    }
  }
  const tagged = asArray(value).filter((v) => v && typeof v === 'object' && typeof v['@value'] === 'string')
  if (tagged.length) {
    return (
      tagged.find((v) => v['@language'] === lang)?.['@value'] ??
      tagged.find((v) => v['@language'] === 'en')?.['@value'] ??
      tagged[0]['@value']
    )
  }
  return undefined
}

/** Flatten a dc node reference (or list of them) to `{id, label, labels}` terms. */
function terms(value) {
  return asArray(value)
    .map((v) => {
      if (typeof v === 'string') return { id: undefined, label: v, labels: {} }
      if (!v || typeof v !== 'object') return null
      const labels = {}
      for (const t of asArray(v.title)) {
        if (t && typeof t === 'object' && t['@value']) labels[t['@language'] ?? 'und'] = t['@value']
        else if (typeof t === 'string') labels.und = t
      }
      const label = literal(v.title) ?? labels.en ?? labels.nl ?? labels.und
      const id = v['@id'] ?? v.id
      return { id, label, labels, localId: id ? localId(id) : undefined }
    })
    .filter((t) => t && (t.label || t.id))
}

/** `https://id.rijksmuseum.nl/200107928` -> `200107928` */
export function localId(uri) {
  return String(uri).replace(/[#?].*$/, '').split('/').filter(Boolean).pop()
}

/** `https://iiif.micr.io/PJEZO/full/max/0/default.jpg` -> `PJEZO` */
export function iiifIdFromUrl(url) {
  const m = /iiif\.micr\.io\/([^/?#]+)/.exec(String(url ?? ''))
  return m ? m[1] : undefined
}

// ---------------------------------------------------------------------------
// Search API
// ---------------------------------------------------------------------------

/**
 * @param {URLSearchParams} params caller-supplied search params (already validated)
 * @returns {{
 *   requestUrl: string,
 *   total: number,
 *   ids: string[],
 *   uris: string[],
 *   nextToken: string|null,
 *   prevToken: string|null,
 *   nextUrl: string|null,
 *   raw: unknown,
 * }}
 */
export async function search(params) {
  const url = `${SEARCH_URL}?${params.toString()}`
  const body = await get(url, { ttl: TTL.search })
  const tokenOf = (link) => {
    if (!link?.id) return null
    try {
      return new URL(link.id).searchParams.get('pageToken')
    } catch {
      return null
    }
  }
  return {
    requestUrl: url,
    total: body?.partOf?.totalItems ?? body?.orderedItems?.length ?? 0,
    ids: asArray(body?.orderedItems).map((i) => localId(i.id)),
    uris: asArray(body?.orderedItems).map((i) => i.id),
    nextToken: tokenOf(body?.next),
    prevToken: tokenOf(body?.prev),
    nextUrl: body?.next?.id ?? null,
    raw: body,
  }
}

// ---------------------------------------------------------------------------
// Linked Data resolver
// ---------------------------------------------------------------------------

/** Raw profile passthrough. Returns `{ body, contentType }`. */
export async function resolveProfile(id, profile) {
  const url = `${ID_BASE}/${encodeURIComponent(id)}?_profile=${encodeURIComponent(profile)}`
  const isJson = /framed$/.test(profile) || profile === 'dc'
  const body = await get(url, {
    ttl: TTL.object,
    accept: isJson ? 'application/ld+json' : '*/*',
    parse: 'text',
    allow: [406],
  })
  return { body, url, contentType: isJson ? 'application/ld+json' : profile === 'oai_dc' || profile === 'edm' ? 'application/xml' : 'application/n-triples' }
}

/**
 * Ask the resolver which profiles a resource supports. Requesting an unknown
 * profile makes the resolver answer with its own capability list — the only way
 * to tell an object from an actor from a concept without guessing.
 */
export async function availableProfiles(id) {
  const url = `${ID_BASE}/${encodeURIComponent(id)}?_profile=__unsupported__`
  try {
    // The resolver replies 406 and describes what it *can* serve.
    const body = await get(url, { ttl: TTL.object, allow: [406] })
    if (Array.isArray(body?.profiles)) return body.profiles.map((p) => ({ token: p.token, uri: p.uri, mediaTypes: p.media_types }))
  } catch {
    /* fall through */
  }
  return []
}

/** Compact object record built from the `dc` profile — what the grid renders. */
export async function objectRecord(id) {
  const url = `${ID_BASE}/${encodeURIComponent(id)}?_profile=dc`
  let d
  try {
    d = await get(url, { ttl: TTL.object, accept: 'application/ld+json', allow: [406] })
  } catch (err) {
    return { id, error: err instanceof HttpError ? `HTTP ${err.status}` : 'fetch failed' }
  }
  // The resolver answers a profile-list document when `dc` is unsupported
  // (actors, concepts, sets), which we surface rather than render as an object.
  if (d?.profiles && !d.title) {
    return { id, unsupported: true, profiles: d.profiles.map((p) => p.token) }
  }

  const images = asArray(d.relation)
    .map((r) => (typeof r === 'string' ? r : r?.['@id']))
    .filter((u) => u && /iiif\.micr\.io/.test(u))
  const iiifIds = [...new Set(images.map(iiifIdFromUrl).filter(Boolean))]

  return {
    id,
    uri: d['@id'] ?? `${ID_BASE}/${id}`,
    objectNumber: literal(d.identifier),
    title: literal(d.title) ?? '(untitled)',
    description: literal(d.description),
    date: literal(d.date),
    creators: terms(d.creator),
    types: terms(d.type),
    materials: terms(d.format),
    subjects: terms(d.subject),
    places: terms(d.coverage),
    publishers: terms(d.publisher),
    sets: asArray(d.isPartOf).map((s) => (typeof s === 'string' ? s : s?.['@id'])).filter(Boolean).map(localId),
    rights: asArray(d.rights).map((r) => (typeof r === 'string' ? r : r?.['@id'])).filter(Boolean)[0],
    iiifIds,
    iiifId: iiifIds[0],
    imageUrl: images[0],
  }
}

/** Resolve many object records with bounded concurrency. */
export async function objectRecords(ids) {
  return mapLimit(ids, 12, (id) => objectRecord(id))
}

/**
 * Rich detail view: the `dc` record plus everything only `edm-framed` carries
 * (bilingual labels, credit line, artist dates/places, sameAs authority links,
 * physical dimensions, the rijksmuseum.nl landing page).
 */
export async function objectDetail(id) {
  const [record, edm] = await Promise.all([
    objectRecord(id),
    get(`${ID_BASE}/${encodeURIComponent(id)}?_profile=edm-framed`, {
      ttl: TTL.object,
      accept: 'application/ld+json',
    }).catch(() => null),
  ])
  return { ...record, edm: edm ? summariseEdm(edm) : null }
}

const EDM = {
  prefLabel: 'http://www.w3.org/2004/02/skos/core#prefLabel',
  birth: 'http://rdvocab.info/ElementsGr2/dateOfBirth',
  death: 'http://rdvocab.info/ElementsGr2/dateOfDeath',
  birthPlace: 'http://rdvocab.info/ElementsGr2/placeOfBirth',
  deathPlace: 'http://rdvocab.info/ElementsGr2/placeOfDeath',
  occupation: 'http://rdvocab.info/ElementsGr2/professionOrOccupation',
  creditLine: 'http://id.loc.gov/vocabulary/relators/spn',
  lat: 'http://www.w3.org/2003/01/geo/wgs84_pos#lat',
  long: 'http://www.w3.org/2003/01/geo/wgs84_pos#long',
}

const LANG_KEY = /^(?:[a-z]{2,3}(?:-[A-Za-z0-9]+)*|und|@none)$/

/**
 * Normalise any of the literal shapes edm-framed uses into `{lang: [values]}`:
 *   "x" | ["x"] | {"@language":"en","@value":"x"} | {"en":"x"} | {"en":["x","y"]}
 */
function langMap(value) {
  const out = {}
  const push = (lang, v) => {
    if (v == null || v === '') return
    const key = lang || 'und'
    out[key] ??= []
    if (!out[key].includes(String(v))) out[key].push(String(v))
  }
  const visit = (v) => {
    if (v == null) return
    if (Array.isArray(v)) return v.forEach(visit)
    if (typeof v !== 'object') return push('und', v)
    if (v['@value'] != null) return push(v['@language'], v['@value'])
    // Compacted language map — but only if every key looks like a language tag,
    // otherwise this is a node reference and there is nothing literal to take.
    const keys = Object.keys(v).filter((k) => !k.startsWith('@') && k !== 'id' && k !== 'type')
    if (keys.length && keys.every((k) => LANG_KEY.test(k))) {
      for (const k of keys) for (const item of asArray(v[k])) push(k, typeof item === 'object' ? item['@value'] : item)
    }
  }
  visit(value)
  return Object.keys(out).length ? out : undefined
}

/** Best single string from a langMap, preferring English. */
const pick = (m) => (m ? (m.en ?? m.nl ?? m.und ?? Object.values(m)[0])?.[0] : undefined)

/** All strings from a langMap, English first, de-duplicated. */
function pickAll(m) {
  if (!m) return []
  const ordered = [...(m.en ?? []), ...(m.nl ?? []), ...Object.entries(m).filter(([k]) => k !== 'en' && k !== 'nl').flatMap(([, v]) => v)]
  return [...new Set(ordered)]
}

/** An edm node reference -> `{id, uri, label, labels, notation}`. */
function edmTerm(node) {
  if (node == null) return null
  if (typeof node === 'string') return { uri: node, id: localId(node), label: undefined }
  const labels = langMap(node[EDM.prefLabel])
  return {
    uri: node.id,
    id: node.id ? localId(node.id) : undefined,
    label: pick(labels),
    labels,
    // For iconography subjects this carries the Iconclass notation (e.g. "34B11").
    notation: pick(langMap(node['http://www.w3.org/2004/02/skos/core#altLabel'])),
    broader: node['http://www.w3.org/2004/02/skos/core#broader']
      ? { uri: node['http://www.w3.org/2004/02/skos/core#broader'].id, id: localId(node['http://www.w3.org/2004/02/skos/core#broader'].id) }
      : undefined,
    sameAs: asArray(node.sameAs).map(String),
  }
}

const edmTerms = (v) => asArray(v).map(edmTerm).filter((t) => t && (t.label || t.id))

function summariseEdm(agg) {
  const cho = agg?.aggregatedCHO ?? {}
  const agents = asArray(cho.creator).map((a) => ({
    id: a.id ? localId(a.id) : undefined,
    uri: a.id,
    name: pick(langMap(a[EDM.prefLabel])) ?? pick(langMap(a.notation)),
    birthDate: pick(langMap(a[EDM.birth])),
    deathDate: pick(langMap(a[EDM.death])),
    birthPlace: pick(langMap(a[EDM.birthPlace]?.[EDM.prefLabel])),
    deathPlace: pick(langMap(a[EDM.deathPlace]?.[EDM.prefLabel])),
    occupations: asArray(a[EDM.occupation]).map((o) => pick(langMap(o[EDM.prefLabel]))).filter(Boolean),
    sameAs: asArray(a.sameAs).map(String),
  }))

  const places = asArray(cho.spatial).map((p) => ({
    name: pick(langMap(p?.[EDM.prefLabel])),
    // NB the source data reports these two the other way round from WGS84
    // convention (Amsterdam comes back as lat 4.9 / long 52.35), so they are
    // passed through verbatim and labelled as-published rather than mapped.
    lat: p?.[EDM.lat] != null ? Number(p[EDM.lat]) : undefined,
    long: p?.[EDM.long] != null ? Number(p[EDM.long]) : undefined,
    sameAs: asArray(p?.sameAs).map(String),
  })).filter((p) => p.name)

  return {
    titles: pickAll(langMap(cho.title)),
    titlesByLang: langMap(cho.title),
    alternativeTitles: pickAll(langMap(cho.alternative)),
    descriptions: langMap(cho.description),
    provenance: pickAll(langMap(cho.provenance)),
    creditLine: pick(langMap(cho[EDM.creditLine])),
    created: pick(langMap(cho.created)),
    extent: pick(langMap(cho.extent)),
    edmType: typeof cho.edmType === 'string' ? cho.edmType : undefined,
    objectTypes: edmTerms(cho.dcType),
    medium: edmTerms(cho.medium),
    subjects: edmTerms(cho.subject),
    sets: edmTerms(cho.isPartOf),
    currentLocation: pick(langMap(cho.currentLocation?.[EDM.prefLabel])),
    // Other collection objects linked to this one, and bibliographic records
    // that cite it — both resolvable through the same /api/object endpoint.
    relatedObjectIds: asArray(cho.relation).map((r) => (r?.id ? localId(r.id) : null)).filter(Boolean),
    referencedByIds: asArray(cho.isReferencedBy).map((r) => (r?.id ? localId(r.id) : null)).filter(Boolean),
    agents,
    places,
    landingPage: agg.isShownAt?.id ?? agg.isShownAt,
    fullImage: agg.isShownBy?.id ?? agg.isShownBy,
    rights: agg.edmRights?.id ?? agg.edmRights,
    dataProvider: agg.dataProvider?.id ?? agg.dataProvider,
  }
}

/** Actor (person / group) detail from the Linked Art profile. */
export async function actorDetail(id) {
  const d = await get(`${ID_BASE}/${encodeURIComponent(id)}?_profile=la-framed`, {
    ttl: TTL.object,
    accept: 'application/ld+json',
  })
  const names = asArray(d.identified_by).filter((n) => n.type === 'Name').map((n) => n.content)
  const notes = asArray(d.referred_to_by).map((r) => r.content).filter(Boolean)
  const ts = (ev) => asArray(ev)[0]?.timespan?.begin_of_the_begin?.slice(0, 10)
  return {
    id,
    uri: d.id,
    type: d.type,
    names: [...new Set(names.filter(Boolean))],
    born: ts(d.born),
    died: ts(d.died),
    notes: [...new Set(notes)].slice(0, 12),
    equivalent: asArray(d.equivalent).map((e) => e.id).filter(Boolean),
    raw: d,
  }
}

/** SKOS concept: prefLabels plus the broader/narrower/exactMatch neighbourhood. */
export async function conceptDetail(id) {
  const d = await get(`${ID_BASE}/${encodeURIComponent(id)}?_profile=skos-framed`, {
    ttl: TTL.object,
    accept: 'application/ld+json',
  })
  const rel = (key, longKey) =>
    asArray(d[key] ?? d[longKey]).map((n) => ({
      id: n.uri ? localId(n.uri) : undefined,
      uri: n.uri,
      labels: n.prefLabel,
      label: n.prefLabel?.en ?? n.prefLabel?.nl ?? (n.prefLabel ? Object.values(n.prefLabel)[0] : undefined),
    }))
  const S = 'http://www.w3.org/2004/02/skos/core#'
  return {
    id,
    uri: d.uri,
    labels: d.prefLabel,
    label: d.prefLabel?.en ?? d.prefLabel?.nl,
    altLabels: d.altLabel ?? d[`${S}altLabel`],
    scopeNote: d.scopeNote ?? d[`${S}scopeNote`],
    broader: rel('broader', `${S}broader`),
    narrower: rel('narrower', `${S}narrower`),
    related: rel('related', `${S}related`),
    exactMatch: asArray(d.exactMatch ?? d[`${S}exactMatch`]).map((m) => m.uri ?? m).filter(Boolean),
    raw: d,
  }
}

// ---------------------------------------------------------------------------
// IIIF
// ---------------------------------------------------------------------------

export function iiifInfo(iiifId) {
  return get(`${IIIF_BASE}/${encodeURIComponent(iiifId)}/info.json`, { ttl: TTL.iiif })
}

export function iiifManifest(iiifId) {
  return get(`${IIIF_BASE}/${encodeURIComponent(iiifId)}/manifest`, { ttl: TTL.iiif })
}

// ---------------------------------------------------------------------------
// OAI-PMH
// ---------------------------------------------------------------------------

const xml = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@',
  removeNSPrefix: true,
  parseTagValue: true,
  trimValues: true,
})

/** Any OAI-PMH verb. Returns `{ raw, json, error }`. */
export async function oai(params) {
  const url = `${OAI_URL}?${params.toString()}`
  const raw = await get(url, { ttl: TTL.search, accept: 'application/xml', parse: 'text' })
  let json = null
  let error = null
  try {
    json = xml.parse(raw)
    const e = json?.['OAI-PMH']?.error
    if (e) error = { code: e['@code'] ?? 'error', message: typeof e === 'object' ? e['#text'] ?? '' : String(e) }
  } catch (err) {
    error = { code: 'parse', message: String(err) }
  }
  return { url, raw, json, error }
}

/**
 * Every OAI set, followed across resumptionTokens and cached for 12h.
 * These ids are exactly what the Search API's `memberOfSetId` accepts.
 */
export async function oaiSets() {
  const cached = cacheGet('sets:all')
  if (cached) return cached
  const sets = []
  let token = null
  for (let page = 0; page < 40; page++) {
    const params = new URLSearchParams(token ? { verb: 'ListSets', resumptionToken: token } : { verb: 'ListSets' })
    const { json } = await oai(params)
    const list = json?.['OAI-PMH']?.ListSets
    for (const s of asArray(list?.set)) {
      sets.push({ id: String(s.setSpec), name: String(s.setName ?? s.setSpec) })
    }
    const rt = list?.resumptionToken
    token = typeof rt === 'object' ? rt['#text'] : rt
    if (!token) break
  }
  const unique = [...new Map(sets.map((s) => [s.id, s])).values()].sort((a, b) => a.name.localeCompare(b.name))
  cacheSet('sets:all', unique, TTL.sets)
  return unique
}

// ---------------------------------------------------------------------------
// IIIF Change Discovery
// ---------------------------------------------------------------------------

/**
 * Walk the change stream. With no `page`, starts at the newest page (the root
 * collection only advertises `last`) and pages backwards through `prev`.
 */
export async function changes(pageUrl) {
  let url = pageUrl
  if (!url) {
    const root = await get(CD_ROOT, { ttl: TTL.changes })
    url = root?.last?.id
    if (!url) return { items: [], prev: null, next: null, url: CD_ROOT }
  }
  if (!/^https:\/\/data\.rijksmuseum\.nl\/cd\//.test(url)) throw new HttpError(400, 'not a change-discovery page url')
  const page = await get(url, { ttl: TTL.changes })
  return {
    url,
    prev: page?.prev?.id ?? null,
    next: page?.next?.id ?? null,
    items: asArray(page?.orderedItems).map((e) => ({
      type: e.type,
      endTime: e.endTime,
      canonical: e.object?.canonical,
      id: e.object?.canonical ? localId(e.object.canonical) : undefined,
      objectType: e.object?.type,
      format: e.object?.format,
      profile: e.object?.profile,
      kind: classifyProfile(e.object?.profile),
    })),
  }
}

/**
 * The stream mixes collection objects with the library's bibliographic records.
 * Only the former have a `dc` profile — asking the resolver for `dc` on a
 * BIBFRAME record answers 406 — so events are classified from the serialisation
 * profile they advertise, which costs nothing and avoids pointless requests.
 *
 * @param {string|undefined} profile
 * @returns {'collection'|'library'|'other'}
 */
function classifyProfile(profile) {
  const p = String(profile ?? '')
  if (/bibframe|schema\.org/.test(p)) return 'library'
  if (/linked\.art|europeana|purl\.org\/dc/.test(p)) return 'collection'
  return 'other'
}
