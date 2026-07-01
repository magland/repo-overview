import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// Served from https://magland.github.io/repo-overview/ on GitHub Pages, so the
// production build needs that repo path as its base. Dev stays at root.
export default defineConfig(({ command }) => ({
  base: command === 'build' ? '/repo-overview/' : '/',
  plugins: [react()],
}))
