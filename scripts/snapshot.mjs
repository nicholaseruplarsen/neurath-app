#!/usr/bin/env node

import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

export const SNAPSHOTS = process.env.HARNESS_SNAPSHOTS_DIR || join(homedir(), '.neurath', 'snapshots')
export const pendingDir = (branch) => join(SNAPSHOTS, 'pending', branch.replace(/[^\w.-]+/g, '-'))
const MAX_BYTES = 1_500_000
const MAX_INLINE = 48_000

const git = (args, opts = {}) => execFileSync('git', args, { encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'], ...opts }).trim()

export function pendingFor(branch) {
  const dir = pendingDir(branch)
  try {
    const meta = JSON.parse(readFileSync(join(dir, 'meta.json'), 'utf8'))
    return meta.items?.length ? { dir, meta } : null
  } catch {
    return null
  }
}

export function pushSnapshots(root, branch, pr, title) {
  const found = pendingFor(branch)
  if (!found) return null
  const { dir, meta } = found
  const files = readdirSync(dir).filter((f) => f.endsWith('.html'))
  const full = { ...meta, pr, title, branch, pushedAt: new Date().toISOString() }
  const blob = (input) => git(['hash-object', '-w', '--stdin'], { cwd: root, input })
  const entries = [`100644 blob ${blob(JSON.stringify(full, null, 2) + '\n')}\tmeta.json`, ...files.map((f) => `100644 blob ${git(['hash-object', '-w', join(dir, f)], { cwd: root })}\t${f}`)]
  const tree = git(['mktree'], { cwd: root, input: entries.join('\n') + '\n' })
  const commit = git(['commit-tree', tree, '-m', `Before/after snapshots for #${pr}`], { cwd: root })
  const ref = `refs/snapshots/${pr}`
  git(['push', '-q', 'origin', `+${commit}:${ref}`], { cwd: root })
  git(['update-ref', ref, commit], { cwd: root })
  const kept = join(SNAPSHOTS, String(pr))
  rmSync(kept, { recursive: true, force: true })
  mkdirSync(dirname(kept), { recursive: true })
  spawnSync('cp', ['-R', dir, kept])
  writeFileSync(join(kept, 'meta.json'), JSON.stringify(full, null, 2) + '\n')
  return ref
}

async function serialize({ selector, maxInline }) {
  const el = document.querySelector(selector)
  if (!el) return { missing: true }
  const rect = el.getBoundingClientRect()
  const ancestors = []
  for (let p = el.parentElement; p && p !== document.body && p !== document.documentElement; p = p.parentElement) ancestors.unshift(p)
  const targets = [document.documentElement, document.body, ...ancestors]
  const dataUrl = async (url) => {
    try {
      if (url.startsWith('data:')) return url.length <= maxInline * 1.4 ? url : null
      const r = await fetch(url)
      if (!r.ok) return null
      const b = await r.blob()
      if (b.size > maxInline) return null
      return await new Promise((ok) => {
        const fr = new FileReader()
        fr.onload = () => ok(String(fr.result))
        fr.onerror = () => ok(null)
        fr.readAsDataURL(b)
      })
    } catch {
      return null
    }
  }
  const splitList = (s) => {
    const out = []
    let depth = 0
    let cur = ''
    for (const ch of s) {
      if (ch === '(' || ch === '[') depth++
      else if (ch === ')' || ch === ']') depth--
      if (ch === ',' && depth === 0) {
        out.push(cur)
        cur = ''
      } else cur += ch
    }
    return [...out, cur]
  }
  const STATE = /::?(hover|focus-visible|focus-within|focus|active|visited|link|checked|placeholder-shown|before|after|placeholder|selection|marker|backdrop|first-line|first-letter|file-selector-button|-webkit-[\w-]+|-moz-[\w-]+)(\([^)]*\))?/g
  const THEME = /\[data-theme(?:[~|^$*]?=(?:"[^"]*"|'[^']*'|[^\]]*))?\]/g
  const loose = (part) => {
    let s = part.replace(STATE, '').replace(THEME, '').trim()
    if (!s || /[>+~]$/.test(s)) s += '*'
    return s
  }
  const applies = (selectorText) => {
    for (const part of splitList(selectorText)) {
      const s = loose(part)
      try {
        if (el.matches(s) || el.querySelector(s) || targets.some((t) => t.matches(s))) return true
      } catch {
        return true
      }
    }
    return false
  }
  const urls = new Set()
  const header = (rule) => rule.cssText.slice(0, rule.cssText.indexOf('{')).trim()
  const fontFace = (rule) => {
    const family = rule.style.getPropertyValue('font-family')
    const locals = (rule.style.getPropertyValue('src').match(/local\([^)]*\)/g) ?? []).join(', ')
    const rest = [...rule.style].filter((p) => p !== 'src').map((p) => `${p}: ${rule.style.getPropertyValue(p)};`).join(' ')
    return `@font-face { ${rest} src: ${locals || `local(${family})`}; }`
  }
  const SHORTHANDS = ['font', 'background', 'border', 'border-top', 'border-right', 'border-bottom', 'border-left', 'border-color', 'border-width', 'border-style', 'border-radius', 'margin', 'padding', 'inset', 'outline', 'transition', 'animation', 'flex', 'flex-flow', 'grid', 'grid-template', 'grid-area', 'grid-row', 'grid-column', 'gap', 'place-items', 'place-content', 'place-self', 'overflow', 'text-decoration', 'list-style', 'columns', 'mask', 'border-block', 'border-inline', 'margin-block', 'margin-inline', 'padding-block', 'padding-inline', 'inset-block', 'inset-inline', 'font-variant', 'scroll-margin', 'scroll-padding']
  const rawCss = []
  for (const sheet of document.styleSheets) {
    if (sheet.ownerNode?.tagName === 'STYLE') rawCss.push(sheet.ownerNode.textContent ?? '')
    else if (sheet.href)
      try {
        const r = await fetch(sheet.href)
        if (r.ok) rawCss.push(await r.text())
      } catch {}
  }
  const normSel = (s) => s.replace(/"/g, "'").replace(/\s*([,>+~])\s*/g, '$1').replace(/\s+/g, ' ').trim()
  const rawBlocks = new Map()
  for (const m of rawCss.join('\n').replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const k = normSel(m[1])
    rawBlocks.set(k, [...(rawBlocks.get(k) ?? []), m[2]])
  }
  const rawShorthands = (selector) => {
    const out = []
    for (const block of rawBlocks.get(normSel(selector)) ?? [])
      for (const m of block.matchAll(/(?:^|;)\s*([a-z-]+)\s*:\s*([^;]*var\([^;]*)/g)) if (SHORTHANDS.includes(m[1])) out.push(`${m[1]}: ${m[2].trim()};`)
    return out
  }
  const ruleText = (rule) => {
    const st = rule.style
    const props = [...st]
    if (!props.some((p) => st.getPropertyValue(p) === '') || rule.cssRules?.length) return rule.cssText
    const decl = (p) => `${p}: ${st.getPropertyValue(p)}${st.getPropertyPriority(p) ? ' !important' : ''};`
    const shorts = [...new Set([...SHORTHANDS.filter((s) => st.getPropertyValue(s).includes('var(')).map(decl), ...rawShorthands(rule.selectorText)])]
    return `${rule.selectorText} { ${[...shorts, ...props.filter((p) => st.getPropertyValue(p) !== '').map(decl)].join(' ')} }`
  }
  const walk = (rules) => {
    const out = []
    for (const rule of rules) {
      if (rule instanceof CSSStyleRule) {
        if (applies(rule.selectorText)) out.push(ruleText(rule))
      } else if (rule instanceof CSSImportRule) {
        try {
          if (rule.styleSheet) out.push(...walk(rule.styleSheet.cssRules))
        } catch {}
      } else if (rule instanceof CSSFontFaceRule) out.push(fontFace(rule))
      else if (rule instanceof CSSKeyframesRule || (typeof CSSPropertyRule !== 'undefined' && rule instanceof CSSPropertyRule)) out.push(rule.cssText)
      else if ('cssRules' in rule && rule.cssRules) {
        const inner = walk(rule.cssRules)
        if (inner.length) out.push(`${header(rule)} {\n${inner.join('\n')}\n}`)
      } else out.push(rule.cssText)
    }
    return out
  }
  const css = []
  for (const sheet of document.styleSheets) {
    try {
      css.push(...walk(sheet.cssRules))
    } catch {}
  }
  let text = css.join('\n')
  for (const m of text.matchAll(/url\(\s*(['"]?)([^'")]+)\1\s*\)/g)) urls.add(m[2])
  const inlined = new Map()
  for (const u of urls) inlined.set(u, await dataUrl(new URL(u, document.baseURI).href))
  text = text.replace(/url\(\s*(['"]?)([^'")]+)\1\s*\)/g, (all, _q, u) => (inlined.get(u) ? `url("${inlined.get(u)}")` : 'none'))

  const clone = el.cloneNode(true)
  const live = [el, ...el.querySelectorAll('*')]
  const copy = [clone, ...clone.querySelectorAll('*')]
  for (let i = 0; i < live.length; i++) {
    const a = live[i]
    const b = copy[i]
    if (!b) continue
    if (a instanceof HTMLInputElement) {
      if (a.type === 'checkbox' || a.type === 'radio') a.checked ? b.setAttribute('checked', '') : b.removeAttribute('checked')
      else if (a.type !== 'password' && a.type !== 'file') b.setAttribute('value', a.value)
    } else if (a instanceof HTMLTextAreaElement) b.textContent = a.value
    else if (a instanceof HTMLSelectElement) [...b.options].forEach((o, j) => (j === a.selectedIndex ? o.setAttribute('selected', '') : o.removeAttribute('selected')))
    else if (a instanceof HTMLCanvasElement) {
      let src = null
      try {
        src = a.toDataURL('image/png')
      } catch {}
      const img = document.createElement('img')
      for (const at of a.attributes) img.setAttribute(at.name, at.value)
      img.style.width = `${a.getBoundingClientRect().width}px`
      img.style.height = `${a.getBoundingClientRect().height}px`
      if (src && src.length <= maxInline * 4) img.setAttribute('src', src)
      b.replaceWith(img)
    } else if (a instanceof HTMLImageElement) {
      const src = a.currentSrc || a.src ? await dataUrl(a.currentSrc || a.src) : null
      b.removeAttribute('srcset')
      if (src) b.setAttribute('src', src)
      else {
        b.removeAttribute('src')
        b.setAttribute('style', `${b.getAttribute('style') ?? ''};width:${a.width}px;height:${a.height}px;background:rgba(127,127,127,.15)`)
      }
    } else if (a instanceof HTMLIFrameElement || a instanceof HTMLVideoElement || a instanceof HTMLAudioElement || a instanceof HTMLObjectElement || a instanceof HTMLEmbedElement) {
      const box = document.createElement('div')
      const r = a.getBoundingClientRect()
      box.setAttribute('style', `width:${r.width}px;height:${r.height}px;background:rgba(127,127,127,.15);display:grid;place-items:center;font:12px system-ui;opacity:.7`)
      box.textContent = `(${a.tagName.toLowerCase()} not captured)`
      b.replaceWith(box)
    }
  }
  const refs = new Set()
  for (const u of clone.querySelectorAll('use')) {
    const h = u.getAttribute('href') ?? u.getAttribute('xlink:href') ?? ''
    if (h.startsWith('#') && !clone.querySelector(h)) refs.add(h)
  }
  for (const n of [clone, ...clone.querySelectorAll('*')]) {
    for (const at of [...n.attributes]) {
      if (/^on/i.test(at.name) || (/^(href|src|action|formaction|xlink:href)$/i.test(at.name) && /^\s*javascript:/i.test(at.value))) n.removeAttribute(at.name)
      else if (at.name === 'style' && /url\(/.test(at.value)) n.setAttribute('style', at.value.replace(/url\(\s*(['"]?)([^'")]+)\1\s*\)/g, (all, _q, u) => (u.startsWith('data:') ? all : 'none')))
    }
  }
  clone.querySelectorAll('script, link, meta, base, noscript, template').forEach((n) => n.remove())
  const cs = getComputedStyle(el)
  const floating = cs.position === 'fixed' || cs.position === 'absolute' || cs.position === 'sticky'
  clone.setAttribute('style', `${clone.getAttribute('style') ?? ''};width:${rect.width}px;height:${rect.height}px;min-width:0;min-height:0;max-width:none;max-height:none;margin:0;flex:none${floating ? ';position:relative;inset:auto;transform:none' : ''}`)
  const defs = [...refs].map((h) => document.querySelector(h)?.outerHTML ?? '').join('')
  let bg = 'transparent'
  for (const n of [el, ...[...ancestors].reverse(), document.body, document.documentElement]) {
    const c = getComputedStyle(n).backgroundColor
    if (c && c !== 'transparent' && !/rgba\(.*,\s*0\)$/.test(c)) {
      bg = c
      break
    }
  }
  const attrs = (n) => [...n.attributes].filter((a) => !/^on/i.test(a.name) && a.name !== 'style').map((a) => ` ${a.name}="${a.value.replace(/&/g, '&amp;').replace(/"/g, '&quot;')}"`).join('')
  const open = ancestors.map((a) => `<${a.tagName.toLowerCase()}${attrs(a)} data-snap-wrap>`).join('')
  const close = [...ancestors].reverse().map((a) => `</${a.tagName.toLowerCase()}>`).join('')
  const wrap = '[data-snap-wrap]{display:block!important;position:static!important;width:auto!important;height:auto!important;min-width:0!important;min-height:0!important;max-width:none!important;max-height:none!important;overflow:visible!important;transform:none!important;margin:0!important;padding:0!important;border:0!important;inset:auto!important;box-shadow:none!important;opacity:1!important;visibility:visible!important}'
  const page = `<style>${text}</style><style>${wrap}html,body{height:auto!important;min-height:100%!important;overflow:auto!important;position:static!important}body{margin:0!important;padding:16px!important;background:${bg}!important}</style>`
  const html = `<!doctype html><html${attrs(document.documentElement)}><head><meta charset="utf-8">${page}</head><body${attrs(document.body)}>${open}${clone.outerHTML}${close}${defs ? `<svg width="0" height="0" style="position:absolute" aria-hidden="true">${defs}</svg>` : ''}</body></html>`
  return { html: html.replace(/<script[\s\S]*?<\/script>/gi, ''), width: Math.round(rect.width), height: Math.round(rect.height), theme: document.documentElement.dataset.theme ?? null }
}

function address(arg) {
  const printed = execFileSync('node', [join(import.meta.dirname, 'browser.mjs'), ...(arg ? [arg] : [])], { encoding: 'utf8' })
  const url = printed.match(/https?:\/\/\S+bridge=\S+/)?.[0]
  if (!url) throw new Error(`npm run browser printed no address:\n${printed}`)
  return url.replace(/#.*$/, '')
}

function devCheckout(root) {
  try {
    const p = JSON.parse(readFileSync(join(homedir(), '.neurath', 'preview.json'), 'utf8'))
    if (p.branch === 'dev' && existsSync(p.root)) return p.root
  } catch {}
  const list = git(['worktree', 'list', '--porcelain'], { cwd: root })
  return list.split('\n\n').find((b) => /^branch refs\/heads\/dev$/m.test(b))?.match(/^worktree (.+)$/m)?.[1] ?? null
}

function beforeSource(root) {
  const base = git(['merge-base', 'HEAD', 'origin/dev'], { cwd: root })
  const mine = [...new Set([...git(['diff', '--name-only', base], { cwd: root }).split('\n'), ...git(['ls-files', '--others', '--exclude-standard'], { cwd: root }).split('\n')])].filter((f) => f.startsWith('src/'))
  const dev = devCheckout(root)
  if (dev && (!mine.length || spawnSync('git', ['diff', '--quiet', 'HEAD', '--', ...mine], { cwd: dev }).status === 0) && !mine.some((f) => existsSync(join(dev, f)) && !git(['ls-files', f], { cwd: dev }))) return { target: 'dev', cleanup: () => {} }
  const tmp = join(homedir(), '.neurath', 'cache', `snapshot-base-${base.slice(0, 10)}`)
  if (!existsSync(tmp)) {
    git(['worktree', 'add', '-q', '--detach', tmp, base], { cwd: root })
    symlinkSync(realNodeModules(root), join(tmp, 'node_modules'))
  }
  return {
    target: tmp,
    cleanup: () => {
      spawnSync('node', [join(import.meta.dirname, 'browser.mjs'), tmp, '--stop'], { stdio: 'ignore' })
      spawnSync('git', ['worktree', 'remove', '--force', tmp], { cwd: root, stdio: 'ignore' })
    }
  }
}
const realNodeModules = (root) => execFileSync('realpath', [join(root, 'node_modules')], { encoding: 'utf8' }).trim()

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

async function openPage(browser, url, route, { w, h }) {
  const page = await browser.newPage({ viewport: { width: w, height: h }, reducedMotion: 'reduce' })
  const calls = { pending: 0, quietSince: Date.now() }
  const isCall = (r) => r.url().includes('/__bridge/call')
  page.on('request', (r) => isCall(r) && calls.pending++)
  const done = (r) => isCall(r) && --calls.pending === 0 && (calls.quietSince = Date.now())
  page.on('requestfinished', done)
  page.on('requestfailed', done)
  await page.goto(url + route, { waitUntil: 'load' })
  await page.waitForFunction(() => window.neurath, null, { timeout: 20_000 })
  return { page, calls }
}

async function settle({ page, calls }, maxMs = 2500) {
  for (const until = Date.now() + maxMs; Date.now() < until && (calls.pending > 0 || Date.now() - calls.quietSince < 1200); ) await page.waitForTimeout(150)
}

export async function capturePair(browser, { beforeUrl, afterUrl, route, selector, w = 1400, h = 900 }, onAfter) {
  const after = openPage(browser, afterUrl, route, { w, h }).then(async (p) => {
    const found = await p.page.waitForSelector(selector, { timeout: 60_000 }).then(() => true, () => false)
    if (found) await settle(p)
    return { ...p, found }
  })
  const before = openPage(browser, beforeUrl, route, { w, h }).then(async (p) => {
    const gone = after.then(() => sleep(3000), () => undefined).then(() => false)
    const found = await Promise.race([p.page.waitForSelector(selector, { timeout: 60_000 }).then(() => true, () => false), gone])
    if (found) await settle(p)
    return p
  })
  const [a, b] = await Promise.all([after, before])
  try {
    if (!a.found) throw new Error(`No element matches ${selector} at ${route} in this worktree. Pick a selector that matches the changed element there.`)
    if (onAfter) await onAfter(a.page)
    const opts = { selector, maxInline: MAX_INLINE }
    const [afterHtml, beforeHtml] = await Promise.all([a.page.evaluate(serialize, opts), b.page.evaluate(serialize, opts)])
    return { after: afterHtml, before: beforeHtml }
  } finally {
    await Promise.all([a.page.close().catch(() => undefined), b.page.close().catch(() => undefined)])
  }
}

export function prepareBefore(root) {
  const source = beforeSource(root)
  try {
    return { ...source, url: address(source.target), afterUrl: address() }
  } catch (e) {
    source.cleanup()
    throw e
  }
}

export function recordPair(root, { selector, route, label, w = 1400, h = 900, clear = false }, got, base) {
  const branch = git(['rev-parse', '--abbrev-ref', 'HEAD'], { cwd: root })
  const dir = pendingDir(branch)
  if (clear) rmSync(dir, { recursive: true, force: true })
  mkdirSync(dir, { recursive: true })
  for (const side of ['before', 'after']) if (got[side].html && Buffer.byteLength(got[side].html) > MAX_BYTES) throw new Error(`The ${side} snapshot is ${(Buffer.byteLength(got[side].html) / 1e6).toFixed(1)} MB, over ${MAX_BYTES / 1e6} MB: pick a smaller element.`)
  let meta = { items: [] }
  try {
    meta = JSON.parse(readFileSync(join(dir, 'meta.json'), 'utf8'))
  } catch {}
  const n = meta.items.length + 1
  const item = { n, selector, route, label: label || null, at: new Date().toISOString(), viewport: `${w}x${h}`, before: got.before.missing ? null : `${n}-before.html`, after: `${n}-after.html`, size: { width: got.after.width, height: got.after.height }, theme: got.after.theme, base: base === 'dev' ? 'dev checkout' : 'dev at fork point' }
  if (item.before) writeFileSync(join(dir, item.before), got.before.html)
  writeFileSync(join(dir, item.after), got.after.html)
  meta.items.push(item)
  writeFileSync(join(dir, 'meta.json'), JSON.stringify(meta, null, 2) + '\n')
  const kb = (s) => `${(Buffer.byteLength(s) / 1024).toFixed(0)} KB`
  return `Snapshot ${n} of ${selector} at ${route}: before ${got.before.missing ? 'none (not in dev: a new element)' : kb(got.before.html)}, after ${kb(got.after.html)}, in ${dir}. Ship pushes it with the PR.`
}

async function main() {
  const started = Date.now()
  const args = process.argv.slice(2)
  const flag = (name, fallback) => {
    const i = args.indexOf(name)
    return i < 0 ? fallback : args.splice(i, 2)[1]
  }
  const label = flag('--label', '')
  const [w, h] = flag('--size', '1400x900').split('x').map(Number)
  const clear = args.includes('--clear')
  const [selector, route = '#/harness'] = args.filter((a) => !a.startsWith('--'))
  if (!selector) {
    console.error("Usage: npm run snapshot -- '<css selector>' ['#/route'] [--label <what>] [--size WxH] [--clear]\nCaptures the element before (dev) and after (this worktree) as live HTML; ship pushes it with the PR. npm run shot -- <out.png> '#/route' --snapshot '<selector>' takes the picture in the same load.")
    process.exit(2)
  }
  const root = git(['rev-parse', '--show-toplevel'])
  const { bridgeHasData } = await import('./bridge-proxy.mjs')
  const noData = await bridgeHasData()
  if (noData) {
    console.error(`${noData}. Not captured: write "not checked: before/after snapshot" in the PR body instead.`)
    process.exit(1)
  }
  const { withBrowser } = await import('./headless.mjs')
  const before = prepareBefore(root)
  try {
    const got = await withBrowser((browser) => capturePair(browser, { beforeUrl: before.url, afterUrl: before.afterUrl, route, selector, w, h }))
    console.log(`${recordPair(root, { selector, route, label, w, h, clear }, got, before.target)} (${((Date.now() - started) / 1000).toFixed(1)} s)`)
  } finally {
    before.cleanup()
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href)
  main().catch((e) => {
    console.error(`snapshot: ${e.message}`)
    process.exit(1)
  })
