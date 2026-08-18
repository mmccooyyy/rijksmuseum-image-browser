import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'

/**
 * Two deployment shapes are supported.
 *
 *  1. Local, with a server (default mode). The /api middleware below is mounted
 *     into the dev server, and into Express by server/index.mjs for `npm start`,
 *     so there is only ever one copy of the Rijksmuseum client code.
 *
 *  2. Static, for GitHub Pages (`--mode static`, see .env.static). The frontend
 *     calls data.rijksmuseum.nl and iiif.micr.io itself — every endpoint is
 *     CORS-open and key-free — and the proxy is not mounted at all.
 *
 * Settings come from .env.static rather than inline shell variables so that
 * `vite build` and `vite preview` always agree on `base`; a mismatch emits asset
 * URLs the preview server does not serve. Real environment variables still win,
 * which is how CI injects the actual repository name.
 *
 * Hash routing means Pages needs no 404.html SPA fallback: deep links such as
 * /rijksmuseum-image-browser/#/object/200107928 resolve against index.html.
 */
function rijksApi(enabled: boolean) {
  return {
    name: 'rijks-api',
    async configureServer(server: { middlewares: { use: (path: string, fn: never) => void } }) {
      if (!enabled) return
      const { createApiRouter } = await import('./server/api.mjs')
      server.middlewares.use('/api', createApiRouter() as never)
    },
  }
}

export default defineConfig(({ mode }) => {
  const env = { ...loadEnv(mode, process.cwd(), ''), ...process.env }
  const direct = env.VITE_API_MODE === 'direct'

  return {
    base: env.VITE_BASE || '/',
    // Vite only exposes VITE_-prefixed vars to client code; these are read via
    // import.meta.env in src/lib/api.ts.
    define: { 'import.meta.env.VITE_API_MODE': JSON.stringify(direct ? 'direct' : 'proxy') },
    plugins: [react(), rijksApi(!direct)],
    server: { port: 5173, open: true },
    preview: { port: 5175 },
    build: {
      outDir: 'dist',
      // Source maps trebled the published payload for no benefit on a static
      // host; kept for local production builds, where they help debugging.
      sourcemap: !direct,
    },
  }
})
