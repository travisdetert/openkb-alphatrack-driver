import { resolve } from 'path'
import { defineConfig, externalizeDepsPlugin } from 'electron-vite'
import react from '@vitejs/plugin-react'

const root = process.cwd()

export default defineConfig({
  main: {
    plugins: [externalizeDepsPlugin()],
    build: { rollupOptions: { input: resolve(root, 'src/main/index.js') } }
  },
  preload: {
    plugins: [externalizeDepsPlugin()],
    build: { rollupOptions: { input: resolve(root, 'src/preload/index.js') } }
  },
  renderer: {
    root: resolve(root, 'src/renderer'),
    resolve: { alias: { '@': resolve(root, 'src/renderer/src') } },
    build: { rollupOptions: { input: resolve(root, 'src/renderer/index.html') } },
    plugins: [react()]
  }
})
