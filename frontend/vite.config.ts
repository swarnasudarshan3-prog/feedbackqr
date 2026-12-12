/// <reference types="vitest/config" />
import path from 'node:path'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { defineConfig } from 'vite'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      '@': path.resolve(import.meta.dirname, './src'),
    },
  },
  build: {
    rollupOptions: {
      output: {
        // Stable vendor chunks: cached across deploys and shared by lazily loaded routes, so heavy
        // libraries are only downloaded by the pages that use them. (Vite 8 / rolldown: the
        // function form of `manualChunks` pulls transitive deps into the first group that reaches
        // them, which dragged recharts into the dialog chunk; `advancedChunks` does not.)
        advancedChunks: {
          includeDependenciesRecursively: false,
          groups: [
            // Tiny libs used by BOTH recharts and @base-ui: keep them out of the recharts chunk.
            { name: 'shared', test: /node_modules[\\/](reselect|use-sync-external-store|tiny-invariant)[\\/]/, priority: 40 },
            { name: 'recharts', test: /node_modules[\\/](recharts|victory-vendor|d3-[^\\/]+|internmap|decimal\.js-light|es-toolkit|eventemitter3|immer|redux|redux-thunk|@reduxjs|react-redux|react-is)[\\/]/, priority: 30 },
            { name: 'framer-motion', test: /node_modules[\\/](framer-motion|motion-dom|motion-utils)[\\/]/, priority: 30 },
            { name: 'router', test: /node_modules[\\/](react-router|react-router-dom|cookie|set-cookie-parser)[\\/]/, priority: 30 },
            { name: 'query', test: /node_modules[\\/]@tanstack[\\/]/, priority: 30 },
            { name: 'react', test: /node_modules[\\/](react|react-dom|scheduler)[\\/]/, priority: 30 },
          ],
        },
      },
    },
  },
  test: {
    environment: 'jsdom',
    globals: true,
    setupFiles: ['./src/__tests__/setup.ts'],
    include: ['src/**/*.{test,spec}.{ts,tsx}'],
    css: false,
    // Each test file boots its own jsdom worker. On Windows, parallel workers intermittently die
    // at start-up with a native crash (exit 3221225477 / 2147483651) before any test runs: measured
    // here, 3/6 full runs crashed with 4 workers, 2/4 with 2 workers, 0/4 with 1 worker. No assertion
    // ever failed; the fix is one worker on Windows (a full run takes about 1.5 minutes instead of 30 s).
    // Other platforms keep a small pool.
    maxWorkers: process.platform === 'win32' ? 1 : 4,
    coverage: {
      provider: 'v8',
      reporter: ['text', 'html'],
      include: ['src/**/*.{ts,tsx}'],
      exclude: [
        'src/__tests__/**',
        // entry point (bootstraps React into #root; no logic)
        'src/main.tsx',
        'src/vite-env.d.ts',
        // type-only modules (erased at compile time, nothing to execute)
        'src/types/**',
        // generated shadcn/ui primitives (third-party style code, not authored here)
        'src/components/ui/{button,badge,tabs,input,label,card,select,textarea,dialog}.tsx',
      ],
      thresholds: {
        statements: 80,
        branches: 75,
        functions: 80,
        lines: 80,
      },
    },
  },
})
