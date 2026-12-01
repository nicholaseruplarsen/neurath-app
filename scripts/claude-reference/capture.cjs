const fs = require('node:fs'), path = require('node:path')
const { _electron } = require('@playwright/test')
const DEFAULT_ROUTES = ['/new', '/code', '/task/new', '/recents', '/projects', '/artifacts', '/settings/general', '/settings/capabilities', '/settings/account', '/settings/data-privacy-controls', '/settings/billing', '/settings/usage', '/settings/connectors', '/settings/claude-code', '/settings/cowork', '/settings/desktop', '@about', '@quick', '@find', '@buddy', '@consent']
async function capture(template, output, routes = DEFAULT_ROUTES) {
  fs.mkdirSync(output, { recursive: true })
  const results = [], observations = {}
  // Each surface gets a clean profile, avoiding state leaking between routes.
  for (const target of routes) {
    const { route, action, label } = typeof target === 'string' ? { route: target } : target
    const secondary = route.startsWith('@'), name = (target.name || route).replace(/^[\/@]/, '').replace(/[^a-zA-Z0-9_-]/g, '-') || 'home'
    const errors = []
    const application = await _electron.launch({ args: [path.join(template, 'main.cjs'), '--force-device-scale-factor=1', '--force-color-profile=srgb', '--disable-lcd-text', '--font-render-hinting=none'], env: { ...process.env, HARNESS_DEMO: '1', REFERENCE_BACKEND: 'offline', CLAUDE_REFERENCE_VISIBLE: '0', REFERENCE_ROUTE: secondary ? '/new' : route, REFERENCE_WINDOW: secondary ? route.slice(1) : '' }, timeout: 30000 })
    try {
      const page = await application.firstWindow()
      page.on('pageerror', error => errors.push(error.stack || error.message))
      page.on('console', message => { if (message.type() === 'error' && !message.text().startsWith('Failed to load resource')) errors.push(message.text()) })
      await page.waitForFunction(() => (document.body.innerText?.trim().length || 0) > 10 || !!document.querySelector('input,textarea'), undefined, { timeout: 20000 })
      await page.evaluate(() => document.fonts.ready)
      await page.waitForTimeout(1500)
      if (action === 'tools') {
        const summary = page.getByText(/^Ran (?:a command|\d)/).first()
        await summary.click({ timeout: 5000 })
        await page.waitForTimeout(500)
      }
      const snapshot = await page.evaluate(() => {
        const rootStyle = getComputedStyle(document.documentElement), tokens = {}
        for (const property of rootStyle) if (property.startsWith('--')) tokens[property] = rootStyle.getPropertyValue(property).trim()
        const fields = ['fontFamily', 'fontSize', 'fontWeight', 'lineHeight', 'letterSpacing', 'color', 'backgroundColor', 'borderColor', 'borderRadius', 'padding', 'gap', 'boxShadow']
        const elements = [...document.querySelectorAll('button,input,textarea,[contenteditable],nav,aside,main,h1,h2,h3,[role="dialog"],[role="tab"],[data-cds]')].filter(element => element.getBoundingClientRect().width && element.getBoundingClientRect().height).map(element => {
          const rect = element.getBoundingClientRect(), style = getComputedStyle(element)
          return { tag: element.tagName, role: element.getAttribute('role'), label: element.getAttribute('aria-label'), text: element.textContent?.trim().slice(0, 300), class: element.className, rect: { x: rect.x, y: rect.y, width: rect.width, height: rect.height }, style: Object.fromEntries(fields.map(field => [field, style[field]])) }
        })
        return { url: location.href, text: document.body.innerText, tokens, elements, loadingIndicators: document.querySelectorAll('[aria-label="Loading"],[role="progressbar"]').length }
      })
      await page.mouse.move(0, 0)
      await page.screenshot({ path: path.join(output, name + '.png'), scale: 'css', animations: 'disabled' })
      fs.writeFileSync(path.join(output, name + '.json'), JSON.stringify(snapshot, null, 2))
      observations[name] = await page.evaluate(() => window.claudeReference.observations())
      const failed = /This page ran into a problem|Can’t reach Claude|Couldn.t load this\./.test(snapshot.text)
      results.push({ route, label, finalUrl: snapshot.url, screenshot: name + '.png', metrics: name + '.json', rendered: !failed, loadingIndicators: snapshot.loadingIndicators, errors })
      console.log(`${failed ? 'NEEDS ADAPTER' : 'CAPTURED'} ${route}`)
    } catch (error) { results.push({ route, label, rendered: false, errors: [...errors, error.message] }); console.log(`FAILED ${route}: ${error.message}`) }
    finally { await application.close() }
  }
  fs.writeFileSync(path.join(output, 'observations.json'), JSON.stringify(observations, null, 2))
  fs.writeFileSync(path.join(output, 'coverage.json'), JSON.stringify(results, null, 2))
  const escape = value => String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('"', '&quot;')
  fs.writeFileSync(path.join(output, 'index.html'), '<!doctype html><meta charset="utf-8"><title>Claude reference captures</title><style>body{font:15px system-ui;margin:32px;background:#faf9f6}article{margin:32px 0}img{width:min(100%,1100px);border:1px solid #ddd}code{color:#555}</style><h1>Claude reference captures</h1><p>Original compiled UI with isolated local services. Failed surfaces need adapter contracts listed in observations.json. Rendering does not prove parity with a live account. Errors and redirects are reported in coverage.json.</p>' + results.map(result => `<article><h2>${escape(result.label || result.route)} · ${result.rendered ? 'rendered' : 'needs adapter'}</h2>${result.screenshot ? `<a href="${result.metrics}">DOM measurements and design tokens</a><p><img src="${result.screenshot}"></p>` : ''}<code>${escape(result.errors.join('\n'))}</code></article>`).join(''))
  return results
}
module.exports = { capture, DEFAULT_ROUTES }
