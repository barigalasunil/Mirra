import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// Content-Security-Policy for the packaged app only. Vite's dev server needs
// inline scripts and a websocket for hot reload, so dev builds are left alone.
// Everything the UI loads is local: bundled scripts and styles, plus data: URLs
// for screenshot previews. React inline style attributes need 'unsafe-inline'
// for styles; scripts stay locked to 'self'.
const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
].join('; ')

const cspPlugin = () => ({
  name: 'mirra-csp',
  apply: 'build' as const,
  transformIndexHtml(html: string) {
    return html.replace(
      '<meta charset="UTF-8" />',
      `<meta charset="UTF-8" />\n    <meta http-equiv="Content-Security-Policy" content="${CSP}" />`,
    )
  },
})

// https://vitejs.dev/config/
export default defineConfig({
  plugins: [react(), cspPlugin()],
  base: './', // Important for electron builds
  server: {
    strictPort: true,
    port: 5580,
  },
})
