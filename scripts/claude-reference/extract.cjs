const fs = require('node:fs'), path = require('node:path'), os = require('node:os'), crypto = require('node:crypto')
const { execFileSync } = require('node:child_process')
const execFile = require('node:util').promisify(require('node:child_process').execFile)
const { inventory, readBody } = require('./cache.cjs')
const hash = bytes => crypto.createHash('sha256').update(bytes).digest('hex')
const origin = 'https://assets-proxy.anthropic.com/claude-ai/v2'

function readElectronVersion(app) {
  try {
    const file = path.join(app, 'Contents/Frameworks/Electron Framework.framework/Resources/Info.plist')
    let xml = fs.readFileSync(file, 'utf8')
    if (xml.startsWith('bplist')) xml = execFileSync('/usr/bin/plutil', ['-convert', 'xml1', '-o', '-', file], { encoding: 'utf8' })
    const version = xml.match(/<key>CFBundleVersion<\/key>\s*<string>([^<]+)<\/string>/)?.[1]
    return /^\d+\.\d+\.\d+$/.test(version || '') ? version : null
  } catch { return null }
}
function readReusableAsset(reuseRoot, relative, reference) {
  if (!reuseRoot || typeof relative !== 'string' || !/^\/assets\/[A-Za-z0-9_./-]+$/.test(relative) || relative.split('/').some(part => part === '.' || part === '..')) return null
  const version = path.posix.basename(relative).match(/[-.]([A-Za-z0-9_-]{8})\.[a-z0-9]+$/)?.[1]
  if (!version || !/[A-Z0-9_]/.test(version)) return null
  try {
    const root = fs.realpathSync(path.join(reuseRoot, 'vendor', 'frontend'))
    const file = fs.realpathSync(path.join(root, '.' + relative))
    if (!file.startsWith(root + path.sep)) return null
    const manifest = reference || JSON.parse(fs.readFileSync(path.join(reuseRoot, 'reference.json'), 'utf8'))
    const rows = (manifest.artifacts || []).filter(row => row.path === relative)
    if (rows.length !== 1 || !/^[a-f0-9]{64}$/.test(rows[0].sha256)) return null
    const bytes = fs.readFileSync(file)
    return bytes.length === rows[0].bytes && hash(bytes) === rows[0].sha256 ? bytes : null
  } catch { return null }
}

