import { chmodSync, existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { cappedArgs, cappedWrapper, chatIdOf } from '../shared/chromium-cap'

type LaunchOptions = { executablePath?: string; args?: string[]; env?: Record<string, string | undefined> }

function batchRunWrapperPath(real: string): string | undefined {
  const batchRun = process.env.HARNESS_BATCH_RUN ?? join(homedir(), '.local', 'bin', 'batch-run')
  if (process.platform !== 'linux' || !batchRun || !existsSync(batchRun)) return undefined
  const dir = join(tmpdir(), `neurath-chromium-${process.getuid?.() ?? 0}`)
  mkdirSync(dir, { recursive: true })
  const path = join(dir, `capped-${Buffer.from(real).toString('hex').slice(-24)}`)
  writeFileSync(path, cappedWrapper(real, batchRun, process.env.HARNESS_CHROMIUM_CPU || '200%'))
  chmodSync(path, 0o755)
  return path
}

export function cappedOptions<T extends LaunchOptions>(options: T): T {
  const id = chatIdOf(process.env)
  const executablePath = (options.executablePath && batchRunWrapperPath(options.executablePath)) || options.executablePath
  return { ...options, ...(executablePath && { executablePath }), args: cappedArgs(options.args, id), env: { ...process.env, ...options.env, NEURATH_CHAT_ID: id } }
}
