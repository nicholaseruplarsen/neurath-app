import { spawn } from 'node:child_process'
import { accessSync, closeSync, constants, mkdirSync, openSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { delimiter, dirname, join } from 'node:path'

export interface AutostartDeps {
  probe: (url: string) => Promise<boolean>
  start: (bin: string, args: string[], log: string) => number | undefined
  alive: (pid: number) => boolean
  env: NodeJS.ProcessEnv
  dir: string
}

export async function ensureRunlog(url: string, deps: AutostartDeps): Promise<string> {
  if (deps.env.HARNESS_RUNLOG_AUTOSTART === '0') return 'not started: turned off by HARNESS_RUNLOG_AUTOSTART=0'
  const target = new URL(url)
  if (!['127.0.0.1', 'localhost', '[::1]'].includes(target.hostname)) return `not started: ${url} isn't on this machine`
  if (await deps.probe(url)) return `already running at ${url}`
  const pidFile = join(deps.dir, 'runlog.pid')
  const earlier = Number(readOr(pidFile, ''))
  if (earlier && deps.alive(earlier)) return `already starting (pid ${earlier})`
  const bin = findRunlog(deps.env)
  if (!bin) return 'not started: no runlog command on PATH or in ~/.local/bin'
  const port = target.port || (target.protocol === 'https:' ? '443' : '80')
  const log = join(deps.dir, 'runlog.log')
  mkdirSync(deps.dir, { recursive: true })
  const pid = deps.start(bin, ['--no-auth', '--host', target.hostname.replace(/^\[|\]$/g, ''), '--port', port], log)
  if (!pid) return `not started: ${bin} could not be run`
  writeFileSync(pidFile, String(pid))
  return `started ${bin} --no-auth on ${url} (pid ${pid}, log ${log})`
}

export function findRunlog(env: NodeJS.ProcessEnv): string | null {
  const dirs = [...(env.PATH ?? '').split(delimiter).filter(Boolean), join(env.HOME || homedir(), '.local/bin')]
  for (const d of dirs) {
    const bin = join(d, 'runlog')
    try {
      accessSync(bin, constants.X_OK)
      return bin
    } catch {
    }
  }
  return null
}

function readOr(file: string, fallback: string): string {
  try {
    return readFileSync(file, 'utf8').trim()
  } catch {
    return fallback
  }
}

export function autostartDeps(env: NodeJS.ProcessEnv = process.env, dir = join(homedir(), '.neurath')): AutostartDeps {
  return {
    env,
    dir,
    probe: async (url) => {
      try {
        await fetch(url, { signal: AbortSignal.timeout(1500) })
        return true
      } catch {
        return false
      }
    },
    start: (bin, args, log) => {
      mkdirSync(dirname(log), { recursive: true })
      const out = openSync(log, 'a')
      try {
        const child = spawn(bin, args, { detached: true, stdio: ['ignore', out, out], env })
        child.on('error', () => undefined)
        child.unref()
        return child.pid
      } finally {
        closeSync(out)
      }
    },
    alive: (pid) => {
      try {
        process.kill(pid, 0)
        return true
      } catch (e) {
        return (e as NodeJS.ErrnoException).code === 'EPERM'
      }
    }
  }
}
