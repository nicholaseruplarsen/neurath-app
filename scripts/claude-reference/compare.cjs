const fs = require('node:fs'), path = require('node:path')
const { _electron } = require('@playwright/test')
async function compare(template, expected, actual, output) {
  fs.mkdirSync(output, { recursive: true })
  const names = fs.readdirSync(expected).filter(name => name.endsWith('.png'))
  const application = await _electron.launch({ args: [path.join(template, 'main.cjs')], env: { ...process.env, HARNESS_DEMO: '1', CLAUDE_REFERENCE_VISIBLE: '0' } })
  let report
  try {
    report = await application.evaluate(({ nativeImage }, jobs) => {
      return jobs.map(({ name, expected, actual }) => {
        const a = nativeImage.createFromPath(expected), b = nativeImage.createFromPath(actual)
        const size = a.getSize(), other = b.getSize()
        if (b.isEmpty() || size.width !== other.width || size.height !== other.height) return { name, error: b.isEmpty() ? 'Missing candidate' : 'Dimensions differ', expected: size, actual: other }
        const left = a.toBitmap(), right = b.toBitmap(), diff = left.constructor.from(left)
        let changed = 0
        for (let i = 0; i < left.length; i += 4) {
          const different = [0, 1, 2, 3].some(c => Math.abs(left[i + c] - right[i + c]) > 16)
          if (different) { changed++; diff[i] = 40; diff[i + 1] = 40; diff[i + 2] = 240; diff[i + 3] = 255 }
          else { const gray = Math.round((left[i] + left[i + 1] + left[i + 2]) / 3); diff[i] = diff[i + 1] = diff[i + 2] = Math.round(gray * .35 + 255 * .65); diff[i + 3] = 255 }
        }
        const png = nativeImage.createFromBitmap(diff, size).toPNG().toString('base64')
        return { png, name, changedPixels: changed, totalPixels: size.width * size.height, changedRatio: changed / (size.width * size.height), diff: name }
      })
    }, names.map(name => ({ name, expected: path.join(expected, name), actual: path.join(actual, name) })))
    for (const item of report) if (item.png) { fs.writeFileSync(path.join(output, item.name), Buffer.from(item.png, 'base64')); delete item.png }
  } finally { await application.close() }
  fs.writeFileSync(path.join(output, 'comparison.json'), JSON.stringify(report, null, 2))
  fs.writeFileSync(path.join(output, 'index.html'), '<!doctype html><meta charset="utf-8"><title>Reference differences</title><style>body{font:15px system-ui;margin:32px}img{max-width:100%}</style><h1>Reference differences</h1><p>Red pixels differ by more than 16/255 in a channel. This is a visual comparison, not a behavioral parity test.</p>' + report.map(r => `<h2>${r.name} · ${r.error || (r.changedRatio * 100).toFixed(3) + '% changed'}</h2>${r.diff ? `<img src="${r.diff}">` : ''}`).join(''))
  console.log(JSON.stringify(report.map(({ name, changedRatio, error }) => ({ name, changedRatio, error })), null, 2))
  return report
}
module.exports = { compare }
