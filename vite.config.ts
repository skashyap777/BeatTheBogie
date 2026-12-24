import { defineConfig } from 'vite'
import { DEFAULT_FEED_URL, LOCAL_FEED_PATH } from './src/feed-source.ts'

const upstream = new URL(DEFAULT_FEED_URL)

export default defineConfig({
  base: './',
  server: {
    proxy: {
      ['^' + LOCAL_FEED_PATH.replace('.', '\\.') + '$']: {
        target: upstream.origin,
        rewrite: () => upstream.pathname,
        changeOrigin: true,
        proxyTimeout: 12_000,
        timeout: 13_000,
      },
    },
  },
})
