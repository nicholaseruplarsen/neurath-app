import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const ts = require('typescript')

const EVENTS = new Set(['onClick', 'onDoubleClick', 'onChange', 'onSubmit', 'onSelect', 'onToggle', 'onContextMenu'])
const CONTROL_TAGS = new Set(['button', 'input', 'select', 'textarea', 'a', 'summary', 'option', 'li', 'div', 'span', 'tr', 'label', 'form'])
const PERSIST_HOOKS = /^(usePersistentState|usePersistentSelect|useSetting|useWindowSetting)$/
const BACKEND = /\bneurath\.call\b|\bbackendCall\(|\bcallBackend\(|\bupdatePersistent\(|\brunUiAction\(|\bui\.run\b/

const PURE = new Set(['if', 'for', 'while', 'switch', 'return', 'typeof', 'void', 'String', 'Number', 'Boolean', 'Math', 'JSON', 'Array', 'Object', 'Date', 'Set', 'Map', 'parseInt', 'parseFloat', 'isNaN', 'clamp', 'navigate'])

const clean = (s) => s?.replace(/\s+/g, ' ').trim() || null
const literal = (node) => {
  if (!node) return null
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) return node.text
  if (ts.isJsxExpression(node)) return literal(node.expression)
  return null
}
const attrOf = (el, name) => el.attributes.properties.find((p) => ts.isJsxAttribute(p) && p.name.getText() === name)

function labelOf(el) {
  for (const n of ['aria-label', 'title', 'placeholder']) {
    const a = attrOf(el, n)
    const v = a?.initializer && literal(a.initializer)
    if (v) return clean(v)
  }
  const parent = el.parent
  if (ts.isJsxElement(parent)) {
    const parts = []
    const walk = (n) => {
      if (ts.isJsxText(n)) parts.push(n.text)
      else if (ts.isJsxElement(n)) n.children.forEach(walk)
    }
    parent.children.forEach(walk)
    const t = clean(parts.join(' '))
    if (t && /\p{L}/u.test(t)) return t.slice(0, 60)
  }
  return null
}

export function unmarkedControls(rel, text) {
  const sf = ts.createSourceFile(rel, text, ts.ScriptTarget.ES2022, true, ts.ScriptKind.TSX)
  const persisted = new Set()
  const local = new Set()
  const fns = new Map()
  const collect = (n) => {
    if (ts.isVariableDeclaration(n) && n.initializer) {
      const init = n.initializer
      const hook = ts.isCallExpression(init) ? init.expression.getText(sf) : ''
      if (ts.isArrayBindingPattern(n.name) && n.name.elements[1] && ts.isBindingElement(n.name.elements[1])) {
        const setter = n.name.elements[1].name.getText(sf)
        if (PERSIST_HOOKS.test(hook)) persisted.add(setter)
        else if (/^(React\.)?useState$|^useReducer$/.test(hook)) local.add(setter)
      }
      if (ts.isIdentifier(n.name) && (ts.isArrowFunction(init) || ts.isFunctionExpression(init) || (ts.isCallExpression(init) && /^(React\.)?use(Callback|Event|Latest)$/.test(hook))))
        fns.set(n.name.text, init.getText(sf))
    }
    if (ts.isFunctionDeclaration(n) && n.name && n.body) fns.set(n.name.text, n.body.getText(sf))
    ts.forEachChild(n, collect)
  }
  collect(sf)
  const expand = (code, depth = 0) => {
    if (depth > 1) return code
    let out = code
    for (const m of code.matchAll(/\b([A-Za-z_$][\w$]*)\s*(?:\(|$)/g)) if (fns.has(m[1]) && !local.has(m[1]) && !persisted.has(m[1])) out += '\n' + expand(fns.get(m[1]), depth + 1)
    if (fns.has(code.trim())) out += '\n' + expand(fns.get(code.trim()), depth + 1)
    return out
  }
  const verdict = (code) => {
    if (BACKEND.test(code)) return 'covered'
    const calls = [...code.matchAll(/\b(set[A-Z][\w$]*)\s*\(/g)].map((m) => m[1])
    if (calls.some((c) => persisted.has(c))) return 'covered'
    const others = [...code.matchAll(/(?<![\w$.])([A-Za-z_$][\w$]*)\s*\(/g)].map((m) => m[1]).filter((c) => !local.has(c) && !fns.has(c) && !PURE.has(c))
    if (others.length) return 'other'
    if (calls.some((c) => local.has(c)) || /\blocation\.hash\s*=|\bnavigate\(/.test(code)) return 'gap'
    return 'other'
  }
  const out = []
  const visit = (n) => {
    if (ts.isJsxOpeningElement(n) || ts.isJsxSelfClosingElement(n)) {
      const tag = n.tagName.getText(sf)
      if (CONTROL_TAGS.has(tag) && !attrOf(n, 'data-action')) {
        for (const p of n.attributes.properties) {
          if (!ts.isJsxAttribute(p) || !EVENTS.has(p.name.getText(sf)) || !p.initializer) continue
          const code = p.initializer.getText(sf).replace(/^\{|\}$/g, '')
          if (verdict(expand(code)) !== 'gap') continue
          out.push({ tag, event: p.name.getText(sf), label: labelOf(n) ?? clean(code).slice(0, 60) })
          break
        }
      }
    }
    if (ts.isObjectLiteralExpression(n)) {
      const props = new Map(n.properties.filter((p) => p.name && ts.isPropertyAssignment(p)).map((p) => [p.name.getText(sf), p]))
      const label = props.get('label')
      const run = props.get('run')
      if (label && run && !props.has('action')) {
        const name = literal(label.initializer)
        if (name && verdict(expand(run.initializer.getText(sf))) === 'gap') out.push({ tag: 'menu item', event: 'run', label: clean(name) })
      }
    }
    ts.forEachChild(n, visit)
  }
  visit(sf)
  return out
}

export function controlGaps(t) {
  const out = []
  const actions = new Set([...t.read('src/shared/control.ts').matchAll(/name:\s*'(ui\.\w+)'/g)].map((m) => m[1]))
  for (const f of t.files('src/renderer/src').filter((x) => x.endsWith('.tsx'))) {
    const text = t.read(f)
    for (const m of text.matchAll(/\bdata-action="([^"]*)"|\baction:\s*'([^']*)'/g)) {
      const name = m[1] ?? m[2]
      if (name !== 'local' && name.startsWith('ui.') && !actions.has(name)) out.push(`control ${f.replace('src/renderer/src/', '')} names ${name}, which isn’t in UI_ACTIONS (src/shared/control.ts): add it there and to data/ui-actions.ts, or name the action it is`)
    }
    const seen = new Set()
    for (const c of unmarkedControls(f, text)) {
      const line = `control ${f.replace('src/renderer/src/', '')} ${c.tag} “${c.label}” (${c.event}) only changes window state: add data-action="ui.…" naming its ui.* action (add one to UI_ACTIONS and data/ui-actions.ts if agents lack it), or data-action="local" when it is view-only`
      if (seen.has(line)) continue
      seen.add(line)
      out.push(line)
    }
  }
  return out
}
