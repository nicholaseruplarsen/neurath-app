import { createRequire } from 'node:module'
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'

const require = createRequire(import.meta.url)

const hookModule = (id, code) => /\/src\/renderer\/src\/.*\.ts$/.test(id) && !id.endsWith('.d.ts') && !id.includes('/node_modules/') && /\bfunction\s+use[A-Z]|\bconst\s+use[A-Z]\w*\s*=/.test(code)

export function signHooks() {
  let babel = null
  return {
    name: 'neurath-sign-hooks',
    apply: 'serve',
    enforce: 'pre',
    async transform(code, rawId, options) {
      if (options?.ssr) return
      const id = rawId.split('?')[0]
      if (!hookModule(id, code)) return
      babel ??= require('@babel/core')
      const out = await babel.transformAsync(code, {
        filename: id,
        babelrc: false,
        configFile: false,
        sourceMaps: true,
        parserOpts: { sourceType: 'module', plugins: ['typescript'] },
        plugins: [[require.resolve('react-refresh/babel'), { skipEnvCheck: true }]]
      })
      if (!out?.code || !out.code.includes('$RefreshSig$')) return
      return {
        code: `${out.code}\nimport * as __NeurathRefresh from '/@react-refresh';\nfunction $RefreshSig$() { return __NeurathRefresh.createSignatureFunctionForTransform(); }\n`,
        map: out.map
      }
    }
  }
}

const BOOT = `${process.pid}-${Date.now()}`
const KEPT = 500
const narrowed = (payload) => [payload]

export function deferFullReload() {
  return {
    name: 'neurath-defer-full-reload',
    apply: 'serve',
    configureServer(server) {
      let seq = 0
      const kept = []
      const seen = new WeakSet()
      const channels = new Set([server.environments?.client?.hot, server.ws].filter(Boolean))
      for (const hot of channels) {
        const send = hot.send.bind(hot)
        hot.send = (payload, data) => {
          if (!payload || typeof payload !== 'object') return send(payload, data)
          const fresh = !seen.has(payload)
          seen.add(payload)
          const outs =
            payload.type === 'full-reload'
              ? [{ type: 'custom', event: 'neurath:full-reload', data: { path: payload.path ?? '*', triggeredBy: payload.triggeredBy ?? null } }]
              : narrowed(payload)
          for (const out of outs) {
            const numbered = fresh && (out.type === 'update' || out.event === 'neurath:full-reload')
            seen.add(out)
            send(out)
            if (numbered) {
              kept.push([++seq, out])
              if (kept.length > KEPT) kept.shift()
              send({ type: 'custom', event: 'neurath:seq', data: seq })
            }
          }
        }
      }
      server.ws.on('connection', (socket) => {
        socket.send(JSON.stringify({ type: 'custom', event: 'neurath:hello', data: { boot: BOOT, seq, oldest: kept[0]?.[0] ?? seq + 1 } }))
      })
      server.ws.on('neurath:resync', (data, client) => {
        const since = Number(data?.since) || 0
        for (const [n, payload] of kept) {
          if (n <= since) continue
          client.send(payload)
          client.send({ type: 'custom', event: 'neurath:seq', data: n })
        }
      })
    },
    transform(code, id) {
      if (!/vite\/dist\/client\/client\.mjs$/.test(id.split('?')[0])) return
      let out = code
      for (const [what, from, to] of CLIENT_PATCHES) {
        if (!out.includes(from)) {
          console.warn(`[neurath] Vite's client changed; not patched: ${what} (scripts/hot-plugins.mjs)`)
          continue
        }
        out = out.replace(from, to)
      }
      return { code: `${out}\n${CLIENT_TAIL}`, map: null }
    }
  }
}

