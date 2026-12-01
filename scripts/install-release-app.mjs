#!/usr/bin/env node
import { chmodSync, copyFileSync, existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { infoPlist, launcher, variant } from './release-app.mjs'

const arg = (flag, fallback) => {
  const i = process.argv.indexOf(flag)
  return i >= 0 ? process.argv[i + 1] : fallback
}
const checkout = resolve(arg('--checkout', resolve(import.meta.dirname, '..')))
const v = variant(arg('--variant', 'app'))
const app = join(resolve(arg('--dest', '/Applications')), `${v.name}.app`)
const contents = join(app, 'Contents')

if (process.platform !== 'darwin' && !process.argv.includes('--dest')) {
  console.error('The launcher app is for macOS. Elsewhere, run node_modules/.bin/electron . from the checkout.')
  process.exit(1)
}
if (!existsSync(join(checkout, 'package.json'))) {
  console.error(`${checkout} isn't a Neurath checkout (no package.json)`)
  process.exit(1)
}
if (!existsSync(join(checkout, 'out', 'main', 'index.js'))) console.warn(`Note: ${checkout} isn't built yet; run npm run build before opening the app.`)

rmSync(app, { recursive: true, force: true })
mkdirSync(join(contents, 'MacOS'), { recursive: true })
mkdirSync(join(contents, 'Resources'), { recursive: true })
writeFileSync(join(contents, 'Info.plist'), infoPlist(v, checkout))
writeFileSync(join(contents, 'MacOS', v.exe), launcher(v, checkout, dirname(process.execPath)))
chmodSync(join(contents, 'MacOS', v.exe), 0o755)
copyFileSync(join(checkout, 'build', 'icon.icns'), join(contents, 'Resources', 'icon.icns'))
console.log(`Installed ${app}, starting ${v.name} from ${checkout}`)
