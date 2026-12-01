import { chmodSync, existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium } from '@playwright/test'
import { cappedArgs as sharedArgs, cappedWrapper, chatIdOf, headlessShellOf } from '../src/shared/chromium-cap.ts'

export { cappedWrapper, headlessShellOf }
export const chatId = () => chatIdOf(process.env)

const BATCH_RUN = process.env.HARNESS_BATCH_RUN ?? join(homedir(), '.local', 'bin', 'batch-run')
const CPU_QUOTA = process.env.HARNESS_CHROMIUM_CPU || '200%'

export const cappedArgs = (args = [], id = chatId()) => sharedArgs(args, id)

function wrapperPath(real) {
  if (process.platform !== 'linux' || !BATCH_RUN || !existsSync(BATCH_RUN)) return undefined
  const dir = join(tmpdir(), `neurath-chromium-${process.getuid?.() ?? 0}`)
  mkdirSync(dir, { recursive: true })
  const path = join(dir, 'chrome-capped')
  writeFileSync(path, cappedWrapper(real, BATCH_RUN, CPU_QUOTA))
  chmodSync(path, 0o755)
  return path
}


function realExecutable(chrome, headless) {
  const shell = headlessShellOf(chrome)
  return headless && existsSync(shell) ? shell : chrome
}

export function cappedOptions(options = {}, engine = chromium) {
  const real = options.executablePath || realExecutable(engine.executablePath(), options.headless !== false)
  const executablePath = wrapperPath(real) ?? options.executablePath
  return { ...options, ...(executablePath && { executablePath }), args: cappedArgs(options.args), env: { ...process.env, ...options.env, NEURATH_CHAT_ID: chatId() } }
}

export const launchChromium = (options = {}) => chromium.launch(cappedOptions(options))
export const launchChromiumServer = (options = {}) => chromium.launchServer(cappedOptions(options))
export const launchChromiumPersistent = (dir, options = {}) => chromium.launchPersistentContext(dir, cappedOptions(options))