function assetReferences(text, current) {
  const pattern = /["'`](https:\/\/assets-proxy\.anthropic\.com\/claude-ai\/v2\/[^"'`]+|(?:\.\/|\/)?[A-Za-z0-9_./-]+\.(?:js|json|css|woff2?|ttf|svg|png|jpe?g|webp|gif|ico|mp3|wav))["'`]/g
  const refs = [...text.matchAll(pattern), ...text.matchAll(/url\(["']?([^\s)"']+)["']?\)/g)]
  const found = new Set()
  for (const match of refs) {
    const ref = match[1]
    const local = ref.startsWith(origin + '/') ? ref.slice(origin.length) : ref
    // CSS SVG fragments and JS template expressions are not downloadable assets.
    if (!/^(?:\.\/|\/)?[A-Za-z0-9_./-]+\.(?:js|json|css|woff2?|ttf|svg|png|jpe?g|webp|gif|ico|mp3|wav)$/.test(local)) continue
    const relative = local.startsWith('/') ? local : path.posix.resolve(path.posix.dirname(current), local)
    if (relative.endsWith('.json')) { const jsonHash = path.posix.basename(relative).match(/[-.]([A-Za-z0-9_-]{8})\.json$/)?.[1]; if (!jsonHash || !/[A-Z0-9_]/.test(jsonHash)) continue }
    if (relative.startsWith('/assets/') && !/^(meta|punctuation|invalid|entity|support|keyword|storage|constant)\./.test(path.posix.basename(relative))) found.add(relative)
  }
  return [...found]
}

async function extract(output, options = {}) {
  fs.mkdirSync(output, { recursive: true })
  const app = options.app || '/Applications/Claude.app'
  const electronVersion = readElectronVersion(app) || '44.7.0'
  const resources = path.join(app, 'Contents', 'Resources')
  const audit = path.join(output, 'evidence'); fs.mkdirSync(audit, { recursive: true })
  console.log('Extracting the installed desktop archive with REA 6.4.0…')
  const raw = execFileSync('npx', ['-y', 'rea-agents@6.4.0', 'extract-artifact', path.join(resources, 'app.asar'), '--integrity-policy', 'record-and-continue', '--json'], { encoding: 'utf8', maxBuffer: 20 * 1024 * 1024 })
  fs.writeFileSync(path.join(audit, 'rea-extraction.json'), raw)
  const evidence = JSON.parse(raw)
  if (!evidence.parameters?.output_root) throw new Error('REA did not return an extraction directory; see evidence/rea-extraction.json')
  const desktop = path.join(output, 'vendor', 'desktop')
  fs.cpSync(evidence.parameters.output_root, desktop, { recursive: true })
  require('./native-assets.cjs').copyNativeAssets(resources,output)
  await require('./locale-recover.cjs').recoverGatedLocales(options.profile||path.join(os.homedir(),'Library/Application Support/Claude'),output)
  // Secondary-window fonts and locale data are adjacent to the ASAR.
  for (const name of fs.readdirSync(resources)) if (name.endsWith('.json') || name === 'fonts') fs.cpSync(path.join(resources, name), path.join(output, 'vendor', 'resources', name), { recursive: true })
  const bundled = path.join(resources, 'ion-dist')
  const cache = inventory(options.cache || path.join(os.homedir(), 'Library/Application Support/Claude/Cache/Cache_Data'))
  const entries = [...cache.values()].filter(e => /\/index-[^/]+\.js$/.test(e.path)).sort((a, b) => b.mtime - a.mtime)
  if (!entries.length) throw new Error('No hosted frontend entry was cached. Open regular chat in Claude, then rerun extraction.')
  const entry = entries[0]
  const styles = [...cache.values()].filter(e => /\/shared-styles-[^/]+\.css$/.test(e.path)).sort((a, b) => b.mtime - a.mtime)
  if (!styles.length) throw new Error('The hosted frontend stylesheet is missing from the cache.')
  // The utility/theme sheet is linked by hosted HTML rather than imported by JavaScript.
  const theme = [...cache.values()].filter(e => e.path.endsWith('.css')).sort((a, b) => b.mtime - a.mtime).find(e => readBody(e.file).includes(Buffer.from('--font-open-dyslexic')))
  if (!theme) throw new Error('The hosted theme stylesheet is missing from the cache.')
  const target = path.join(output, 'vendor', 'frontend')
  // Copy bundled static images as fallback. Hosted files keep their own exact versioned names.
  for (const name of ['images', 'audio', '_frame-rt', 'i18n']) if (fs.existsSync(path.join(bundled, name))) fs.cpSync(path.join(bundled, name), path.join(target, name), { recursive: true })
  const artifacts = [], missing = [], visited = new Set(), pending = [entry.path, styles[0].path, theme.path]
  let reusableReference
  if (options.reuseRoot) try { reusableReference = JSON.parse(fs.readFileSync(path.join(options.reuseRoot, 'reference.json'), 'utf8')) } catch { reusableReference = { artifacts: [] } }
  function enqueueFrom(text, current) {
    for (const relative of assetReferences(text, current)) if (!visited.has(relative)) pending.push(relative)
  }
  while (pending.length) {
    const batch = []
    while (pending.length && batch.length < 8) {
      const relative = pending.shift()
      if (!visited.has(relative)) { visited.add(relative); batch.push(relative) }
    }
    await Promise.all(batch.map(async relative => {
    let bytes, source
    const cached = cache.get(relative)
    try {
      if (cached) { bytes = readBody(cached.file); source = 'local-static-cache' }
      else if ((bytes = readReusableAsset(options.reuseRoot, relative, reusableReference))) source = 'verified-previous-extraction'
      else {
        // Only this exact public static-asset origin is fetched; no account endpoints or credentials.
        // curl respects the machine's configured HTTP proxy; Node's built-in fetch may not.
        const result = await execFile('curl', ['--fail', '--silent', '--show-error', '--location', '--max-time', '20', origin + relative], { encoding: 'buffer', maxBuffer: 30 * 1024 * 1024 })
        bytes = result.stdout; source = 'public-static-cdn'
      }
      const file = path.resolve(target, '.' + relative)
      if (!file.startsWith(target + path.sep)) throw new Error('Asset escaped output directory')
      fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, bytes)
      artifacts.push({ path: relative, sha256: hash(bytes), bytes: bytes.length, source })
      if (/\.(js|css)$/.test(relative)) enqueueFrom(bytes.toString(), relative)
    } catch (error) { missing.push({ path: relative, error: String(error.stderr || error.message).trim() }) }
    }))
    if (visited.size % 200 < 8) console.log(`Recovered ${artifacts.length} static assets; ${missing.length} unavailable`)
  }
  const css = artifacts.filter(e => /\/shared-frame-[^/]+\.css$/.test(e.path)).map(e => e.path)
  const html = '<!doctype html><html lang="en" data-theme="claude" data-mode="light" data-color-version="v2" data-document-variant="full" data-density="comfortable" class="cds-root h-screen antialiased"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Claude Reference</title>' + [...new Set([...css, theme.path, styles[0].path])].map(file => `<link rel="stylesheet" href="${file}">`).join('') + `<script type="module" src="${entry.path}"></script></head><body><div id="root"></div><div id="portal-root"></div></body></html>`
  fs.writeFileSync(path.join(output, 'index.html'), html)
  for (const name of ['renderer-state.cjs','runtime-lock.cjs','live-sync-client.cjs','auto-sync.cjs','auto-assets.cjs','package-app.cjs','ui-preferences.cjs','session-presets.cjs','update-audit.cjs','sidebar-state.cjs','locale-recover.cjs','locale.cjs','code-stats.cjs','native.cjs','native-apps.cjs','native-computer.cjs','native-assets.cjs','native-computer-bridge.cjs','native-computer-mcp.cjs','storage-browser.cjs', 'stream-mux.cjs', 'services.cjs', 'chat-context.cjs', 'sidechat.cjs', 'projects.cjs', 'projects-mcp.cjs', 'integrations.cjs', 'integrations-mcp.cjs', 'integrations-oauth.cjs', 'cowork.cjs', 'cowork-import.cjs', 'routines.cjs', 'secondary.cjs', 'capture-browser.cjs', 'terminal.cjs', 'runner.cjs', 'browser.cjs', 'workspace.cjs', 'main.cjs', 'preload.cjs', 'adapter.cjs', 'capture.cjs', 'compare.cjs', 'cli.cjs', 'extract.cjs', 'cache.cjs', 'import.cjs', 'storage.cjs', 'storage-main.cjs', 'populated.cjs', 'README.md']) fs.copyFileSync(path.join(__dirname, name), path.join(output, name))
  let buildProps
  for (const name of fs.readdirSync(path.join(desktop, '.vite/build')).filter(name => name.endsWith('.js'))) {
    const match = fs.readFileSync(path.join(desktop, '.vite/build', name), 'utf8').match(/JSON\.parse\('(\{"commitHash":[^']+)'/)
    if (match) { buildProps = JSON.parse(match[1]); break }
  }
  const reference = { electronVersion, extractedAt: new Date().toISOString(), reaVersion: '6.4.0', appVersion: JSON.parse(fs.readFileSync(path.join(desktop, 'package.json'))).version, buildProps, entry: entry.path, entryCachedAt: new Date(entry.mtime).toISOString(), theme: theme.path, artifacts, missing, limitations: ['Compiled frontend modules, not recovered TypeScript source.', 'Backend and desktop operations use the editable local demo adapter.', 'Account state and feature flags can change which controls appear.'] }
  fs.writeFileSync(path.join(output, 'reference.json'), JSON.stringify(reference, null, 2))
  fs.writeFileSync(path.join(output, 'package.json'), JSON.stringify({ name: 'claude-reference-template', version: '0.1.0', private: true, main: 'main.cjs', scripts: { 'capture:browser': 'node cli.cjs capture-browser .', serve: 'HARNESS_DEMO=1 node cli.cjs serve .', start: 'HARNESS_DEMO=1 CLAUDE_REFERENCE_VISIBLE=1 electron .', import: 'node cli.cjs import .', capture: 'node cli.cjs capture .', 'capture:populated': 'node cli.cjs capture-populated .', compare: 'node cli.cjs compare .' }, dependencies:{'@modelcontextprotocol/sdk':'1.32.1','cron-parser':'5.10.2','cronstrue':'3.32.0'}, devDependencies: { electron: electronVersion, '@playwright/test': '1.64.0' } }, null, 2))
  console.log(`Reference saved to ${output}: ${artifacts.length} assets, ${missing.length} unavailable`)
  return reference
}
module.exports = { extract, assetReferences, readReusableAsset, readElectronVersion }
