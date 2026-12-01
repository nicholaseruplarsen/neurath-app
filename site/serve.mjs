#!/usr/bin/env node
import { createServer } from 'node:http'
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { extname, join, resolve } from 'node:path'
import { fillJoin, liveCount, SOURCES } from './live-core.mjs'

const arg = (flag, fallback) => {
  const i = process.argv.indexOf(flag)
  return i >= 0 ? process.argv[i + 1] : fallback
}
const root = import.meta.dirname
const port = Number(arg('--port', 8790))
const repo = arg('--repo', process.env.NEURATH_REPO_URL || '')
const TYPES = { '.html': 'text/html; charset=utf-8', '.txt': 'text/plain; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon' }

function recentChatFiles(home = homedir(), since = Date.now() - 10 * 60_000) {
  const out = []
  const walk = (dir, tool, match, depth) => {
    let names
    try {
      names = readdirSync(dir, { withFileTypes: true })
    } catch {
      return
    }
    for (const d of names) {
      const p = join(dir, d.name)
      if (d.isDirectory()) {
        if (depth > 0) walk(p, tool, match, depth - 1)
      } else if (match.test(d.name)) {
        try {
          const m = statSync(p).mtimeMs
          if (m >= since) out.push({ tool, mtimeMs: m })
        } catch {}
      }
    }
  }
  for (const s of SOURCES) walk(join(home, s.dir), s.tool, s.match, 5)
  return out
}

const live = () => liveCount(recentChatFiles(),Date.now())

if (process.argv.includes('--write')) {
  const dir = resolve(arg('--write'))
  writeFileSync(join(dir, 'live.json'), JSON.stringify(live()))
  process.exit(0)
}

createServer((req, res) => {
  const path = decodeURIComponent(new URL(req.url, 'http://x').pathname)
  if (path === '/live.json') {
    res.writeHead(200, { 'content-type': TYPES['.json'], 'cache-control': 'no-store' })
    return res.end(JSON.stringify(live()))
  }
  const file = path === '/' ? 'index.html' : path.slice(1)
  if (file.includes('..') || file.includes('\\') || file.endsWith('.mjs')) {
    res.writeHead(404)
    return res.end('not found')
  }
  try {
    let body = readFileSync(join(root, file))
    if (file === 'join.txt') body = fillJoin(body.toString(), repo)
    res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' })
    res.end(body)
  } catch {
    res.writeHead(404)
    res.end('not found')
  }
}).listen(port, '127.0.0.1', () => console.log(`Site on http://localhost:${port}`))
