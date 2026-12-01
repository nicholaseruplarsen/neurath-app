#!/usr/bin/env node
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { launchChromium } from './chromium.mjs'

const build = resolve(import.meta.dirname, '../build')
const svg = readFileSync(join(build, 'icon.svg'), 'utf8')
const set = join(mkdtempSync(join(tmpdir(), 'neurath-icon-')), 'icon.iconset')
execFileSync('mkdir', ['-p', set])

const browser = await launchChromium()
try {
  const page = await browser.newPage()
  const render = async (px, file) => {
    await page.setViewportSize({ width: px, height: px })
    await page.setContent(`<html><body style="margin:0;background:transparent">${svg.replace('width="1024" height="1024"', `width="${px}" height="${px}"`)}</body></html>`)
    await page.screenshot({ path: file, omitBackground: true, clip: { x: 0, y: 0, width: px, height: px } })
  }
  for (const size of [16, 32, 128, 256, 512]) {
    await render(size, join(set, `icon_${size}x${size}.png`))
    await render(size * 2, join(set, `icon_${size}x${size}@2x.png`))
  }
  await render(1024, join(build, 'icon.png'))
} finally {
  await browser.close()
}
execFileSync('iconutil', ['-c', 'icns', set, '-o', join(build, 'icon.icns')])
rmSync(resolve(set, '..'), { recursive: true, force: true })
console.log(`Wrote ${join(build, 'icon.png')} and ${join(build, 'icon.icns')}`)
