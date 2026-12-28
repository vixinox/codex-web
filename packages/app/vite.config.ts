import { fileURLToPath, URL } from 'node:url'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import { REMOTE_APP_DESCRIPTOR } from '@codex-web/protocol/deployment'

const workspaceRoot = fileURLToPath(new URL('../..', import.meta.url))

// https://vite.dev/config/
export default defineConfig(() => {
  return {
    envDir: workspaceRoot,
    plugins: [
      react(),
      tailwindcss(),
      {
        name: 'remote-deployment-descriptor',
        configureServer(server) {
          server.middlewares.use('/remote-deployment.json', (_request, response) => {
            response.setHeader('Content-Type', 'application/json')
            response.setHeader('Cache-Control', 'no-store')
            response.end(JSON.stringify(REMOTE_APP_DESCRIPTOR))
          })
        },
        generateBundle() {
          this.emitFile({
            type: 'asset',
            fileName: 'remote-deployment.json',
            source: JSON.stringify(REMOTE_APP_DESCRIPTOR),
          })
        },
      },
      {
        name: 'ui-workbench',
        apply: 'serve',
        configureServer(server) {
          server.middlewares.use('/__dev/ui', (request, response, next) => {
            if (request.url?.split('?')[0] !== '/' && request.url?.split('?')[0] !== '')
              return next()
            void server
              .transformIndexHtml(
                '/__dev/ui',
                '<!doctype html><html lang="zh-CN"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>UI 场景工作台</title></head><body><div id="root"></div><script type="module" src="/src/dev/ui/workbench.tsx"></script></body></html>',
              )
              .then((html) => {
                response.setHeader('Content-Type', 'text/html; charset=utf-8')
                response.end(html)
                return undefined
              })
              .catch((error) => {
                // oxlint-disable-next-line promise/no-callback-in-promise -- Connect middleware forwards async transformation failures through next(error).
                next(error)
              })
          })
        },
      },
    ],
    server: {
      host: '127.0.0.1',
      port: 5173,
      strictPort: true,
      watch: {
        ignored: [
          '**/node_modules/**',
          '**/.git/**',
          '**/.data/**',
          '**/dist/**',
          '**/.cache/codex-app-server/**',
          '**/docs/vendor/**',
        ],
      },
      proxy: {
        '/api': 'http://127.0.0.1:3000',
        '/ws': {
          target: 'ws://127.0.0.1:3000',
          ws: true,
          changeOrigin: false,
        },
      },
    },
    preview: {
      host: '127.0.0.1',
      port: 5173,
      strictPort: true,
    },
    resolve: {
      alias: {
        '@': fileURLToPath(new URL('./src', import.meta.url)),
      },
    },
    optimizeDeps: {
      include: ['lucide-react', 'react-markdown', 'remark-gfm'],
    },
  }
})
