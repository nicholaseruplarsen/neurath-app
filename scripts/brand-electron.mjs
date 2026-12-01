import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { cpSync, existsSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { devCheckoutOf, launcherScript } from './launcher.mjs'

export function readAsar(buf) {
  const headerSize = buf.readUInt32LE(4)
  const index = JSON.parse(buf.subarray(16, 16 + buf.readUInt32LE(12)).toString())
  const files = new Map()
  const walk = (node, prefix) => {
    for (const [name, entry] of Object.entries(node.files)) {
      if (entry.files) walk(entry, `${prefix}${name}/`)
      else if (entry.unpacked || entry.link) throw new Error(`${prefix}${name}: unpacked and linked files aren't supported`)
      else files.set(`${prefix}${name}`, buf.subarray(8 + headerSize + Number(entry.offset), 8 + headerSize + Number(entry.offset) + entry.size))
    }
  }
  walk(index, '')
  return files
}

export function writeAsar(files) {
  const index = { files: {} }
  let offset = 0
  for (const [path, data] of files) {
    const parts = path.split('/')
    let dir = index
    for (const part of parts.slice(0, -1)) dir = dir.files[part] ??= { files: {} }
    const hash = createHash('sha256').update(data).digest('hex')
    dir.files[parts.at(-1)] = { size: data.length, offset: String(offset), integrity: { algorithm: 'SHA256', hash, blockSize: 4 * 1024 * 1024, blocks: [hash] } }
    offset += data.length
  }
  const json = Buffer.from(JSON.stringify(index))
  const padded = Math.ceil(json.length / 4) * 4
  const header = Buffer.alloc(16 + padded)
  header.writeUInt32LE(4, 0)
  header.writeUInt32LE(8 + padded, 4)
  header.writeUInt32LE(4 + padded, 8)
  header.writeUInt32LE(json.length, 12)
  json.copy(header, 16)
  return Buffer.concat([header, ...files.values()])
}

const dockLaunch = `// Added by Neurath's scripts/brand-electron.mjs. Opened with no app to run (from the Dock or Finder), start
// Neurath from its checkout with the launcher beside this archive, and quit. Otherwise Electron's default app.
import { app } from 'electron/main'
import { spawn } from 'node:child_process'
import { join } from 'node:path'

const args = process.argv.slice(1)
const asked = /^(-v|--version|-i|--interactive|-repl|-a|--abi|-r|--require|--app=.*)$/
if (args.every((a) => a.startsWith('-') && !asked.test(a))) {
  spawn('/bin/sh', [join(process.resourcesPath, 'neurath-launch.sh')], { detached: true, stdio: 'ignore' }).unref()
  app.exit(0)
} else {
  import('./main.js')
}
`

export function addDockLaunch(resources, checkout, nodeBin) {
  const asar = join(resources, 'default_app.asar')
  const files = readAsar(readFileSync(asar))
  const pkg = JSON.parse(files.get('package.json').toString())
  if (pkg.main !== 'neurath-dock.js') {
    if (pkg.main !== 'main.js') throw new Error(`Electron's default app starts at ${pkg.main}, not main.js`)
    files.set('package.json', Buffer.from(JSON.stringify({ ...pkg, main: 'neurath-dock.js' }, null, 2)))
  }
  files.set('neurath-dock.js', Buffer.from(dockLaunch))
  rmSync(asar)
  writeFileSync(asar, writeAsar(files))
  const launcher = join(resources, 'neurath-launch.sh')
  rmSync(launcher, { force: true })
  writeFileSync(launcher, launcherScript(checkout, nodeBin), { mode: 0o755 })
}

export const BUNDLE_ID = 'dev.neurath.app'

export function brandedElectron(repo, name = 'Neurath') {
  if (process.platform !== 'darwin') return null
  const electron = join(repo, 'node_modules/electron')
  const source = join(electron, 'dist/Electron.app')
  const icon = join(repo, 'build/icon.icns')
  if (!existsSync(source) || !existsSync(icon)) return null
  const version = JSON.parse(readFileSync(join(electron, 'package.json'), 'utf8')).version
  const checkout = devCheckoutOf(dirname(realpathSync(join(repo, 'node_modules'))))
  const nodeBin = dirname(process.execPath)
  const made = createHash('sha256').update(readFileSync(icon)).update(dockLaunch).update(launcherScript(checkout, nodeBin)).digest('hex').slice(0, 16)
  const stamp = `${name} ${version} ${made} ${BUNDLE_ID}`
  const app = join(repo, 'node_modules/.neurath', `${name}.app`)
  const executable = join(app, 'Contents/MacOS/Electron')
  const stampFile = join(app, 'Contents/neurath-brand')
  if (existsSync(stampFile) && readFileSync(stampFile, 'utf8') === stamp && existsSync(executable)) return executable

  const building = `${app}.${process.pid}.tmp`
  rmSync(building, { recursive: true, force: true })
  mkdirSync(dirname(app), { recursive: true })
  try {
    execFileSync('cp', ['-Rc', source, building])
  } catch {
    cpSync(source, building, { recursive: true, verbatimSymlinks: true })
  }
  const plist = join(building, 'Contents/Info.plist')
  for (const key of ['CFBundleName', 'CFBundleDisplayName']) execFileSync('plutil', ['-replace', key, '-string', name, plist])
  execFileSync('plutil', ['-replace', 'CFBundleIdentifier', '-string', BUNDLE_ID, plist])
  cpSync(icon, join(building, 'Contents/Resources/electron.icns'))
  addDockLaunch(join(building, 'Contents/Resources'), checkout, nodeBin)
  writeFileSync(join(building, 'Contents/neurath-brand'), stamp)
  execFileSync('codesign', ['--force', '--deep', '--sign', '-', building], { stdio: 'ignore' })
  rmSync(app, { recursive: true, force: true })
  renameSync(building, app)
  try {
    execFileSync('/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister', ['-f', app])
  } catch {
  }
  return executable
}
