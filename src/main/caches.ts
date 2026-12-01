import { existsSync, lstatSync, mkdirSync, renameSync, rmSync, symlinkSync } from 'node:fs'
import { join } from 'node:path'

const CACHES = ['Cache', 'Code Cache', 'GPUCache', 'DawnGraphiteCache', 'DawnWebGPUCache']

export function unindexCaches(profile: string, into: string): void {
  for (const name of CACHES) {
    const path = join(profile, name)
    try {
      if (existsSync(path) && lstatSync(path).isSymbolicLink()) continue
      const target = join(into, name)
      mkdirSync(target, { recursive: true })
      const link = `${path}.${process.pid}.link`
      rmSync(link, { force: true })
      symlinkSync(target, link, 'dir')
      if (existsSync(path)) {
        const old = `${path}.${process.pid}.old`
        renameSync(path, old)
        renameSync(link, path)
        rmSync(old, { recursive: true, force: true })
      } else renameSync(link, path)
    } catch (e) {
      console.warn(`[neurath] ${name} stays in the profile: ${(e as Error).message}`)
    }
  }
}
