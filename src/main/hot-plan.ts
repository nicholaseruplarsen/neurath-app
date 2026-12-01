import { readFileSync } from 'node:fs'
import { join, relative } from 'node:path'

export interface HotModule {
  name: string
  path: string
  specifier: string
}

type Ts = typeof import('typescript')
type Esbuild = typeof import('esbuild')

const RUNTIME = new Set(['src/backend/hot.ts', 'src/backend/hot-scope.ts', 'src/backend/hot-fs.ts'])

export class Statefulness {
  private seen = new Map<string, { text: string; stateful: boolean }>()
  constructor(private ts: Ts) {}

  stateful(file: string): boolean {
    let text = ''
    try {
      text = readFileSync(file, 'utf8')
    } catch {
      return true
    }
    const was = this.seen.get(file)
    if (was && was.text === text) return was.stateful
    const stateful = this.read(file, text)
    this.seen.set(file, { text, stateful })
    return stateful
  }

  private read(file: string, text: string): boolean {
    const ts = this.ts
    const src = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, false)
    const constructs = (n: import('typescript').Node): boolean => {
      if (ts.isNewExpression(n)) return true
      if (ts.isFunctionLike(n)) return false
      return ts.forEachChild(n, constructs) === true
    }
    for (const s of src.statements) {
      if (ts.isImportDeclaration(s) || ts.isImportEqualsDeclaration(s) || ts.isExportDeclaration(s) || ts.isTypeAliasDeclaration(s)) continue
      if (ts.isInterfaceDeclaration(s) || ts.isFunctionDeclaration(s) || ts.isEnumDeclaration(s) || ts.isModuleDeclaration(s)) continue
      if (ts.isClassDeclaration(s)) {
        const mutableStatic = s.members.some(
          (m) => ts.isClassStaticBlockDeclaration(m) || (ts.isPropertyDeclaration(m) && m.modifiers?.some((x) => x.kind === ts.SyntaxKind.StaticKeyword) && !m.modifiers.some((x) => x.kind === ts.SyntaxKind.ReadonlyKeyword))
        )
        if (mutableStatic) return true
        continue
      }
      if (ts.isVariableStatement(s)) {
        if (!(s.declarationList.flags & ts.NodeFlags.Const)) return true
        if (s.declarationList.declarations.some((d) => d.initializer && constructs(d.initializer))) return true
        continue
      }
      if (ts.isExportAssignment(s) && !constructs(s.expression)) continue
      return true
    }
    return false
  }
}

function usedAtStart(ts: Ts, indexPath: string): Set<string> {
  const src = ts.createSourceFile(indexPath, readFileSync(indexPath, 'utf8'), ts.ScriptTarget.Latest, true)
  const from = new Map<string, string>()
  for (const s of src.statements) {
    if (!ts.isImportDeclaration(s) || !ts.isStringLiteral(s.moduleSpecifier) || !s.importClause || s.importClause.isTypeOnly) continue
    const spec = s.moduleSpecifier.text
    const c = s.importClause
    if (c.name) from.set(c.name.text, spec)
    const b = c.namedBindings
    if (b && ts.isNamespaceImport(b)) from.set(b.name.text, spec)
    if (b && ts.isNamedImports(b)) for (const e of b.elements) if (!e.isTypeOnly) from.set(e.name.text, spec)
  }
  const start = new Set<string>()
  const visit = (n: import('typescript').Node, fn: import('typescript').Node | null): void => {
    if (ts.isImportDeclaration(n)) return
    if (ts.isIdentifier(n) && from.has(n.text)) {
      const atStart = !fn || (ts.isFunctionDeclaration(fn) && fn.name?.text === 'serve')
      if (atStart) start.add(from.get(n.text)!)
    }
    ts.forEachChild(n, (c) => visit(c, ts.isFunctionLike(n) ? n : fn))
  }
  visit(src, null)
  return start
}

export async function planHot(root: string, esbuild: Esbuild, state: Statefulness, ts: Ts): Promise<HotModule[]> {
  const indexRel = 'src/backend/index.ts'
  const indexPath = join(root, indexRel)
  const r = await esbuild.build({
    absWorkingDir: root,
    entryPoints: [indexPath],
    bundle: true,
    platform: 'node',
    format: 'cjs',
    target: 'node22',
    external: ['electron'],
    write: false,
    metafile: true,
    logLevel: 'silent',
    outfile: join(root, 'out/backend-dev/plan.js')
  })
  const imports = new Map<string, { path: string; original?: string }[]>()
  for (const [file, v] of Object.entries(r.metafile.inputs)) if (file.startsWith('src/')) imports.set(file, v.imports.filter((i) => i.path.startsWith('src/')))
  const closure = (file: string, into = new Set<string>()): Set<string> => {
    if (into.has(file)) return into
    into.add(file)
    for (const i of imports.get(file) ?? []) closure(i.path, into)
    return into
  }
  const direct = (imports.get(indexRel) ?? []).filter((i) => i.path.startsWith('src/backend/') && !RUNTIME.has(i.path) && i.original)
  const start = usedAtStart(ts, indexPath)
  const hot: HotModule[] = []
  for (const m of direct) {
    if (start.has(m.original!)) continue
    const others = new Set<string>([indexRel])
    for (const o of direct) if (o.path !== m.path) closure(o.path, others)
    const mine = closure(m.path)
    if (others.has(m.path)) continue
    if ([...mine].some((f) => others.has(f) && state.stateful(join(root, f)))) continue
    const name = relative('src/backend', m.path).replace(/\.tsx?$/, '').replace(/[\\/]/g, '__')
    hot.push({ name, path: join(root, m.path), specifier: m.original! })
  }
  return hot
}
