const fs = require('node:fs'), path = require('node:path'), zlib = require('node:zlib')
const MAGIC = Buffer.from('d8410d97456ffaf4', 'hex')
// Chromium Simple Cache: read only the key first, before deciding whether a body is eligible.
function readKey(file) {
  const fd = fs.openSync(file, 'r')
  try {
    const header = Buffer.alloc(24)
    if (fs.readSync(fd, header, 0, 24, 0) !== 24) return null
    const size = header.readUInt32LE(12)
    if (size < 1 || size > 10000) return null
    const key = Buffer.alloc(size)
    if (fs.readSync(fd, key, 0, size, 24) !== size) return null
    const start = key.indexOf('https://')
    return start < 0 ? null : key.subarray(start).toString()
  } finally { fs.closeSync(fd) }
}
function staticPath(url) {
  const parsed = new URL(url)
  if (parsed.origin !== 'https://assets-proxy.anthropic.com' || !parsed.pathname.startsWith('/claude-ai/v2/assets/') || parsed.search) return null
  const jsonHash = path.posix.basename(parsed.pathname).match(/[-.]([A-Za-z0-9_-]{8})\.json$/)?.[1]
  if (jsonHash && /[A-Z0-9_]/.test(jsonHash)) return parsed.pathname.slice('/claude-ai/v2'.length)
  if (!['.js', '.css', '.woff2', '.woff', '.svg', '.png', '.jpg', '.webp'].includes(path.extname(parsed.pathname))) return null
  return parsed.pathname.slice('/claude-ai/v2'.length)
}
function readBody(file) {
  const bytes = fs.readFileSync(file), start = 24 + bytes.readUInt32LE(12)
  const end = bytes.indexOf(MAGIC, start)
  if (end < 0) throw new Error('Cache stream footer is missing')
  const metadata = bytes.subarray(end + 24).toString(), raw = bytes.subarray(start, end)
  const encoding = /(?:^|\x00)content-encoding:\s*([^\x00]+)/.exec(metadata)?.[1]
  if (encoding === 'br') return zlib.brotliDecompressSync(raw)
  if (encoding === 'gzip') return zlib.gunzipSync(raw)
  if (encoding === 'zstd') return zlib.zstdDecompressSync(raw)
  if (encoding && encoding !== 'identity') throw new Error(`Unsupported cache encoding: ${encoding}`)
  return raw
}
function inventory(directory) {
  const entries = new Map()
  for (const name of fs.readdirSync(directory).filter(name => name.endsWith('_0'))) {
    const file = path.join(directory, name)
    try {
      const url = readKey(file), relative = url && staticPath(url)
      if (!relative) continue
      const entry = { file, url, path: relative, mtime: fs.statSync(file).mtimeMs }
      if (!entries.has(relative) || entries.get(relative).mtime < entry.mtime) entries.set(relative, entry)
    } catch { /* A running app can evict a cache entry between reads. */ }
  }
  return entries
}
module.exports = { readKey, readBody, staticPath, inventory }
