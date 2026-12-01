import { readFileSync } from 'node:fs'
import { join } from 'node:path'

export function scriptsIn(html) {
  return [...html.matchAll(/<script\b[^>]*\bsrc="([^"]+)"/g)].map((m) => m[1]).filter((src) => src.startsWith('/') && !src.startsWith('//'))
}

export function frontier(importsOf, seen) {
  const next = []
  for (const urls of importsOf)
    for (const url of urls) {
      if (seen.has(url)) continue
      seen.add(url)
      next.push(url)
    }
  return next
}

export async function warmRenderer(server, { limitMs = 90_000 } = {}) {
  const started = Date.now()
  const env = server.environments?.client
  if (!env) return { modules: 0, ms: 0, complete: false }
  const html = await server.transformIndexHtml('/', readFileSync(join(server.config.root, 'index.html'), 'utf8'))
  const seen = new Set()
  let batch = frontier([scriptsIn(html)], seen)
  while (batch.length && Date.now() - started < limitMs) {
    const importsOf = await Promise.all(
      batch.map(async (url) => {
        try {
          await env.transformRequest(url)
          const mod = await env.moduleGraph.getModuleByUrl(url)
          return [...(mod?.importedModules ?? [])].map((m) => m.url)
        } catch {
          return []
        }
      })
    )
    batch = frontier(importsOf, seen)
  }
  return { modules: seen.size, ms: Date.now() - started, complete: batch.length === 0 }
}
