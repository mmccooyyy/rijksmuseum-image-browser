/**
 * The /api surface. Written as a plain connect-style middleware so the exact
 * same function can be mounted into the Vite dev server and into Express,
 * without depending on Express-specific request decoration.
 *
 * Everything here is a thin, cached, CORS-free-of-charge shim over the public
 * Rijksmuseum endpoints. It exists for three reasons: response caching across
 * reloads, bounded fan-out when resolving 100 object ids per search page, and
 * XML→JSON conversion for OAI-PMH.
 */
import * as rijks from '../src/lib/rijks.mjs'

const MAX_BATCH = 120

export function createApiRouter() {
  return async function apiMiddleware(req, res, next) {
    const url = new URL(req.url, 'http://localhost')
    const path = url.pathname.replace(/\/+$/, '') || '/'
    const q = url.searchParams

    try {
      switch (`${req.method} ${path}`) {
        case 'GET /meta':
          return json(res, {
            searchParams: rijks.SEARCH_PARAMS,
            profiles: rijks.PROFILES,
            endpoints: {
              search: rijks.SEARCH_URL,
              resolver: rijks.ID_BASE,
              iiif: rijks.IIIF_BASE,
              oai: rijks.OAI_URL,
              changeDiscovery: rijks.CD_ROOT,
            },
            cache: rijks.cacheStats(),
          })

        case 'GET /search': {
          const params = new URLSearchParams()
          for (const { name } of rijks.SEARCH_PARAMS) {
            for (const value of q.getAll(name)) {
              if (value !== '') params.append(name, value)
            }
          }
          const result = await rijks.search(params)
          // Optionally resolve the first N records in the same round trip so the
          // grid can paint without a second waterfall.
          const hydrate = Math.min(Number(q.get('hydrate') ?? 0) || 0, MAX_BATCH)
          const records = hydrate > 0 ? await rijks.objectRecords(result.ids.slice(0, hydrate)) : undefined
          const { raw, ...rest } = result
          return json(res, { ...rest, records })
        }

        case 'GET /objects': {
          const ids = (q.get('ids') ?? '')
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean)
            .slice(0, MAX_BATCH)
          if (!ids.length) return json(res, { records: [] })
          return json(res, { records: await rijks.objectRecords(ids) })
        }

        case 'GET /object': {
          const id = requireId(q.get('id'))
          return json(res, await rijks.objectDetail(id))
        }

        case 'GET /object/raw': {
          const id = requireId(q.get('id'))
          const profile = q.get('profile') ?? 'dc'
          if (!/^[a-z0-9_-]+$/i.test(profile)) throw new rijks.HttpError(400, 'bad profile')
          const { body, contentType, url: upstream } = await rijks.resolveProfile(id, profile)
          res.setHeader('Content-Type', `${contentType}; charset=utf-8`)
          res.setHeader('X-Upstream-Url', upstream)
          res.statusCode = 200
          return res.end(body)
        }

        case 'GET /object/profiles': {
          const id = requireId(q.get('id'))
          return json(res, { id, profiles: await rijks.availableProfiles(id) })
        }

        case 'GET /actor': {
          const id = requireId(q.get('id'))
          return json(res, await rijks.actorDetail(id))
        }

        case 'GET /concept': {
          const id = requireId(q.get('id'))
          return json(res, await rijks.conceptDetail(id))
        }

        case 'GET /iiif/info': {
          const id = requireIiifId(q.get('id'))
          return json(res, await rijks.iiifInfo(id))
        }

        case 'GET /iiif/manifest': {
          const id = requireIiifId(q.get('id'))
          return json(res, await rijks.iiifManifest(id))
        }

        case 'GET /oai': {
          const params = new URLSearchParams()
          for (const key of ['verb', 'metadataPrefix', 'set', 'from', 'until', 'identifier', 'resumptionToken']) {
            const v = q.get(key)
            if (v) params.set(key, v)
          }
          if (!params.get('verb')) throw new rijks.HttpError(400, 'verb is required')
          return json(res, await rijks.oai(params))
        }

        case 'GET /sets':
          return json(res, { sets: await rijks.oaiSets() })

        case 'GET /changes':
          return json(res, await rijks.changes(q.get('page') || undefined))

        case 'POST /cache/clear':
          rijks.clearCache()
          return json(res, { ok: true })

        default:
          if (path.startsWith('/')) {
            res.statusCode = 404
            return json(res, { error: `no such endpoint: ${req.method} /api${path}` })
          }
          return next()
      }
    } catch (err) {
      const status = err?.status && err.status >= 400 && err.status < 600 ? err.status : 502
      res.statusCode = status
      return json(res, { error: err?.message ?? 'upstream error', status, url: err?.url })
    }
  }
}

function requireId(id) {
  if (!id || !/^[A-Za-z0-9._-]{1,64}$/.test(id)) throw new rijks.HttpError(400, 'id must be a Rijksmuseum local identifier')
  return id
}

function requireIiifId(id) {
  if (!id || !/^[A-Za-z0-9._-]{1,64}$/.test(id)) throw new rijks.HttpError(400, 'id must be a IIIF image identifier')
  return id
}

function json(res, body) {
  res.setHeader('Content-Type', 'application/json; charset=utf-8')
  res.setHeader('Cache-Control', 'no-store')
  if (!res.statusCode || res.statusCode === 200) res.statusCode = 200
  res.end(JSON.stringify(body))
}
