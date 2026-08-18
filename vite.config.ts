import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

/**
 * The /api middleware is shared between `npm run dev` (mounted into the Vite dev
 * server below) and `npm start` (mounted into Express in server/index.mjs), so
 * there is only ever one copy of the Rijksmuseum client code.
 */
function rijksApi() {
  return {
    name: 'rijks-api',
    async configureServer(server: any) {
      const { createApiRouter } = await import('./server/api.mjs')
      server.middlewares.use('/api', createApiRouter())
    },
  }
}

export default defineConfig({
  plugins: [react(), rijksApi()],
  server: { port: 5173, open: true },
  build: { outDir: 'dist', sourcemap: true },
})
