import fs from 'node:fs'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// Runs the Express API inside the dev server, so `npm run dev` is all you need.
const api = {
  name: 'api',
  apply: 'serve',
  async configureServer(server) {
    await import('dotenv/config')
    const { createApp } = await import('./server/app.js')
    const app = createApp()
    server.middlewares.use((req, res, next) => (req.url.startsWith('/api/') ? app(req, res, next) : next()))
  },
}

export default defineConfig({
  plugins: [react(), api],
  // Relative URLs let the build work under https://<user>.github.io/<repo>/ and at a domain root.
  base: './',
  define: {
    __ATTACHMENTS__: JSON.stringify(fs.readdirSync('public').filter((name) => name.endsWith('.pdf'))),
  },
})
