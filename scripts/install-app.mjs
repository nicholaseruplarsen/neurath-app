#!/usr/bin/env node
import { chmodSync, copyFileSync, existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { devCheckoutOf, launcherScript } from './launcher.mjs'

const arg = (flag, fallback) => {
  const i = process.argv.indexOf(flag)
  return i >= 0 ? process.argv[i + 1] : fallback
}
const repo = resolve(import.meta.dirname, '..')
const checkout = resolve(arg('--checkout', devCheckoutOf(repo)))
const dest = resolve(arg('--dest', '/Applications'))
const app = join(dest, 'Neurath.app')
const contents = join(app, 'Contents')

if (!existsSync(join(checkout, 'package.json'))) {
  console.error(`${checkout} isn't a Neurath checkout (no package.json)`)
  process.exit(1)
}

const nodeBin = dirname(process.execPath)

const xml = (s) => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')

const launcher = launcherScript(checkout, nodeBin)

const plist = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleName</key><string>Neurath</string>
  <key>CFBundleDisplayName</key><string>Neurath</string>
  <key>CFBundleIdentifier</key><string>dev.neurath.launcher</string>
  <key>CFBundleExecutable</key><string>neurath</string>
  <key>CFBundleIconFile</key><string>icon</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleShortVersionString</key><string>1.0</string>
  <key>CFBundleVersion</key><string>1</string>
  <key>LSMinimumSystemVersion</key><string>12.0</string>
  <!-- The launcher exits at once; the Dock shows the running Neurath, with the same icon. -->
  <key>LSUIElement</key><true/>
  <key>LSArchitecturePriority</key><array><string>arm64</string><string>x86_64</string></array>
  <key>NeurathCheckout</key><string>${xml(checkout)}</string>
</dict>
</plist>
`

rmSync(app, { recursive: true, force: true })
mkdirSync(join(contents, 'MacOS'), { recursive: true })
mkdirSync(join(contents, 'Resources'), { recursive: true })
writeFileSync(join(contents, 'Info.plist'), plist)
writeFileSync(join(contents, 'MacOS', 'neurath'), launcher)
chmodSync(join(contents, 'MacOS', 'neurath'), 0o755)
copyFileSync(join(repo, 'build', 'icon.icns'), join(contents, 'Resources', 'icon.icns'))
console.log(`Installed ${app}, starting Neurath from ${checkout}`)
