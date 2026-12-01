#!/usr/bin/env node
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const CAP = 400
const EXT = /\.(ts|tsx|mts|mjs|js|jsx)$/
const SKIP = new Set(['node_modules', 'out', 'dist', 'build', '.git', 'release'])


const kindOf = (n) =>
  ts.isFunctionDeclaration(n) ? 'function'
  : ts.isClassDeclaration(n) ? 'class'
  : ts.isInterfaceDeclaration(n) ? 'interface'
  : ts.isTypeAliasDeclaration(n) ? 'type'
  : ts.isEnumDeclaration(n) ? 'enum'
  : ts.isMethodDeclaration(n) || ts.isMethodSignature(n) ? 'method'
  : ts.isPropertyDeclaration(n) ? 'property'
  : ts.isPropertyAssignment(n) && (ts.isArrowFunction(n.initializer) || ts.isFunctionExpression(n.initializer)) ? 'method'
  : ts.isVariableDeclaration(n) ? 'const'
  : null

const scriptKind = (file) => (/x$/.test(file) ? ts.ScriptKind.TSX : /\.m?js$/.test(file) ? ts.ScriptKind.JS : ts.ScriptKind.TS)
const parse = (file, text) => ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, scriptKind(file))
const lineOf = (sf, pos) => sf.getLineAndCharacterOfPosition(pos).line + 1

export function findDefs(file, text, name) {
  if (!text.includes(name)) return []
  const sf = parse(file, text)
  const out = []
  const visit = (n) => {
    const kind = kindOf(n)
    if (kind && n.name && ts.isIdentifier(n.name) && n.name.text === name) {
      const node = ts.isVariableDeclaration(n) && n.parent?.declarations?.length === 1 ? n.parent.parent : n
      const init = n.initializer
      const fnLike = (init && (ts.isArrowFunction(init) || ts.isFunctionExpression(init))) || ts.isFunctionDeclaration(n)
      out.push({
        kind: ts.isVariableDeclaration(n) && fnLike ? 'function' : kind,
        start: lineOf(sf, node.getStart(sf, true)),
        end: lineOf(sf, node.end),
        component: !!fnLike && /^[A-Z]/.test(name) && /\.[jt]sx$/.test(file),
      })
    }
    ts.forEachChild(n, visit)
  }
  visit(sf)
  return out
}

export function findCalls(file, text, name) {
  if (!text.includes(name)) return []
  const sf = parse(file, text)
  const out = []
  const callee = (e) => (ts.isIdentifier(e) ? e.text : ts.isPropertyAccessExpression(e) ? e.name.text : null)
  const visit = (n, within) => {
    const k = kindOf(n)
    const here = k && n.name && ts.isIdentifier(n.name) && ['function', 'method', 'class', 'const', 'property'].includes(k) ? n.name.text : within
    let hit = null
    if ((ts.isCallExpression(n) || ts.isNewExpression(n)) && callee(n.expression) === name) hit = n.expression
    else if ((ts.isJsxOpeningElement(n) || ts.isJsxSelfClosingElement(n)) && n.tagName.getText(sf) === name) hit = n.tagName
    if (hit) out.push({ line: lineOf(sf, hit.getStart(sf)), within: here })
    ts.forEachChild(n, (c) => visit(c, here))
  }
  visit(sf, null)
  return out
}

export function renderDef(rel, lines, d, cap = CAP) {
  const span = d.end - d.start + 1
  const tag = `${d.component ? 'component' : d.kind}`
  const head = `── ${rel}:${d.start}-${d.end} (${tag}, ${span} lines)`
  const take = span > cap ? Math.min(span, Math.max(1, lines.slice(d.start - 1, d.end).findIndex((l) => /[{=]\s*$|=>\s*\{?\s*$/.test(l)) + 1)) : span
  const body = lines.slice(d.start - 1, d.start - 1 + take).map((l, i) => `${String(d.start + i).padStart(5)}  ${l}`).join('\n')
  return `${head}\n${body}${take < span ? `\n      … ${span - take} more lines (over ${cap}); read ${rel} offset ${d.start} limit ${span}` : ''}`
}

export function parseArgs(argv) {
  const a = { names: [], callers: [], in: [] }
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--') continue
    if (argv[i] === '--in') a.in.push(argv[++i])
    else if (argv[i] === '--callers') a.callers.push(argv[++i])
    else a.names.push(argv[i])
  }
  return a
}


function walk(p, acc = []) {
  let st
  try { st = statSync(p) } catch { return acc }
  if (st.isFile()) { if (EXT.test(p) && !/\.d\.ts$/.test(p)) acc.push(p); return acc }
  for (const e of readdirSync(p)) if (!SKIP.has(e) && !e.startsWith('.')) walk(join(p, e), acc)
  return acc
}

function main(argv) {
  const a = parseArgs(argv)
  if (!a.names.length && !a.callers.length) {
    console.error('usage: npm run def -- <Name> [<Name> ...] [--in <path>] [--callers <Name>]')
    return 2
  }
  const dirs = a.in.length ? a.in.map((p) => join(process.cwd(), p)) : ['src', 'scripts', 'electron'].map((d) => join(root, d))
  const files = dirs.flatMap((d) => walk(d)).map((f) => ({ f, rel: relative(root, f), text: readFileSync(f, 'utf8') }))
  let missing = 0
  for (const name of a.names) {
    const hits = files.flatMap(({ f, rel, text }) => findDefs(f, text, name).map((d) => ({ rel, text, d })))
    if (!hits.length) { console.log(`\n# ${name}: no definition found${a.in.length ? ` in ${a.in.join(', ')}` : ''}`); missing++; continue }
    console.log(`\n# ${name}: ${hits.length} definition${hits.length > 1 ? `s (ambiguous: ${hits.map((h) => `${h.rel}:${h.d.start}`).join(', ')})` : ''}`)
    for (const h of hits) console.log(renderDef(h.rel, h.text.split('\n'), h.d))
  }
  for (const name of a.callers) {
    const hits = files.flatMap(({ f, rel, text }) => { const ls = text.split('\n'); return findCalls(f, text, name).map((c) => ({ rel, ...c, src: ls[c.line - 1].trim() })) })
    console.log(`\n# callers of ${name}: ${hits.length}`)
    for (const h of hits) console.log(`${h.rel}:${h.line}${h.within ? ` (in ${h.within})` : ''}\n      ${h.src.slice(0, 200)}`)
  }
  return missing === a.names.length && a.names.length ? 1 : 0
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) process.exit(main(process.argv.slice(2)))
