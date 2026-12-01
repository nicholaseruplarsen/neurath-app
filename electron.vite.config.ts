import { resolve } from 'node:path'
import { defineConfig, externalizeDepsPlugin } from 'electron-vite'
import react from '@vitejs/plugin-react'
// @ts-expect-error: a plain .mjs script, also run on its own
import { brandedElectron } from './scripts/brand-electron.mjs'
// @ts-expect-error: a plain .mjs script, shared with the preview's and browser's servers
import { deferFullReload, leanHotUpdates, signHooks } from './scripts/hot-plugins.mjs'

const dev = process.argv.includes('dev')

// `npm run dev` on macOS runs Electron as an app named Neurath, with Neurath's icon (see the script).
// It never stops dev from starting: on any trouble, plain Electron runs.
if (dev && !process.env.ELECTRON_EXEC_PATH) {
  try {
    const branded = brandedElectron(resolve('.'))
    if (branded) process.env.ELECTRON_EXEC_PATH = branded
  } catch (e) {
    console.warn(`[neurath] running as plain Electron: couldn't make the Neurath app (${(e as Error).message})`)
  }
}

export default defineConfig({
  main: {
    plugins: [externalizeDepsPlugin()],
    // The backend utility process is built beside main as out/main/backend.js. Not in `npm run dev`: there main
    // builds the backend itself (src/main/dev-backend.ts) and restarts only it on a change. Built here too, every
    // backend change rebuilt "main", and electron-vite restarted the whole app for it.
    // Chats' runners and MCP servers start from runner.js beside it, a fraction of its size (src/backend/runner-entry.ts).
    build: { rollupOptions: { input: { index: resolve('src/main/index.ts'), ...(dev ? {} : { backend: resolve('src/backend/index.ts'), runner: resolve('src/backend/runner-main.ts') }) } } }
  },
  preload: { plugins: [externalizeDepsPlugin()] },
  renderer: {
    // A fixed port of Neurath's own. Vite's default belongs to the Venture preview (launchd
    // energy.venture.mac-vite on 127.0.0.1); left unset, the window's renderer took [::1] on that port and
    // browsers opening localhost got Neurath. strictPort: fail loudly rather than drift onto another port.
    server: { host: '127.0.0.1', port: 5317, strictPort: true },
    resolve: { alias: { '@': resolve('src/renderer/src') } },
    plugins: [signHooks(), react(), deferFullReload(), leanHotUpdates()]
  }
})
