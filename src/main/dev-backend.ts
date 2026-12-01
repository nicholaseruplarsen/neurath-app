import { existsSync, mkdirSync, watch, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type { BuildContext, BuildOptions, BuildResult, Plugin } from 'esbuild'
import { planHot, Statefulness, type HotModule } from './hot-plan'

export type OnBuilt = (entry: string, swap: string[] | null) => void

export async function watchBackend(root: string, onBuilt: OnBuilt): Promise<{ entry: string; stop: () => Promise<void> }> {
  const outdir = join(root, 'out/backend-dev')
  const outfile = join(outdir, 'index.js')
  const indexPath = join(root, 'src/backend/index.ts')
  const runnerPath = join(root, 'src/backend/runner-main.ts')
  const supervisorPath = join(root, 'src/main/backend.ts')
  const runtime = join(root, 'src/backend/hot.ts')
  const scopeFile = join(root, 'src/backend/hot-scope.ts')
  const fsFile = join(root, 'src/backend/hot-fs.ts')
  const esbuildName = 'esbuild'
  const esbuild = (await import(esbuildName)) as typeof import('esbuild')
  let state: Statefulness | null = null
  let ts: typeof import('typescript') | null = null
  if (process.env.HARNESS_HOT_SWAP !== '0' && [runtime, scopeFile, fsFile].every((f) => existsSync(f))) {
    try {
      const tsName = 'typescript'
      const m = (await import(tsName)) as typeof import('typescript') & { default?: typeof import('typescript') }
      ts = m.default ?? m
      state = new Statefulness(ts)
    } catch (e) {
      console.log(`[neurath] backend: every change restarts it (no TypeScript to read it with: ${(e as Error).message})`)
    }
  }

  const base: BuildOptions = {
    absWorkingDir: root,
    bundle: true,
    platform: 'node',
    format: 'cjs',
    target: 'node22',
    external: ['electron'],
    sourcemap: 'linked',
    logLevel: 'warning',
    write: false,
    metafile: true
  }
  const redirect = (plan: HotModule[]): Plugin => ({
    name: 'neurath-hot',
    setup(build) {
      const bySpec = new Map(plan.map((m) => [m.specifier, m.name]))
      build.onResolve({ filter: /^\./ }, (a) => (a.importer === indexPath && bySpec.has(a.path) ? { path: bySpec.get(a.path)!, namespace: 'neurath-hot' } : undefined))
      build.onLoad({ filter: /.*/, namespace: 'neurath-hot' }, (a) => ({
        contents: `module.exports = require(${JSON.stringify(runtime)}).hotModule(${JSON.stringify(a.path)})`,
        loader: 'js',
        resolveDir: dirname(indexPath)
      }))
    }
  })
  const scopedFs: Plugin = {
    name: 'neurath-hot-fs',
    setup(build) {
      build.onResolve({ filter: /^(node:)?fs$/ }, (a) => (a.importer === fsFile ? undefined : { path: fsFile }))
    }
  }

  let plan: HotModule[] = []
  let main: BuildContext | null = null
  let hot: BuildContext | null = null
  let mainInputs = new Set<string>()
  let hotInputs = new Map<string, Set<string>>()
  const written = new Map<string, string>()

  const contexts = async (next?: HotModule[]): Promise<void> => {
    plan = next ?? (state && ts ? await planHot(root, esbuild, state, ts).catch(() => []) : [])
    await Promise.all([main?.dispose(), hot?.dispose()])
    hotInputs = new Map()
    main = await esbuild.context({ ...base, entryPoints: { index: indexPath, ...(existsSync(runnerPath) ? { runner: runnerPath } : {}), ...(existsSync(supervisorPath) ? { supervisor: supervisorPath } : {}) }, outdir, plugins: plan.length ? [redirect(plan)] : [] })
    hot = plan.length
      ? await esbuild.context({ ...base, entryPoints: Object.fromEntries(plan.map((m) => [m.name, m.path])), outdir: join(outdir, 'hot'), inject: [scopeFile], plugins: [scopedFs] })
      : null
  }
  const take = (r: BuildResult): string[] => {
    const changed: string[] = []
    for (const f of r.outputFiles ?? []) {
      if (written.get(f.path) === f.text) continue
      mkdirSync(dirname(f.path), { recursive: true })
      writeFileSync(f.path, f.text)
      written.set(f.path, f.text)
      changed.push(f.path)
    }
    return changed
  }
  const local = (files: string[]) => new Set(files.filter((f) => f.startsWith('src/')))
  const buildMain = async (): Promise<boolean> => {
    const r = await main!.rebuild()
    mainInputs = local(Object.keys(r.metafile!.inputs))
    const changed = take(r)
    for (const f of r.outputFiles ?? []) if (changed.length && !changed.includes(f.path)) writeFileSync(f.path, f.text)
    return changed.includes(outfile)
  }
  const buildHot = async (): Promise<string[]> => {
    if (!hot) return []
    const r = await hot.rebuild()
    hotInputs = new Map(plan.map((m) => [m.name, local(Object.keys(r.metafile!.outputs[`out/backend-dev/hot/${m.name}.js`]?.inputs ?? {}))]))
    return take(r)
      .map((f) => plan.find((m) => join(outdir, 'hot', `${m.name}.js`) === f)?.name)
      .filter((n): n is string => !!n)
  }
  const sound = (): boolean =>
    plan.every((m) => {
      const mine = hotInputs.get(m.name)
      const own = m.path.slice(root.length + 1)
      return !!mine && ![...mine].some((f) => mainInputs.has(f) && (f === own || state!.stateful(join(root, f))))
    })
  const buildAll = async (): Promise<void> => {
    await Promise.all([buildMain(), buildHot()])
    if (sound()) return
    await contexts([])
    await buildMain()
  }

  await contexts()
  await buildAll()

  const step = async (changed: Set<string>): Promise<void> => {
    const t = performance.now()
    if (changed.has('src/backend/index.ts') && state && ts) {
      const next = await planHot(root, esbuild, state, ts).catch(() => [])
      if (JSON.stringify(next) !== JSON.stringify(plan)) {
        await contexts(next)
        await buildAll()
        return onBuilt(outfile, null)
      }
    }
    const inMain = [...changed].some((f) => mainInputs.has(f))
    const inHot = [...changed].some((f) => [...hotInputs.values()].some((s) => s.has(f)))
    if (!inMain && !inHot) return
    const [restart, swap] = await Promise.all([inMain ? buildMain() : false, inHot ? buildHot() : []])
    if (!sound()) {
      await contexts()
      await buildAll()
      return onBuilt(outfile, null)
    }
    if (restart) onBuilt(outfile, null)
    else if (swap.length) {
      console.log(`[neurath] backend: swapping ${swap.join(', ')} (built in ${Math.round(performance.now() - t)} ms)`)
      onBuilt(outfile, swap)
    }
  }

  const pending = new Set<string>()
  let timer: ReturnType<typeof setTimeout> | undefined
  let running = false
  const run = async (): Promise<void> => {
    if (running) return
    running = true
    try {
      while (pending.size) {
        const changed = new Set(pending)
        pending.clear()
        await step(changed).catch(() => {})
      }
    } finally {
      running = false
    }
  }
  const watcher = watch(join(root, 'src'), { recursive: true }, (_event, name) => {
    if (!name) return
    pending.add(`src/${String(name).split('\\').join('/')}`)
    clearTimeout(timer)
    timer = setTimeout(() => void run(), 30)
  })
  return {
    entry: outfile,
    stop: async () => {
      watcher.close()
      clearTimeout(timer)
      await Promise.all([main?.dispose(), hot?.dispose()])
    }
  }
}
