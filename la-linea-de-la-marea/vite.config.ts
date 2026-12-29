import react from '@vitejs/plugin-react'
import type { Plugin } from 'vite'
import { defineConfig } from 'vitest/config'

/** Mete el guion y los estilos dentro del HTML: así el juego se abre con doble clic, sin servidor. */
const singleFile = (): Plugin => ({
  name: 'un-solo-fichero',
  enforce: 'post',
  generateBundle(_, bundle) {
    const page = bundle['index.html']
    if (page?.type !== 'asset') return
    let html = String(page.source)
    for (const [name, file] of Object.entries(bundle)) {
      if (file.type === 'chunk') {
        html = html.replace(/<script type="module"[^>]*><\/script>/, '').replace('</body>', () => `<script type="module">${file.code.replaceAll('</script', '<\\/script')}</script>\n  </body>`)
        delete bundle[name]
      } else if (name.endsWith('.css')) {
        html = html.replace(/<link rel="stylesheet"[^>]*>/, () => `<style>${String(file.source)}</style>`)
        delete bundle[name]
      }
    }
    page.source = html
  },
})

export default defineConfig(({ mode }) => ({
  base: './',
  plugins: [react(), ...(mode === 'unico' ? [singleFile()] : [])],
  server: { port: 5190, strictPort: false },
  preview: { port: 5191 },
  build: { target: 'es2022', chunkSizeWarningLimit: 900, ...(mode === 'unico' ? { outDir: 'dist-unico', assetsInlineLimit: Number.MAX_SAFE_INTEGER, cssCodeSplit: false } : {}) },
  test: { include: ['tests/**/*.test.{ts,tsx}'], environment: 'node', testTimeout: 30_000 },
}))
