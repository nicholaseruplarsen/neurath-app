import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, relative, resolve } from 'node:path'
import postcss from 'postcss'

const require = createRequire(import.meta.url)
const ts = require('typescript')
const ROOT = resolve(dirname(import.meta.filename), '..')

const TIMES = new Map()
function timed(name, fn) {
  const t = performance.now()
  try {
    return fn()
  } finally {
    TIMES.set(name, (TIMES.get(name) ?? 0) + performance.now() - t)
  }
}

const CACHE_FILE = join(ROOT, 'node_modules/.cache/neurath-lint.json')
const CACHE_MAX = 4000
const SELF = createHash('sha1').update(readFileSync(import.meta.filename)).digest('hex')
let cache = null
let cacheDirty = false
function loadCache() {
  if (cache) return cache
  try {
    const saved = JSON.parse(readFileSync(CACHE_FILE, 'utf8'))
    cache = new Map(saved.self === SELF ? saved.entries : [])
  } catch {
    cache = new Map()
  }
  return cache
}
function saveCache() {
  if (!cacheDirty) return
  cacheDirty = false
  try {
    const entries = [...cache].slice(-CACHE_MAX)
    mkdirSync(dirname(CACHE_FILE), { recursive: true })
    const tmp = `${CACHE_FILE}.${process.pid}`
    writeFileSync(tmp, JSON.stringify({ self: SELF, entries }))
    renameSync(tmp, CACHE_FILE)
  } catch {}
}
const cacheKey = (rel, text) => createHash('sha1').update(rel).update('\0').update(text).digest('hex')

const JS = /\.(tsx?|jsx?|mjs|mts|cjs)$/
const isScript = (rel) => rel.startsWith('scripts/') && !rel.includes('-reference/') && /\.(mjs|js)$/.test(rel)
export const linted = (rel) => isScript(rel) || (rel.startsWith('src/') && !rel.includes('/vendor/') && !rel.endsWith('.d.ts') && (JS.test(rel) || rel.endsWith('.css')))