const CLIENT_PATCHES = [
  [
    'reconnect instead of reloading',
    'await waitForSuccessfulPing(url.href);\n\t\t\t\t\tlocation.reload();',
    'await waitForSuccessfulPing(url.href);\n\t\t\t\t\tawait __neurathReconnect();'
  ],
  ['the update after an error overlay', 'if (isFirstUpdate && hasErrorOverlay()) {\n\t\t\t\tlocation.reload();\n\t\t\t\treturn;\n\t\t\t} else {', 'if (false) {} else {'],
  [
    'a failed update in a circular import',
    'Reloading page to reset the execution order. To debug and break the circular import, you can run \\`vite --debug hmr\\` to log the circular dependency path if a file change triggered it.`);\n\t\tpageReload();',
    'Reloading page to reset the execution order. To debug and break the circular import, you can run \\`vite --debug hmr\\` to log the circular dependency path if a file change triggered it.`);\n\t\t__neurathLater(acceptedPath);'
  ],
  [
    'ping for the server from the page: the CSP (default-src self) blocks the blob: SharedWorker Vite uses, so it never reconnected',
    'function waitForSuccessfulPing(socketUrl) {\n\tif (typeof SharedWorker === "undefined") {',
    'function waitForSuccessfulPing(socketUrl) {\n\tif (true) {'
  ],
  ['hello and update numbers', 'case "custom":\n\t\t\tawait hmrClient.notifyListeners(payload.event, payload.data);', 'case "custom":\n\t\t\tif (__neurathCustom(payload)) break;\n\t\t\tawait hmrClient.notifyListeners(payload.event, payload.data);']
]

const CLIENT_TAIL = `
// Patched in by scripts/hot-plugins.mjs: keep the page through a lost socket.
let __neurathBoot = null;
let __neurathSeq = 0;
function __neurathLater(path) {
\thandleMessage({ type: "custom", event: "neurath:full-reload", data: { path, triggeredBy: null } });
}
async function __neurathReconnect() {
\tconsole.log("[vite] server is back; connecting again without a reload.");
\ttry {
\t\tawait transport.connect(createHMRHandler(handleMessage));
\t} catch (e) {
\t\tconsole.warn("[vite] couldn't connect again:", e);
\t\t__neurathLater("(a dev server that doesn't know this page)");
\t}
}
function __neurathCustom(payload) {
\tif (payload.event === "neurath:seq") {
\t\t__neurathSeq = Math.max(__neurathSeq, payload.data);
\t\treturn true;
\t}
\tif (payload.event !== "neurath:hello") return false;
\tconst { boot, seq, oldest } = payload.data;
\tif (__neurathBoot === null) {
\t\t__neurathBoot = boot;
\t\t__neurathSeq = seq;
\t} else if (boot !== __neurathBoot || oldest > __neurathSeq + 1) {
\t\t__neurathBoot = boot;
\t\t__neurathSeq = seq;
\t\t__neurathLater("(updates this page missed)");
\t} else if (seq > __neurathSeq) {
\t\tconsole.log("[vite] catching up on " + (seq - __neurathSeq) + " update(s) missed while disconnected.");
\t\ttransport.send({ type: "custom", event: "neurath:resync", data: { since: __neurathSeq } });
\t}
\treturn true;
}
`

const INLINE_MAP = /\n\/\/# sourceMappingURL=data:[^\n]*\s*$/

export function leanHotUpdates() {
  return {
    name: 'neurath-lean-hot-updates',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        if (!/[?&]t=\d/.test(req.url ?? '')) return next()
        const end = res.end.bind(res)
        res.end = (chunk, ...rest) => {
          const type = String(res.getHeader('Content-Type') ?? '')
          if (chunk && /javascript/.test(type)) {
            const text = typeof chunk === 'string' ? chunk : Buffer.isBuffer(chunk) ? chunk.toString('utf8') : null
            if (text !== null && INLINE_MAP.test(text)) return end(text.replace(INLINE_MAP, '\n'), ...rest)
          }
          return end(chunk, ...rest)
        }
        next()
      })
    }
  }
}

export function reportOverlay(file, pid = process.pid) {
  const write = (o) => {
    try {
      mkdirSync(dirname(file), { recursive: true })
      writeFileSync(file, JSON.stringify(o) + '\n')
    } catch {}
  }
  const clear = () => {
    try {
      if (JSON.parse(readFileSync(file, 'utf8')).pid === pid) rmSync(file, { force: true })
    } catch {}
  }
  return {
    name: 'neurath-report-overlay',
    apply: 'serve',
    configureServer(server) {
      clear()
      for (const hot of new Set([server.environments?.client?.hot, server.ws].filter(Boolean))) {
        const send = hot.send.bind(hot)
        hot.send = (payload, data) => {
          if (payload?.type === 'error') write({ pid, message: String(payload.err?.message ?? payload.err ?? 'unknown error'), id: payload.err?.id ?? null, plugin: payload.err?.plugin ?? null, at: new Date().toISOString() })
          else if (payload?.type === 'update' || payload?.type === 'full-reload') clear()
          return send(payload, data)
        }
      }
    }
  }
}
