/**
 * Production server: serves the built SPA from dist/ plus the same /api
 * middleware the Vite dev server mounts.
 *
 *   npm run build && npm start
 */
import express from 'express'
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { createApiRouter } from './api.mjs'

const root = dirname(dirname(fileURLToPath(import.meta.url)))
const dist = join(root, 'dist')
const port = Number(process.env.PORT ?? 5173)

const app = express()
app.use('/api', createApiRouter())

if (!existsSync(dist)) {
  console.error('dist/ not found — run `npm run build` first (or use `npm run dev`).')
  process.exit(1)
}

app.use(express.static(dist, { index: false, maxAge: '1h' }))
app.get('*', (_req, res) => res.sendFile(join(dist, 'index.html')))

app.listen(port, () => {
  console.log(`Rijksmuseum Image Browser → http://localhost:${port}`)
})