const TOOL_COMMENTS = [
  /^\/\/\/\s*<reference\b/,
  /^#!/,
  /^\/\*!/,
  /@license\b|@preserve\b/,
  /^\/[/*]\s*(eslint|eslint-disable|eslint-enable|eslint-disable-next-line|eslint-disable-line|prettier-ignore|biome-ignore|oxlint-disable|stylelint-disable|stylelint-enable|c8 ignore|v8 ignore|istanbul ignore)\b/,
  /^\/[/*]\s*@ts-(expect-error|ignore|nocheck|check)\b/,
  /^\/\*\s*(@vite-ignore|webpackChunkName|webpackIgnore|[#@]__PURE__|[#@]__NO_SIDE_EFFECTS__)\b/,
  /^\/[/*]\s*@jsx(ImportSource|Runtime|Frag)?\b/,
  /^\/[/*][#@]\s*sourceMappingURL=/
]
const NO_COMMENT =
  'is a comment: say it with a clearer name or a smaller function, or put the why in the PR description. Comments go stale, nobody reads them, and they become a place to justify workarounds. Only tool directives stay (eslint-disable, @ts-expect-error, /// <reference, @vite-ignore, /*! license */)'

function scriptComments(sf) {
  const text = sf.text
  const seen = new Set()
  const out = []
  const jsxText = []
  const ranges = []
  const visit = (node) => {
    if (node.kind >= ts.SyntaxKind.FirstJSDocNode && node.kind <= ts.SyntaxKind.LastJSDocNode) return
    if (node.kind === ts.SyntaxKind.JsxText) return jsxText.push([node.pos, node.end])
    const kids = node.getChildren(sf)
    if (kids.length) return kids.forEach(visit)
    ranges.push(...(ts.getLeadingCommentRanges(text, node.getFullStart()) ?? []), ...(ts.getTrailingCommentRanges(text, node.end) ?? []))
  }
  visit(sf)
  for (const r of ranges.sort((a, b) => a.pos - b.pos)) {
    const c = text.slice(r.pos, r.end)
    if (seen.has(r.pos) || TOOL_COMMENTS.some((re) => re.test(c)) || jsxText.some(([a, b]) => r.pos >= a && r.pos < b)) continue
    seen.add(r.pos)
    out.push({ line: sf.getLineAndCharacterOfPosition(r.pos).line + 1, message: `\`${c.split('\n')[0].slice(0, 60)}\` ${NO_COMMENT}` })
  }
  return out
}

function styleComments(root) {
  const out = []
  root.walkComments((c) => {
    const t = `/*${c.raws.left ?? ''}${c.text}${c.raws.right ?? ''}*/`
    if (!TOOL_COMMENTS.some((re) => re.test(t))) out.push({ line: c.source.start.line, message: `\`${t.split('\n')[0].slice(0, 60)}\` ${NO_COMMENT}` })
  })
  return out
}
const RENDERER = 'src/renderer/src/'
const NOT_NAMED = 'is exported but isn’t named as a component (Capitalized, not a SHOUTED_CONSTANT)'

let libs = null
function libFiles() {
  if (libs) return libs
  const tsLib = dirname(require.resolve('typescript/lib/lib.d.ts'))
  const node = join(ROOT, 'node_modules/@types/node')
  const nodeFiles = []
  const walk = (dir) => {
    for (const n of readdirSync(dir)) {
      const p = join(dir, n)
      if (statSync(p).isDirectory()) {
        if (!/^ts\d/.test(n) && n !== 'node_modules') walk(p)
      } else if (n.endsWith('.d.ts')) nodeFiles.push(p)
    }
  }
  if (existsSync(node)) walk(node)
  const vite = join(ROOT, 'node_modules/vite/types/importMeta.d.ts')
  libs = {
    names: ['lib.es2023.d.ts', 'lib.dom.d.ts', 'lib.dom.iterable.d.ts', 'lib.dom.asynciterable.d.ts'].map((n) => join(tsLib, n)),
    roots: [...nodeFiles, ...(existsSync(vite) ? [vite] : [])],
    cache: new Map()
  }
  return libs
}

const UNDEFINED = new Set([2304, 2552, 2662, 2663, 18004])
const OPTIONS = {
  noResolve: true,
  noEmit: true,
  allowJs: true,
  checkJs: true,
  jsx: ts.JsxEmit.Preserve,
  target: ts.ScriptTarget.ES2022,
  module: ts.ModuleKind.ESNext,
  moduleResolution: ts.ModuleResolutionKind.Bundler,
  skipLibCheck: true,
  noImplicitAny: false,
  strict: false,
  types: []
}
let oldProgram

function undefinedNames(files) {
  const { names, roots, cache } = libFiles()
  const byPath = new Map([...files].map(([rel, text]) => [join(ROOT, rel), { rel, text }]))
  const host = ts.createCompilerHost(OPTIONS)
  const getSourceFile = host.getSourceFile
  host.getSourceFile = (name, lang) => {
    const f = byPath.get(name)
    if (f) return ts.createSourceFile(name, f.text, lang, true, scriptKind(f.rel))
    if (!cache.has(name)) cache.set(name, getSourceFile.call(host, name, lang))
    return cache.get(name)
  }
  host.getDefaultLibFileName = () => names[0]
  host.fileExists = (name) => byPath.has(name) || ts.sys.fileExists(name)
  host.readFile = (name) => byPath.get(name)?.text ?? ts.sys.readFile(name)
  const program = ts.createProgram({ rootNames: [...names, ...roots, ...byPath.keys()], options: { ...OPTIONS, lib: names.map((n) => n.split('/').pop()) }, host, oldProgram })
  oldProgram = program
  const checker = program.getTypeChecker()
  const MEANING = ts.SymbolFlags.Value | ts.SymbolFlags.ExportValue | ts.SymbolFlags.Alias
  const result = new Map()
  for (const [path, { rel }] of byPath) {
    const sf = program.getSourceFile(path)
    const out = []
    const seen = new Set()
    const visit = (n) => {
      if (ts.isIdentifier(n) && reference(n) && !seen.has(n.text) && !checker.resolveName(n.text, n, MEANING, false)) {
        seen.add(n.text)
        out.push({ line: line(sf, n.getStart(sf)), message: `${n.text} is used but never declared or imported. Import it (or declare it) in the same save that uses it: saved alone, the window throws "ReferenceError: ${n.text} is not defined" and reloads.` })
      }
      if (ts.isTypeNode(n) && !ts.isTypeQueryNode(n) && !ts.isExpressionWithTypeArguments(n)) return
      ts.forEachChild(n, visit)
    }
    visit(sf)
    result.set(rel, out)
  }
  return result
}

function reference(n) {
  const p = n.parent
  if (!p || ts.isPartOfTypeNode(n)) return false
  if (ts.isShorthandPropertyAssignment(p)) return p.name === n
  if ((ts.isPropertyAccessExpression(p) || ts.isQualifiedName(p) || ts.isPropertyAssignment(p) || ts.isBindingElement(p)) && p.name === n) return false
  if (ts.isBindingElement(p) && p.propertyName === n) return false
  if (ts.isJsxOpeningElement(p) || ts.isJsxSelfClosingElement(p)) return p.tagName === n && /^[A-Z_$]/.test(n.text)
  if (ts.isJsxClosingElement(p) || ts.isJsxAttribute(p) || ts.isJsxNamespacedName(p)) return false
  if (ts.isExportSpecifier(p) || ts.isImportSpecifier(p) || ts.isMetaProperty(p) || ts.isLabeledStatement(p) || ts.isBreakOrContinueStatement(p)) return false
  if (ts.isDeclarationName(n)) return false
  return ts.isExpressionNode(n)
}

const scriptKind = (rel) => (rel.endsWith('.tsx') ? ts.ScriptKind.TSX : /\.(ts|mts)$/.test(rel) ? ts.ScriptKind.TS : rel.endsWith('.jsx') ? ts.ScriptKind.JSX : ts.ScriptKind.JS)
const line = (sf, pos) => sf.getLineAndCharacterOfPosition(pos).line + 1

const componentName = (n) => /^[A-Z]/.test(n) && !(/_/.test(n) && !/[a-z]/.test(n)) && !/^[A-Z0-9]{4,}$/.test(n)
const notComponent = (e) =>
  e && (ts.isObjectLiteralExpression(e) || ts.isArrayLiteralExpression(e) || ts.isStringLiteral(e) || ts.isNoSubstitutionTemplateLiteral(e) || ts.isTemplateExpression(e) || ts.isNumericLiteral(e) || ts.isNewExpression(e) || ts.isRegularExpressionLiteral(e) || e.kind === ts.SyntaxKind.TrueKeyword || e.kind === ts.SyntaxKind.FalseKeyword)

function tsxExports(sf) {
  const out = []
  const bad = (node, name, why) =>
    out.push({ line: line(sf, node.getStart(sf)), message: `${name} ${why}. A .tsx module exports only components, or every save of it reloads the window instead of hot-swapping: move it to a module in data/ and import it from there.` })
  const exported = (node) => ts.getCombinedModifierFlags(node) & ts.ModifierFlags.Export
  for (const s of sf.statements) {
    if ((ts.isFunctionDeclaration(s) || ts.isClassDeclaration(s)) && exported(s) && s.name && !componentName(s.name.text)) bad(s, s.name.text, NOT_NAMED)
    else if (ts.isVariableStatement(s) && exported(s))
      for (const d of s.declarationList.declarations) {
        if (!ts.isIdentifier(d.name)) bad(d, 'A destructured export', 'isn’t a component')
        else if (!componentName(d.name.text)) bad(d, d.name.text, NOT_NAMED)
        else if (notComponent(d.initializer)) bad(d, d.name.text, 'is exported but is a value, not a component')
      }
    else if (ts.isEnumDeclaration(s) && exported(s) && !s.modifiers?.some((m) => m.kind === ts.SyntaxKind.ConstKeyword)) bad(s, s.name.text, 'is an exported enum')
    else if (ts.isExportDeclaration(s) && !s.isTypeOnly) {
      if (!s.exportClause) bad(s, '`export *`', 'may export anything')
      else if (ts.isNamedExports(s.exportClause))
        for (const e of s.exportClause.elements) if (!e.isTypeOnly && e.name.text !== 'default' && !componentName(e.name.text)) bad(e, e.name.text, NOT_NAMED)
    }
  }
  return out
}

const TIMER_HELPERS = new Set(['src/renderer/src/data/visible.ts', 'src/renderer/src/data/polled.ts', 'src/renderer/src/data/venture.ts', 'src/renderer/src/data/chat-status.ts'])
const TIMER_FIX = 'Poll the backend with usePolled (data/polled.ts), run anything else on a beat with everyVisible (data/visible.ts), and tick a clock with useNow (data/chat-status.ts: one shared 1 s tick; data/venture.ts: any period). Polls through them stop while the window is hidden and slow down out of focus, where a raw timer keeps a core busy for nobody.'

function timers(sf) {
  const out = []
  const timerName = (callee) => {
    if (ts.isIdentifier(callee)) return callee.text
    if (ts.isPropertyAccessExpression(callee) && ts.isIdentifier(callee.expression) && ['window', 'globalThis', 'self'].includes(callee.expression.text)) return callee.name.text
  }
  const fnName = (n) => {
    if ((ts.isFunctionDeclaration(n) || ts.isFunctionExpression(n)) && n.name) return n.name.text
    if ((ts.isArrowFunction(n) || ts.isFunctionExpression(n)) && ts.isVariableDeclaration(n.parent) && ts.isIdentifier(n.parent.name)) return n.parent.name.text
  }
  const rearms = (cb, enclosing) => {
    if (!cb) return false
    if (ts.isIdentifier(cb)) return enclosing.includes(cb.text)
    let found = false
    const look = (n) => {
      if (found) return
      if (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && enclosing.includes(n.expression.text)) found = true
      ts.forEachChild(n, look)
    }
    if (ts.isArrowFunction(cb) || ts.isFunctionExpression(cb)) look(cb.body)
    return found
  }
  const visit = (n, enclosing) => {
    const name = fnName(n)
    const inner = name ? [...enclosing, name] : enclosing
    if (ts.isCallExpression(n)) {
      const t = timerName(n.expression)
      if (t === 'setInterval') out.push({ line: line(sf, n.getStart(sf)), message: `A raw setInterval. ${TIMER_FIX}` })
      else if (t === 'setTimeout' && rearms(n.arguments[0], enclosing)) out.push({ line: line(sf, n.getStart(sf)), message: `A setTimeout that re-arms itself is polling. ${TIMER_FIX}` })
    }
    ts.forEachChild(n, (c) => visit(c, inner))
  }
  visit(sf, [])
  return out
}

const HANDLER_IN_HANDLER_FIX =
  "Polled handlers that call another handler pay its whole cost on every poll and pile up when it's slow (companies.view ran diagram.view each 3 s poll: 20 s a call). Wrap the inner call in a swrCache (src/shared/swr.ts) .get(key, () => handlers[...]()) so it runs once at a time and serves the last answer."

const SYNC_LOOP_FIX =
  'When both sides change in one render they hand the change back and forth forever: the chat-tabs pair (active tab ↔ current chat) remounted the chat pane thousands of times a minute and froze his window at 6 GB (#1341). Fix the cause: keep one source of truth and derive the other side during render instead of syncing it; or, if both must exist, have one effect return early when the other side changed in the same commit, comparing a ref of its last committed value with that dep (`const changedToo = lastCur.current !== curId; if (changedToo) return`, with a later effect setting `lastCur.current = curId`).'
const EFFECT_HOOKS = new Set(['useEffect', 'useLayoutEffect'])
const STATE_HOOKS = new Set(['useState', 'usePersistentState', 'useReducer'])

function syncLoops(sf) {
  const out = []
  const calleeName = (e) => (ts.isIdentifier(e) ? e.text : ts.isPropertyAccessExpression(e) ? e.name.text : '')
  const fnBodies = []
  const collect = (n) => {
    if ((ts.isFunctionDeclaration(n) || ts.isArrowFunction(n) || ts.isFunctionExpression(n)) && n.body && ts.isBlock(n.body)) fnBodies.push(n)
    ts.forEachChild(n, collect)
  }
  collect(sf)
  for (const fn of fnBodies) {
    const stmts = fn.body.statements
    const effects = stmts.filter((s) => ts.isExpressionStatement(s) && ts.isCallExpression(s.expression) && EFFECT_HOOKS.has(calleeName(s.expression.expression))).map((s) => s.expression)
    if (effects.length < 2) continue
    const roots = new Map()
    const setters = new Map()
    const refs = new Set()
    const inits = new Map()
    const bindNames = (name, fill) => {
      if (ts.isIdentifier(name)) fill(name.text)
      else for (const el of name.elements ?? []) if (el.name) bindNames(el.name, fill)
    }
    for (const p of fn.parameters) bindNames(p.name, (x) => roots.set(x, new Set(['parent'])))
    const rootsOf = (node, seen = new Set()) => {
      const acc = new Set()
      const walk = (n) => {
        if (ts.isIdentifier(n)) {
          const name = n.text
          if (seen.has(name)) return
          if (roots.has(name)) for (const r of roots.get(name)) acc.add(r)
          else if (inits.has(name)) {
            seen.add(name)
            for (const r of rootsOf(inits.get(name), seen)) acc.add(r)
          }
          return
        }
        if (ts.isPropertyAccessExpression(n)) return walk(n.expression)
        if (ts.isFunctionLike(n) && n !== node) return
        ts.forEachChild(n, walk)
      }
      walk(node)
      return acc
    }
    for (const s of stmts) {
      if (ts.isVariableStatement(s)) {
        for (const d of s.declarationList.declarations) {
          const init = d.initializer
          const hook = init && ts.isCallExpression(init) ? calleeName(init.expression) : ''
          if (STATE_HOOKS.has(hook) && ts.isArrayBindingPattern(d.name)) {
            const [v, set] = d.name.elements
            const id = set && !ts.isOmittedExpression(set) && ts.isIdentifier(set.name) ? `state:${set.name.text}` : `state:${d.name.getStart(sf)}`
            if (v && !ts.isOmittedExpression(v)) bindNames(v.name, (x) => roots.set(x, new Set([id])))
            if (set && !ts.isOmittedExpression(set) && ts.isIdentifier(set.name)) setters.set(set.name.text, id), roots.set(set.name.text, new Set())
          } else if (hook === 'useRef' && ts.isIdentifier(d.name)) {
            refs.add(d.name.text)
            roots.set(d.name.text, new Set())
          } else if (init) bindNames(d.name, (x) => inits.set(x, init))
        }
      } else if (ts.isExpressionStatement(s) && ts.isBinaryExpression(s.expression) && s.expression.operatorToken.kind === ts.SyntaxKind.EqualsToken) {
        const left = s.expression.left
        if (ts.isPropertyAccessExpression(left) && left.name.text === 'current' && ts.isIdentifier(left.expression) && refs.has(left.expression.text)) {
          const r = left.expression.text
          roots.set(r, new Set([...roots.get(r), ...rootsOf(s.expression.right)]))
        }
      }
    }
    const info = effects.map((call) => {
      const [cb, depsArg] = call.arguments
      const deps = new Set()
      if (depsArg && ts.isArrayLiteralExpression(depsArg)) for (const e of depsArg.elements) for (const r of rootsOf(e)) deps.add(r)
      const writes = new Set()
      const locals = new Map()
      const visit = (n) => {
        if (ts.isVariableDeclaration(n) && n.initializer && ts.isIdentifier(n.name)) locals.set(n.name.text, n.initializer)
        if (ts.isCallExpression(n)) {
          const c = n.expression
          if (ts.isIdentifier(c) && setters.has(c.text)) writes.add(setters.get(c.text))
          else if (ts.isIdentifier(c) || (ts.isPropertyAccessExpression(c) && c.name.text === 'current')) for (const r of rootsOf(c)) if (r === 'parent') writes.add(r)
        }
        if (ts.isFunctionLike(n) && n !== cb) return
        ts.forEachChild(n, visit)
      }
      if (cb) visit(cb)
      const guards = []
      const body = cb && (ts.isArrowFunction(cb) || ts.isFunctionExpression(cb)) && ts.isBlock(cb.body) ? cb.body.statements : []
      for (const s of body) {
        if (!ts.isIfStatement(s)) continue
        const t = s.thenStatement
        const returns = ts.isReturnStatement(t) || (ts.isBlock(t) && t.statements.some(ts.isReturnStatement))
        if (returns) guards.push(s.expression)
      }
      return { call, deps, writes, guards, locals }
    })
    const readsRef = (n, locals, seen = new Set()) => {
      let found = false
      const walk = (x) => {
        if (found) return
        if (ts.isPropertyAccessExpression(x) && x.name.text === 'current' && ts.isIdentifier(x.expression) && refs.has(x.expression.text)) return void (found = true)
        if (ts.isIdentifier(x) && locals.has(x.text) && !seen.has(x.text)) {
          seen.add(x.text)
          walk(locals.get(x.text))
        }
        ts.forEachChild(x, walk)
      }
      walk(n)
      return found
    }
    const guardedAgainst = (e, other) => {
      let ok = false
      const walk = (n, seen) => {
        if (ok) return
        if (ts.isIdentifier(n) && e.locals.has(n.text) && !seen.has(n.text)) return walk(e.locals.get(n.text), new Set([...seen, n.text]))
        if (ts.isBinaryExpression(n) && [ts.SyntaxKind.EqualsEqualsEqualsToken, ts.SyntaxKind.ExclamationEqualsEqualsToken, ts.SyntaxKind.EqualsEqualsToken, ts.SyntaxKind.ExclamationEqualsToken].includes(n.operatorToken.kind)) {
          const sides = [n.left, n.right]
          for (const [a, b] of [sides, [...sides].reverse()]) if (readsRef(a, e.locals) && [...rootsOf(b)].some((r) => other.deps.has(r))) ok = true
        }
        ts.forEachChild(n, (c) => walk(c, seen))
      }
      for (const g of e.guards) walk(g, new Set())
      return ok
    }
    const shared = (a, b) => [...a].filter((x) => b.has(x))
    const opposite = (a, b) => {
      const there = shared(a.writes, b.deps)
      const back = shared(b.writes, a.deps)
      return there.some((x) => back.some((y) => x !== y))
    }
    for (let i = 0; i < info.length; i++)
      for (let j = i + 1; j < info.length; j++) {
        const a = info[i]
        const b = info[j]
        if (!opposite(a, b)) continue
        if (guardedAgainst(a, b) || guardedAgainst(b, a)) continue
        out.push({ line: line(sf, b.call.getStart(sf)), message: `This effect and the one on line ${line(sf, a.call.getStart(sf))} sync state in opposite directions: each writes what the other depends on, with no guard. ${SYNC_LOOP_FIX}` })
      }
  }
  return out
}

const VIEW_CACHE_FIX =
  'Tabs opened slowly on uncached reads (stats.view waited 471 ms, the 5th uncached view in a week). Every *.view handler is cached by cacheViews() in src/backend/index.ts; a read named like a view (.home, .overview, .dwell, .dashboard) must be added to HEAVY_READS in src/shared/view-cache.ts, or to VIEW_CACHE_SKIP there with the reason it must stay live.'

function viewCache(text) {
  const out = []
  if (!/^cacheViews\(\)/m.test(text)) out.push({ line: 1, message: `cacheViews() is no longer called after the handlers. ${VIEW_CACHE_FIX}` })
  const core = readFileSync(join(process.cwd(), 'src/shared/view-cache.ts'), 'utf8')
  const control = readFileSync(join(process.cwd(), 'src/shared/control.ts'), 'utf8')
  const reads = control.slice(control.indexOf('const READ'), control.indexOf('const ACT'))
  const heavy = core.slice(core.indexOf('HEAVY_READS'), core.indexOf('\n', core.indexOf('HEAVY_READS')))
  const skip = core.slice(core.indexOf('VIEW_CACHE_SKIP'), core.indexOf('\n}', core.indexOf('VIEW_CACHE_SKIP')))
  for (const [, reason] of skip.matchAll(/^\s*'[^']+': '([^']*)'/gm)) if (reason.length < 15) out.push({ line: 1, message: `A VIEW_CACHE_SKIP entry gives no real reason ("${reason}"). ${VIEW_CACHE_FIX}` })
  text.split('\n').forEach((l, i) => {
    const m = /^ {2}'([a-zA-Z]+\.[a-zA-Z]*(?:home|overview|dwell|dashboard))':/.exec(l)
    if (!m || !reads.includes(`'${m[1]}'`)) return
    if (heavy.includes(`'${m[1]}'`) || skip.includes(`'${m[1]}'`)) return
    out.push({ line: i + 1, message: `${m[1]} is a view-like read that isn't cached. ${VIEW_CACHE_FIX}` })
  })
  return out
}

const HEAVY_HANDLERS = new Set(['diagram.view', 'code.graph', 'research.groups', 'transcripts.search', 'messages.search'])

function handlerInHandler(sf) {
  const out = []
  const inHandler = (n) => {
    for (let p = n.parent; p; p = p.parent) if (ts.isPropertyAssignment(p) && ts.isStringLiteral(p.name) && p.name.text.includes('.')) return p.name.text
  }
  const cached = (n) => {
    for (let p = n.parent; p; p = p.parent)
      if (ts.isCallExpression(p) && ts.isPropertyAccessExpression(p.expression) && p.expression.name.text === 'get' && p.arguments.some((a) => a.pos <= n.pos && n.end <= a.end)) return true
    return false
  }
  const visit = (n) => {
    const inner = ts.isCallExpression(n) && ts.isElementAccessExpression(n.expression) && ts.isStringLiteral(n.expression.argumentExpression) ? n.expression.argumentExpression.text : null
    if (inner && HEAVY_HANDLERS.has(inner) && ts.isIdentifier(n.expression.expression) && n.expression.expression.text === 'handlers') {
      const outer = inHandler(n)
      if (outer && !cached(n)) out.push({ line: line(sf, n.getStart(sf)), message: `${outer} calls handlers${n.expression.argumentExpression.getText(sf)}() directly. ${HANDLER_IN_HANDLER_FIX}` })
    }
    ts.forEachChild(n, visit)
  }
  visit(sf)
  return out
}

function emDashes(sf) {
  const out = []
  const visit = (n) => {
    let text
    let whole = false
    if (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n) || ts.isJsxText(n)) [text, whole] = [n.text, true]
    else if (ts.isTemplateHead(n) || ts.isTemplateMiddle(n) || ts.isTemplateTail(n)) text = n.text
    if (text?.includes('—') && !(whole && text.trim() === '—'))
      out.push({ line: line(sf, n.getStart(sf)), message: 'An em dash in text the UI shows or an agent reads. Use a colon, comma, full stop or parentheses instead: Owner reads em dashes as machine-written prose.' })
    ts.forEachChild(n, visit)
  }
  visit(sf)
  return out
}

const FIELD_FIX =
  'Owner has complained more than twice about white, browser-default fields in the dark UI. Give every text input, textarea and select the shared field class from styles/fields.css: className="input" for a boxed field (add input-sm next to a btn-sm), or "input-bare" for a field that sits inside a container drawing its own box (a composer, a search pill). Keep your own class beside it for layout. Checkboxes and radios are styled globally there; never restyle a field with browser defaults.'
const NATIVE_TYPES = new Set(['checkbox', 'radio', 'range', 'color', 'file', 'hidden', 'submit', 'button', 'reset', 'image'])
const FIELD_CLASS = /(?<![\w-])input(-bare)?(?![\w-])/
function rawFields(sf) {
  const out = []
  const visit = (n) => {
    if ((ts.isJsxOpeningElement(n) || ts.isJsxSelfClosingElement(n)) && /^(input|textarea|select)$/.test(n.tagName.getText(sf))) {
      const attrs = n.attributes.properties.filter(ts.isJsxAttribute)
      const attr = (name) => attrs.find((a) => a.name.getText(sf) === name)
      const type = attr('type')?.initializer
      const native = type && ts.isStringLiteral(type) && NATIVE_TYPES.has(type.text)
      const cls = attr('className')?.initializer
      if (!native && !(cls && FIELD_CLASS.test(cls.getText(sf))))
        out.push({ line: line(sf, n.getStart(sf)), message: `<${n.tagName.getText(sf)}> without the shared field class. ${FIELD_FIX}` })
    }
    ts.forEachChild(n, visit)
  }
  visit(sf)
  return out
}

const CHAT_OPEN_HOME = new Set([`${RENDERER}data/chat-open.ts`, `${RENDERER}data/preload.ts`, `${RENDERER}data/sessions.ts`, `${RENDERER}data/graph-route.ts`])
const CHAT_OPEN_FIX =
  'Every way into a chat goes through data/chat-open.ts: its one document-level pointerdown listener starts agent.view (the last 50 items, then the rest) before the click lands. A path that skipped it started the fetch ~3 s after the click (Speed panel session links). Build chat links with chatHref(id) or sessionHash(s), spread {...chatOpenProps(id)} on any button, row or card whose onClick opens a chat, and call openingChat(id) only from a custom pointerdown handler.'
const OPENS_CHAT = /\b(openAgent|openAgentChat|requestOpenChat|openChatAt)\(/
const HAND_LINK = /#?\/session\/(claude-code\/|\$\{)/
const CHAT_HASH = /^(sessionHash|chatHref)$/
const NAV_CALL = /(^|\.)(replace|assign|pushState|replaceState|go|navigate)$/
const NAV_TARGET = /(^|\.)(hash|href)$|^(window\.)?location$/
const CHAT_NAV_FIX = 'navigates to a chat by setting the URL, so agent.view waits for the session screen to mount and look the chat up (⌘K open: +1001 ms). Call openSession({ provider, id }) or openChat(id) from data/chat-open.ts: it resolves the session to its harness chat and starts the prefetch in the same tick. Links stay <a href={sessionHash(s)}>; chat-open handles their clicks.'
const TRANSCRIPT_MOUNT_FIX =
  'mounts a transcript without going through chat-open: useAgentView here starts agent.view only after the mount commits (side pane open: fetch at +596 ms). Show a transcript with useChatWindow(fixed) from data/chat-window.ts (or <ChatPane chat={id}>): it calls mountingChat() from data/chat-open.ts during render, which starts the prefetch and shows the cached tail at once.'
function chatNavSink(sf, call) {
  let v = call
  for (;;) {
    const p = v.parent
    if (!p) return null
    if (ts.isParenthesizedExpression(p) || ts.isConditionalExpression(p) || ts.isTemplateSpan(p) || ts.isTemplateExpression(p) || ts.isAsExpression(p) || ts.isNonNullExpression(p) || (ts.isBinaryExpression(p) && /^(\+|\?\?|\|\|)$/.test(p.operatorToken.getText(sf)))) v = p
    else if (ts.isPropertyAccessExpression(p) && p.expression === v && p.parent && ts.isCallExpression(p.parent) && p.parent.expression === p) v = p.parent
    else if (ts.isBinaryExpression(p) && p.operatorToken.kind === ts.SyntaxKind.EqualsToken && p.right === v) return NAV_TARGET.test(p.left.getText(sf)) ? p : null
    else if (ts.isCallExpression(p) && p.arguments.includes(v)) return NAV_CALL.test(p.expression.getText(sf)) ? p : null
    else return null
  }
}
function chatOpens(sf) {
  const out = []
  const visit = (n) => {
    if ((ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n) || ts.isTemplateHead(n)) && HAND_LINK.test(n.getText(sf)))
      out.push({ line: line(sf, n.getStart(sf)), message: `builds a chat link by hand. ${CHAT_OPEN_FIX}` })
    if (ts.isCallExpression(n) && n.expression.getText(sf) === 'useAgentView' && !sf.fileName.endsWith('data/chat-window.ts'))
      out.push({ line: line(sf, n.getStart(sf)), message: TRANSCRIPT_MOUNT_FIX })
    if (ts.isCallExpression(n) && CHAT_HASH.test(n.expression.getText(sf)) && chatNavSink(sf, n))
      out.push({ line: line(sf, n.getStart(sf)), message: CHAT_NAV_FIX })
    if (ts.isImportDeclaration(n) && /\/preload['"]$/.test(n.moduleSpecifier.getText(sf)) && /\b(preloadChat|hoverPreload)\b/.test(n.importClause?.getText(sf) ?? ''))
      out.push({ line: line(sf, n.getStart(sf)), message: `starts its own chat prefetch. ${CHAT_OPEN_FIX}` })
    if (ts.isFunctionLike(n) && n.body) {
      const calls = []
      let firstAwait = null
      const scan = (m) => {
        if (m !== n.body && ts.isFunctionLike(m)) return
        if (ts.isAwaitExpression(m) && firstAwait === null) firstAwait = m.getStart(sf)
        if (ts.isCallExpression(m)) calls.push({ at: m.getStart(sf), name: m.expression.getText(sf), arg: m.arguments[0]?.getText(sf).split(/[.?!]/)[0] })
        ts.forEachChild(m, scan)
      }
      scan(n.body)
      const params = new Set(n.parameters.map((p) => p.name.getText(sf)))
      const open = calls.find((c) => /^(requestOpenChat|openChatAt|openAgent|openChat)$/.test(c.name) && firstAwait !== null && c.at > firstAwait && params.has(c.arg))
      const early = calls.some((c) => /^(openingChat|openChat)$/.test(c.name) && c.at < firstAwait)
      if (open && !early) out.push({ line: line(sf, open.at), message: `opens a chat after an await without calling openingChat(id) first, so agent.view starts only when that call returns. ${CHAT_OPEN_FIX}` })
    }
    if (ts.isJsxOpeningElement(n) || ts.isJsxSelfClosingElement(n)) {
      const props = n.attributes.properties
      const click = props.find((a) => ts.isJsxAttribute(a) && a.name.getText(sf) === 'onClick')
      const marked = props.some((a) => (ts.isJsxSpreadAttribute(a) && /\bchatOpenProps\(/.test(a.getText(sf))) || (ts.isJsxAttribute(a) && a.name.getText(sf) === 'data-chat-open'))
      if (click && !marked && OPENS_CHAT.test(click.getText(sf)))
        out.push({ line: line(sf, n.getStart(sf)), message: `<${n.tagName.getText(sf)}> opens a chat on click without chatOpenProps. ${CHAT_OPEN_FIX}` })
    }
    ts.forEachChild(n, visit)
  }
  visit(sf)
  return out
}

const SENDING =/^Sending(…|\.\.\.)$/
const PASS_THROUGH = (n) =>
  ts.isConditionalExpression(n) || ts.isParenthesizedExpression(n) || (ts.isBinaryExpression(n) && n.operatorToken.kind !== ts.SyntaxKind.EqualsToken) || ts.isArrowFunction(n) || ts.isJsxExpression(n) || ts.isArrayLiteralExpression(n) || (ts.isCallExpression(n) && /^(useRef|useState)$/.test(n.expression.getText()))
const nameOf = (n) =>
  ts.isBinaryExpression(n) ? n.left.getText() : ts.isJsxAttribute(n) ? n.name.getText() : n.name && (ts.isIdentifier(n.name) || ts.isStringLiteral(n.name) || ts.isArrayBindingPattern(n.name)) ? n.name.getText() : ''

function sendingLabels(sf) {
  const out = []
  const visit = (n) => {
    if ((ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) && SENDING.test(n.text)) {
      let owner = n.parent
      while (owner && PASS_THROUGH(owner)) owner = owner.parent
      if (owner && /label/i.test(nameOf(owner)))
        out.push({ line: line(sf, n.getStart(sf)), message: `“${n.text}” as the label under a sent message. Owner has asked twice that it never linger: label a message the window has queued at once (“Sent”, “Queued”), move on from backend events, and show a problem state only when the backend reports a failure. scripts/send-check.mjs fails a label still saying “Sending…” 100 ms after Enter.` })
    }
    ts.forEachChild(n, visit)
  }
  visit(sf)
  return out
}

export const MAX_LINES = 600
export const lineCount = (text) => text.split('\n').length - (text.endsWith('\n') ? 1 : 0)

function size(text, css = false) {
  const n = lineCount(text)
  if (n <= MAX_LINES) return []
  if (css) return [{ line: n, lines: n, message: `This stylesheet has ${n} lines; renderer CSS stops at ${MAX_LINES}, like renderer code (app.css had grown to 17,403). Split it by feature: move the rules for one screen or component into styles/<feature>.css and add it where its rules sat, as an @import line in app.css (keeps the cascade order) or an import in the component that uses it. Delete rules no renderer file matches any more rather than moving them.` }]
  return [{ line: n, lines: n, message: `This file has ${n} lines; renderer files stop at ${MAX_LINES}, so an agent reads one whole instead of slicing it by line numbers. Move a feature out into a file of its own (a component in components/ or screens/<screen>/, its state and calls as hooks in data/), rather than growing this one.` }]
}

const MOVES = /^(transform|translate|scale|rotate|opacity|color|background|background-color|fill|stroke|caret-color|accent-color|outline-color|text-decoration-color|border(-(top|right|bottom|left|block|inline)(-(start|end))?)?-color|box-shadow|text-shadow|none)$/
const TIME = /^-?[\d.]+m?s$/
const EASING = /^(ease|ease-in|ease-out|ease-in-out|linear|step-start|step-end|steps\(.*\)|cubic-bezier\(.*\)|linear\(.*\))$/
function layers(value) {
  const parts = [[]]
  let depth = 0
  let word = ''
  const push = () => {
    if (word) parts.at(-1).push(word)
    word = ''
  }
  for (const ch of value) {
    if (ch === '(') depth++
    if (ch === ')') depth--
    if (depth === 0 && ch === ',') {
      push()
      parts.push([])
    } else if (depth === 0 && /\s/.test(ch)) push()
    else word += ch
  }
  push()
  return parts.filter((p) => p.length)
}
const isDur = (w) => /^(calc\(.*)?var\(--([\w-]*-)?dur\b/.test(w) || /^0m?s$/.test(w)
const isEase = (w) => /^var\(--([\w-]*-)?(ease|spring)\b/.test(w)

const TOKENS_CSS = `${RENDERER}styles/tokens.css`
const LITERAL_COLOUR = /#[0-9a-f]{3,8}\b|\b(rgba?|hsla?)\((?!\s*var\()|\b(oklch|oklab|lab|lch|hwb)\(/i
const COLOUR_FIX = 'Name it in styles/tokens.css (both themes’ values if they differ) and use var(--name) here, so the default look and theme packs (~/.neurath/themes) set every colour in one place. For a translucent tint of a fixed colour use rgb(var(--…-rgb) / alpha).'

const SIDE_CHAT = /screen-orch-side|<ChatPane\b[\s\S]*<PaneResizer\b|<PaneResizer\b[\s\S]*<ChatPane\b/

function sideChats(text) {
  const at = text.search(SIDE_CHAT)
  if (at < 0) return []
  return [{ line: text.slice(0, at).split('\n').length, message: 'A chat pane beside a screen is built here by hand. Every side chat pane is one component (Owner asked twice): use SideChatSplit (a screen with a resizable chat on the right) or DockedChat (header, transcript and composer alone) from components/SideChat.tsx, so header, rename, pop-out, close and sending match Sessions and Files.' }]
}

function colours(root) {
  const out = []
  root.walkRules((r) => {
    if (/data-theme/.test(r.selector)) out.push({ line: r.source?.start?.line ?? 0, message: `${r.selector} switches on the theme outside tokens.css. Give the value a token with a light and a dark value in tokens.css and use var(--name) in one rule here.` })
  })
  root.walkDecls((d) => {
    if (LITERAL_COLOUR.test(d.value)) out.push({ line: d.source?.start?.line ?? 0, message: `${d.prop}: ${d.value} has a literal colour. ${COLOUR_FIX}` })
  })
  return out
}

function canvasSelect(root) {
  const out = []
  root.walkRules((r) => {
    const has = (prop, re) => r.nodes.some((n) => n.type === 'decl' && n.prop === prop && re.test(n.value))
    if (has('cursor', /^grab$/) && has('touch-action', /^none$/) && !has('user-select', /^none$/))
      out.push({ line: r.source?.start?.line ?? 0, message: `${r.selector} is a drag-to-pan canvas that lets ⌘A or a drag select its text (Owner asked twice). Add user-select: none and -webkit-user-select: none to this rule, and user-select: text only on panels inside it whose text should be copyable.` })
  })
  return out
}

function motion(root) {
  const out = []
  const at = (node) => node.source?.start?.line ?? 0
  const TOKENS = 'Time it with var(--dur) (or a --dur-* token) and var(--ease) (or an --ease-* token) from tokens.css'
  root.walkDecls((d) => {
    const prop = d.prop.toLowerCase()
    const inKeyframes = d.parent?.parent?.type === 'atrule' && /keyframes$/i.test(d.parent.parent.name)
    if (inKeyframes) {
      if (!MOVES.test(prop) && !/^(animation-timing-function|offset|--)/.test(prop))
        out.push({ line: at(d), message: `@keyframes ${d.parent.parent.params} animates ${prop}. Animate only transform and opacity (colours may fade): moving size, spacing or position re-lays out the page every frame. Use transform: translate/scale instead.` })
      return
    }
    if (prop === 'transition' || prop === 'transition-property') {
      for (const words of layers(d.value)) {
        const moved = prop === 'transition-property' ? words : words.filter((w) => !TIME.test(w) && !EASING.test(w) && !/^var\(/.test(w) && !/^calc\(/.test(w) && !/^(allow-discrete|normal)$/.test(w))
        for (const m of moved) if (!MOVES.test(m) && !m.startsWith('var(')) out.push({ line: at(d), message: `transition moves ${m}. Transition only transform and opacity (colours may fade): moving size, spacing or position re-lays out the page every frame. Use transform instead.` })
        if (prop === 'transition' && !(moved.length === 1 && moved[0] === 'none')) {
          if (words.some((w) => TIME.test(w) && !/^0m?s$/.test(w)) || !words.some(isDur)) out.push({ line: at(d), message: `transition: ${d.value} isn’t timed by --dur. ${TOKENS}.` })
          else if (words.some((w) => EASING.test(w)) || !words.some(isEase)) out.push({ line: at(d), message: `transition: ${d.value} isn’t eased by --ease. ${TOKENS}.` })
        }
      }
    } else if (prop === 'transition-duration' || prop === 'animation-duration') {
      if (layers(d.value).some((w) => !w.every(isDur))) out.push({ line: at(d), message: `${prop}: ${d.value}. ${TOKENS}.` })
    } else if (prop === 'transition-timing-function' || prop === 'animation-timing-function') {
      if (layers(d.value).some((w) => !w.every(isEase))) out.push({ line: at(d), message: `${prop}: ${d.value}. ${TOKENS}.` })
    } else if (prop === 'animation') {
      for (const words of layers(d.value)) {
        if (words.length === 1 && words[0] === 'none') continue
        if (words.includes('infinite')) continue
        if (words.some((w) => TIME.test(w) && !/^0m?s$/.test(w))) out.push({ line: at(d), message: `animation: ${d.value} has a literal duration. ${TOKENS}.` })
        else if (words.some((w) => EASING.test(w))) out.push({ line: at(d), message: `animation: ${d.value} has a literal easing. ${TOKENS}.` })
      }
    }
  })
  return out
}

export function lintTexts(files) {
  const result = new Map()
  const scripts = new Map()
  const keys = new Map()
  const known = loadCache()
  for (const [rel, raw] of files) {
    if (!linted(rel) || raw == null) continue
    const text = raw.toString()
    const key = cacheKey(rel, text)
    if (known.has(key)) {
      result.set(rel, known.get(key).map((p) => ({ ...p })))
      continue
    }
    keys.set(rel, key)
    const found = []
    const add = (rule, fn) => found.push(...timed(rule, fn).map((p) => ({ rule, ...p })))
    result.set(rel, found)
    if (rel.endsWith('.css')) {
      let root
      try {
        root = timed('parse', () => postcss.parse(text, { from: rel }))
      } catch {
        continue
      }
      add('motion', () => motion(root))
      if (rel.startsWith(RENDERER)) add('canvas-select', () => canvasSelect(root))
      add('comments', () => styleComments(root))
      if (rel.startsWith(RENDERER)) add('size', () => size(text, true))
      if (rel.startsWith(RENDERER) && rel !== TOKENS_CSS) add('colours', () => colours(root))
      continue
    }
    const sf = timed('parse', () => ts.createSourceFile(rel, text, ts.ScriptTarget.ES2022, true, scriptKind(rel)))
    if (sf.parseDiagnostics?.length) continue
    add('comments', () => scriptComments(sf))
    if (ON_DEV_RULES[rel]) add('window-on-dev', () => onDevGuard(rel, text))
    if (ORIGIN_RULES[rel]) add('window-origin', () => originGuard(rel, text))
    if ((rel.startsWith('scripts/') || rel.startsWith('src/backend/')) && rel !== 'scripts/chromium.mjs') add('raw-chromium', () => rawChromium(text))
    if (isScript(rel)) continue
    scripts.set(rel, text)
    if (rel.startsWith(RENDERER) && rel.endsWith('.tsx')) add('tsx-exports', () => tsxExports(sf))
    if (rel.startsWith(RENDERER) && !TIMER_HELPERS.has(rel)) add('timers', () => timers(sf))
    if (rel.startsWith(RENDERER)) add('sync-loop', () => syncLoops(sf))
    if (rel.startsWith('src/backend/')) add('handler-in-handler', () => handlerInHandler(sf))
    if (rel === 'src/backend/index.ts') add('view-cache', () => viewCache(text))
    if (rel.startsWith(RENDERER) && /\.tsx?$/.test(rel)) add('size', () => size(text))
    if (rel.startsWith(RENDERER)) add('sending-label', () => sendingLabels(sf))
    if (rel.startsWith(RENDERER) && rel.endsWith('.tsx')) add('raw-field', () => rawFields(sf))
    if (rel.startsWith(RENDERER) && !CHAT_OPEN_HOME.has(rel)) add('chat-open', () => chatOpens(sf))
    if (rel === `${RENDERER}data/chat-window.ts` && !/\bmountingChat\(/.test(text))
      add('chat-open', () => [{ line: 1, message: `useChatWindow must call mountingChat() during render. ${TRANSCRIPT_MOUNT_FIX}` }])
    if (rel === `${RENDERER}data/route.ts` && !/head === 'session'[\s\S]{0,400}\bopeningChat\(/.test(text))
      add('chat-open', () => [{ line: 1, message: `readLocation's session branch must call openingChat(id), so a route or URL open starts agent.view at once (it started +390 ms late without it). ${CHAT_OPEN_FIX}` }])
    if (rel.startsWith(RENDERER)) add('hot-dispose', () => hotDispose(text))
    if (rel.startsWith(RENDERER) && !rel.endsWith('data/close-stack.ts')) add('closable', () => closable(text))
    if (rel.startsWith(RENDERER) && !BOTTOM_POLICY.has(rel)) add('bottom-follow', () => bottomFollow(text))
    add('em-dash', () => emDashes(sf))
    if (rel.startsWith(RENDERER) && rel.endsWith('.tsx') && rel !== `${RENDERER}components/SideChat.tsx`) add('side-chat', () => sideChats(text))
    if (rel === `${RENDERER}data/float-pins.ts` && !/isFloatPinned\(id\) \|\| os\?\.destroy/.test(text))
      add('pin-survives-remount', () => [{ line: 1, message: 'useOsPinWindow must not destroy a still-pinned chat’s OS window on unmount. A hot reload or error-boundary remount unmounts PinnedWindow; destroying its window fires float:closed, which sets the pin closed, and Van collapsed to its pill mid-study (2026-11-24). Keep the cleanup as `isFloatPinned(id) || os?.destroy?.(id)`.' }])
    if (rel === 'src/main/float-windows.ts' && !/if \(wins\.get\(id\) !== win\) return/.test(text))
      add('pin-survives-remount', () => [{ line: 1, message: 'A float window closed by destroy() or replaced must not broadcast float:closed: the renderer reads that as the user closing the pin. Keep `if (wins.get(id) !== win) return` before broadcastClosed in its closed handler.' }])
    if (rel === `${RENDERER}components/Inbox.tsx`) add('row-title', () => rowTitle(text))
    if (rel === 'src/backend/agent.ts') add('waiting-guard', () => waitingGuard(text))
    if (rel === `${RENDERER}data/chat-outgoing.ts`) add('send-first', () => sendFirst(text))
    if (rel.startsWith('src/backend/') && !CROSS_HOST_PATH.has(rel)) add('cross-host-ssh', () => crossHostSsh(text))
    if (rel === 'src/shared/agent-owners.ts') add('agent-owners', () => ownersGuard(text))
    if (rel === 'src/backend/inbox.ts' || rel === 'src/backend/diagram.ts') add('agent-owners', () => (/\bfixedOwnerId\(/.test(text) ? [] : [{ line: 1, message: `no longer applies Owner’s owner map. ${OWNERS_FIX}` }]))
    if (rel === 'src/backend/inbox.ts' && !/t\.state !== 'closed' && byId\.get\(t\.id\)/.test(text)) add('open-tasks-listed', () => [{ line: 1, message: 'inboxView no longer lists every open task chat. A task whose coordinator is homed on another host (Ernest under devbox-homed Harness) has no messages in this backend’s log and vanishes from the Agents list and its search. Keep adding every non-closed, non-archived task id to ids.' }])
    if (rel === `${RENDERER}components/Inbox.tsx` && !/\bfixedOwner\(x\.name\)/.test(text)) add('agent-owners', () => [{ line: 1, message: `no longer applies Owner’s owner map to the Agents list (backend changes only reach his window on a release). ${OWNERS_FIX}` }])
    if (/^src\/renderer\//.test(rel) && /RESEARCH_LEAD_NAMES|tierRole\(x\) === 'CRO'/.test(text)) add('agent-owners', () => [{ line: 1, message: `re-derives who owns an agent in the renderer. ${OWNERS_FIX}` }])
  }
  if (scripts.size) for (const [rel, list] of timed('undefined', () => undefinedNames(scripts))) result.get(rel).unshift(...list.map((p) => ({ rule: 'undefined', ...p })))
  for (const [rel, list] of result) {
    const kept = unique(list)
    result.set(rel, kept)
    if (keys.has(rel)) {
      known.delete(keys.get(rel))
      known.set(keys.get(rel), kept)
      cacheDirty = true
    }
  }
  saveCache()
  return result
}

export const lintText = (rel, text) => lintTexts(new Map([[rel, text]])).get(rel) ?? []

const BOTTOM_POLICY = new Set([`${RENDERER}data/follow-bottom.ts`, `${RENDERER}data/scroll.ts`, `${RENDERER}data/jump-to-latest.ts`, `${RENDERER}data/chat-filter.ts`])
const TO_BOTTOM = /scrollTop\s*=\s*[\w.?]*scrollHeight|scrollTo\(\s*\{\s*top:\s*[\w.?]*scrollHeight|scrollIntoView\([^)]*block:\s*'end'/
const BOTTOM_GATE = /pinned\.current|stuck\.current|wasAtBottom|nearBottom\(/
const BOTTOM_FIX =
  'Owner has asked many times: a list he has scrolled up in must not jump to its bottom when new content arrives. Follow the bottom only if it was at the bottom before the change: use useFollowBottom(ref, [content]) from data/follow-bottom.ts (it also gives a "New activity below" pill state), or gate the write on the same line with pinned.current / wasAtBottom / nearBottom(el).'
function bottomFollow(text) {
  const out = []
  text.split('\n').forEach((l, i) => {
    if (TO_BOTTOM.test(l) && !BOTTOM_GATE.test(l)) out.push({ line: i + 1, message: `scrolls to the bottom without checking he was there. ${BOTTOM_FIX}` })
  })
  return out
}

const CLOSABLE_FIX =
  'Owner: ⌘W closes the innermost open thing (popover, floating chat, side pane) before the window. A pane or floating window registers with useClosable(open, layer, name, close) from data/close-stack.ts, which owns the neurath:close event; popovers need nothing (role="menu"/"dialog" plus an Escape handler is enough).'
const PANE_CLASS = /className=[{"'`][^\n]*\b(side-area|screen-orch-side|float-card|side-pane)\b/
function closable(text) {
  const out = []
  const lines = text.split('\n')
  lines.forEach((l, i) => {
    if (/addEventListener\(\s*(CLOSE_EVENT|'neurath:close')/.test(l)) out.push({ line: i + 1, message: `listens to ⌘W’s close event directly. ${CLOSABLE_FIX}` })
  })
  if (!/useClosable\(/.test(text)) {
    const at = lines.findIndex((l) => PANE_CLASS.test(l))
    if (at >= 0) out.push({ line: at + 1, message: `renders a side pane or floating window that ⌘W can’t close. ${CLOSABLE_FIX}` })
  }
  return out
}

const HOT_DISPOSE_FIX =
  'Vite runs a module’s import.meta.hot.dispose only when that module itself accepts the update, and keeps only the last one registered. A module re-run because it or an import changed keeps its old copy alive through every listener and timer it set up, with all its state: the window’s JS heap grew this way (T-5224). Use moduleCopy (data/module-copy.ts): copy.keep(key, fresh) for state the next copy takes over, copy.onReplace(stop) to remove listeners and timers.'
function hotDispose(text) {
  if (/import\.meta\.hot\??\.accept\(\s*\)/.test(text)) return []
  const out = []
  const lines = text.split('\n')
  lines.forEach((l, i) => {
    if (/import\.meta\.hot\??\.(dispose\(|data\b)/.test(l)) out.push({ line: i + 1, message: `import.meta.hot.dispose/data in a module that doesn’t accept itself. ${HOT_DISPOSE_FIX}` })
  })
  return out
}

const ROW_TITLE = /className="(ib-doing|ag-model)"|\{r\.(doing|model)\}/
function rowTitle(text) {
  const out = []
  text.split('\n').forEach((l, i) => {
    if (ROW_TITLE.test(l) && !/title=/.test(l)) out.push({ line: i + 1, message: 'shows an agent’s title or model beside its name in the Agents list. Owner has asked more than once: rows show only the name, the time and the pin. Put the title and model in the row’s hover text (title=) instead; the chat header and profile page show them.' })
  })
  return out
}

const SEND_FIRST_FIX =
  'A send must call agent.send before anything else that waits: a read, an unarchive or a reopen awaited first held his message 2.7 s between drawn and call (send f55489c2, 2026-11-19). In deliver, call ask() first and run bringBack or any read after it, unawaited.'
function sendFirst(text) {
  const start = text.indexOf('const deliver =')
  if (start < 0) return [{ line: 1, message: `deliver is gone; keep agent.send its first wait. ${SEND_FIRST_FIX}` }]
  const body = text.slice(start)
  const first = body.indexOf('ask()', body.indexOf('const answered'))
  const before = body.slice(body.indexOf('const answered'), first)
  if (first < 0 || /\.then\(|await |\?/.test(before)) return [{ line: text.slice(0, start).split('\n').length, message: `deliver waits on something before agent.send. ${SEND_FIRST_FIX}` }]
  return []
}

const WAITING_FIX =
  'Owner corrected this twice: a question an agent ends its turn on must land in that chat’s Waiting on you list (the chat header’s Status card), whether or not the agent writes it. runTurn calls noteAsked (backend/auto-waiting.ts) once the turn completes and clearAnswered when he types; keep both calls, or move them with the turn-end code.'
function waitingGuard(text) {
  const out = []
  if (!/\bnoteAsked\(config\.dir,/.test(text)) out.push({ line: 1, message: `no longer adds a turn’s ending question to the Waiting list. ${WAITING_FIX}` })
  if (!/\bclearAnswered\(config\.dir,/.test(text)) out.push({ line: 1, message: `no longer clears answered questions when Owner types. ${WAITING_FIX}` })
  return out
}

const OWNERS_FIX =
  'Owner corrected agent ownership more than twice: Scholar (CRO of all research) and Builder are top level, owned by no project; Venture owns Analyst, Steward (now named Keeper, venture-data) and Ive; Builder owns Speed and Lean; Scholar owns Seer and Lab. That lives in src/shared/agent-owners.ts (AGENT_OWNERS) and wins over coordinator fields and heuristics: inbox.ts ownerField and diagram.ts call fixedOwnerId, and the renderer only shows row.owner. Change the map only when Owner says so.'
const OWNERS_WANT = { Scholar: 'null', Builder: 'null', Analyst: "'Venture'", Steward: "'Venture'", Ive: "'Venture'", Keeper: "'Venture'", Speed: "'Builder'", Lean: "'Builder'" }
function ownersGuard(text) {
  const out = []
  for (const [name, want] of Object.entries(OWNERS_WANT))
    if (!new RegExp(`^\\s*${name}: ${want.replace(/'/g, "'")},?$`, 'm').test(text)) out.push({ line: 1, message: `AGENT_OWNERS no longer has ${name}: ${want}. ${OWNERS_FIX}` })
  return out
}

const ON_DEV_FIX =
  'Owner has said many times that his window runs dev permanently. On 2026-11-19 it ran release 2.5 because the Dock’s Neurath.app (node_modules/.neurath, built by scripts/brand-electron.mjs in the app checkout) started `npm run dev` in that release checkout, and follow-release reopened it there. Every launcher starts the dev checkout: pass devCheckoutOf(…) from scripts/launcher.mjs to launcherScript, have the launcher run `npm run window`, and never reopen the window from follow-release.'
const ON_DEV_RULES = {
  'scripts/brand-electron.mjs': [[/launcherScript\(checkout, nodeBin\)/, /const checkout = devCheckoutOf\(/, 'builds the Dock launcher for a checkout that may not be dev']],
  'scripts/install-app.mjs': [[/launcherScript\(checkout, nodeBin\)/, /arg\('--checkout', devCheckoutOf\(repo\)\)/, 'installs /Applications/Neurath.app for a checkout that may not be dev']],
  'scripts/launcher.mjs': [[/./, /nohup npm run window >>/, 'no longer starts the window with `npm run window`']],
  'scripts/follow-release.mjs': [[/Neurath\.app|spawn\(/, /^$/, 'reopens the window from the release checkout after a release']]
}
const ORIGIN_FIX =
  'His window’s localStorage (Agents list pins and groups, every window setting) belongs to the page’s origin. On 2026-11-19 port 5173 was busy at a relaunch, electron-vite took 5174, and his pins, groups and settings vanished. The window must always load WINDOW_ORIGIN (src/shared/window-origin.ts, http://localhost:5173, never changed) and src/main/index.ts must pass it to forwardOrigin as the origin it serves, with ELECTRON_RENDERER_URL only as where those pages come from: `win.loadURL(previewFile ? `${WINDOW_ORIGIN}/` : …)` and `forwardOrigin(…, WINDOW_ORIGIN, process.env.ELECTRON_RENDERER_URL!, …)`.'
const ORIGIN_RULES = {
  'src/shared/window-origin.ts': [[/./, /^export const WINDOW_ORIGIN = 'http:\/\/localhost:5173'$/m, 'changes WINDOW_ORIGIN, which moves his window to an empty store']],
  'src/main/index.ts': [
    [/loadURL\(/, /loadURL\(previewFile \? `\$\{WINDOW_ORIGIN\}\/`/, 'loads his window on an origin other than WINDOW_ORIGIN'],
    [/forwardOrigin\(/, /forwardOrigin\([^,]+,[^,]+, WINDOW_ORIGIN, process\.env\.ELECTRON_RENDERER_URL!/, 'serves forwardOrigin on an origin other than WINDOW_ORIGIN']
  ]
}
function originGuard(rel, text) {
  return ORIGIN_RULES[rel].filter(([when, need]) => when.test(text) && !need.test(text)).map(([, , what]) => ({ line: 1, message: `${what}. ${ORIGIN_FIX}` }))
}

function onDevGuard(rel, text) {
  return ON_DEV_RULES[rel].filter(([when, need]) => when.test(text) && !need.test(text)).map(([, , what]) => ({ line: 1, message: `${what}. ${ON_DEV_FIX}` }))
}

const RAW_CHROMIUM_FIX =
  'On 2026-11-30 a headless Chromium GPU process ran at 590% CPU on devbox (load 15.2) and nobody could tell which chat started it. Launch Chromium through scripts/chromium.mjs (launchChromium, launchChromiumServer, launchChromiumPersistent, or cappedOptions for your own launch): it runs under batch-run (nice 10, CPU-capped in batch.slice), turns the GPU off and tags the process with --owner=<chat id> so loadrec can name the chat.'
const RAW_CHROMIUM = /\bchromium\.(launch|launchServer|launchPersistentContext)\(/
function rawChromium(text) {
  const out = []
  text.split('\n').forEach((l, i) => {
    if (RAW_CHROMIUM.test(l) && !/cappedOptions\(/.test(l)) out.push({ line: i + 1, message: `launches Chromium without the CPU cap, GPU off and chat tag. ${RAW_CHROMIUM_FIX}` })
  })
  return out
}

const CROSS_HOST_FIX =
  'Builder found three screens in one week that read another host with a fresh ssh per call (Runs 4.0 s, Notebooks 6.2 s, compute.board 3.2 s on a 300–450 ms link). Every backend read that crosses hosts goes through src/backend/cross-host.ts: wrap the read in crossHostRead(key, ttlMs, load) so it answers from the shared stale-while-revalidate cache, kept on disk across backend restarts, and run ssh commands with onOtherHost(host, command, { input, timeout }) (or onHost from hosts.ts) and port forwards with forwardPorts(host, ports), which ride the persistent ControlMaster in ssh-master.ts. A long-lived stream may use sshStream from ssh-master.ts.'
const CROSS_HOST_PATH = new Set(['src/backend/ssh-master.ts', 'src/backend/hosts.ts', 'src/backend/cross-host.ts'])
const FRESH_SSH = [/\b(spawn|spawnSync|execFile|execFileSync|exec|execSync)\(\s*(['"`]ssh\b|process\.env\.HARNESS_SSH)/, /process\.env\.HARNESS_SSH\s*\|\|\s*['"]ssh['"]/, /subprocess\.\w+\(\s*\[\s*['"]ssh['"]/]
function crossHostSsh(text) {
  const out = []
  text.split('\n').forEach((l, i) => {
    if (!/sshOptions\(/.test(l) && FRESH_SSH.some((re) => re.test(l))) out.push({ line: i + 1, message: `spawns its own ssh, outside the one cross-host path. ${CROSS_HOST_FIX}` })
  })
  if (/\bnew Tunnel\(|\bforwardPorts\(/.test(text) && !/\bcrossHostRead\(/.test(text)) {
    const at = text.split('\n').findIndex((l) => /\bfetch\(/.test(l))
    if (at >= 0) out.push({ line: at + 1, message: `fetches through an ssh port forward with no crossHostRead, so each call pays the cross-host round trips (lessons.status took over 10 s this way). ${CROSS_HOST_FIX}` })
  }
  return out
}

function unique(list) {
  const seen = new Set()
  return list.filter((p) => {
    const k = `${p.rule}\0${p.line}\0${p.message}`
    return !seen.has(k) && seen.add(k)
  })
}

export function allowance(root = ROOT) {
  try {
    return JSON.parse(readFileSync(join(root, 'scripts/lint-allow.json'), 'utf8'))
  } catch {
    return {}
  }
}

export function lintBatch(files, allow = allowance()) {
  const out = []
  for (const [rel, problems] of lintTexts(files))
    for (const rule of new Set(problems.map((p) => p.rule))) {
      const mine = problems.filter((p) => p.rule === rule)
      if (rule === 'size') {
        const most = allow.size?.[rel]
        const [p] = mine
        if (!most || p.lines > most) out.push(`${rel}:${p.line} [size] ${p.message}${most ? ` (it may keep up to ${most}, its size when the cap came in, scripts/lint-allow.json)` : ''}`)
        continue
      }
      const keep = allow[rule]?.[rel] ?? 0
      if (mine.length > keep) out.push(...mine.map((p) => `${rel}:${p.line} [${rule}] ${p.message}${keep ? ` (this file may keep ${keep} from before lint, scripts/lint-allow.json; it has ${mine.length})` : ''}`))
    }
  return out
}

export function changedFiles(root) {
  const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).split('\n').filter(Boolean)
  const base = git('merge-base', 'HEAD', 'origin/dev')[0]
  return [...new Set([...git('diff', '--name-only', base), ...git('ls-files', '--others', '--exclude-standard')])]
}

export function lintPaths(root, files) {
  const texts = new Map(files.filter((rel) => linted(rel) && existsSync(join(root, rel))).map((rel) => [rel, readFileSync(join(root, rel), 'utf8')]))
  return lintBatch(texts, allowance(root))
}

export function portProblems(root) {
  const cfg = join(root, 'electron.vite.config.ts')
  if (!existsSync(cfg)) return []
  const text = readFileSync(cfg, 'utf8')
  const out = []
  if (/\b5173\b/.test(text)) out.push('electron.vite.config.ts: port 5173 is the Venture preview\'s; give the renderer another port (5317).')
  if (!/renderer:\s*\{[\s\S]*?server:\s*\{[^}]*port:\s*\d+[^}]*strictPort:\s*true/.test(text)) out.push('electron.vite.config.ts: renderer needs server { port: <not 5173>, strictPort: true }, or vite falls back to 5173 and takes the Venture preview\'s port.')
  return out
}

function allFiles(root) {
  const walk = (dir) => readdirSync(join(root, dir)).flatMap((n) => {
    const p = join(dir, n)
    if (n === 'vendor' || n === 'node_modules') return []
    return statSync(join(root, p)).isDirectory() ? walk(p) : [p]
  })
  return [...walk('src'), ...walk('scripts')].filter(linted)
}

if (process.argv[1] && resolve(process.argv[1]) === import.meta.filename) {
  const args = process.argv.slice(2)
  const root = process.cwd()
  const t = Date.now()
  if (args[0] === '--count') {
    const counts = {}
    const all = lintTexts(new Map(allFiles(root).map((rel) => [rel, readFileSync(join(root, rel), 'utf8')])))
    for (const [rel, problems] of all) for (const p of problems) ((counts[p.rule] ??= {})[rel] = p.rule === 'size' ? p.lines : (counts[p.rule][rel] ?? 0) + 1)
    console.log(JSON.stringify(counts, null, 2))
  } else {
    const files = args[0] === '--all' ? allFiles(root) : args.length ? args.map((a) => relative(root, resolve(a))) : changedFiles(root)
    const problems = [...lintPaths(root, files), ...portProblems(root)]
    for (const p of problems) console.log(p)
    if (process.env.LINT_TIMING) console.log([...TIMES].sort((a, b) => b[1] - a[1]).map(([k, v]) => `  ${k}: ${v.toFixed(0)} ms`).join('\n') || '  (all files cached)')
    console.log(`lint: ${problems.length ? `${problems.length} problem${problems.length === 1 ? '' : 's'}` : 'clean'} in ${files.filter(linted).length} files, ${Date.now() - t} ms`)
    process.exitCode = problems.length ? 1 : 0
  }
}
