import { defineConfig } from 'vite'
export default defineConfig(({mode}) => ({
  base: mode === 'demo' ? './' : '/',
  plugins: mode === 'demo' ? [{
    name: 'demo-header',
    transformIndexHtml: { order: 'pre', handler(html) {
      return html.replace('<title>Codex Usage · 수집 현황</title>','<title>Codex Usage Dashboard · Live Demo</title>')
    }}
  }] : [],
  build: {
    chunkSizeWarningLimit: 850,
    outDir: mode === 'demo' ? 'outputs/demo' : 'dist',
    license: mode === 'demo' ? { fileName: 'licenses.txt' } : false
  },
  preview: { host: '127.0.0.1', port: 4173, proxy: {}, cors: false },
  server: { host: '127.0.0.1', cors: false }
}))
