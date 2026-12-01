import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { launchChromiumServer } from './chromium.mjs'

const [dir, version] = process.argv.slice(2)
const IDLE_MS = Number(process.env.HARNESS_HEADLESS_IDLE_MS) || (process.platform === 'darwin' ? 3 : 30) * 60_000
const leases = join(dir, 'leases')
const info = join(dir, 'server.json')
mkdirSync(leases, { recursive: true })

const alive = (pid) => {
  try {
    process.kill(pid, 0)
    return true
  } catch (e) {
    return e.code === 'EPERM'
  }
}

const server = await launchChromiumServer({ headless: true })
writeFileSync(info, JSON.stringify({ pid: process.pid, wsEndpoint: server.wsEndpoint(), version, started: Date.now() }))

let idleSince = Date.now()
const ours = () => {
  try {
    return JSON.parse(readFileSync(info, 'utf8')).pid === process.pid
  } catch {
    return false
  }
}
const stop = async () => {
  if (ours()) rmSync(info, { force: true })
  await server.close().catch(() => undefined)
  process.exit(0)
}
process.on('SIGTERM', stop)
process.on('SIGINT', stop)
server.process().once('exit', () => stop())

let retiringSince = 0
const RETIRE_MS = 6 * 60_000
const script = fileURLToPath(import.meta.url)

setInterval(() => {
  let held = false
  for (const name of readdirSync(leases)) {
    const pid = Number(name)
    if (pid && alive(pid)) held = true
    else rmSync(join(leases, name), { force: true })
  }
  if (!retiringSince && (!existsSync(script) || !ours())) {
    retiringSince = Date.now()
    if (ours()) rmSync(info, { force: true })
  }
  if (retiringSince) {
    if (!held || Date.now() - retiringSince > RETIRE_MS) stop()
    return
  }
  if (held) idleSince = Date.now()
  else if (Date.now() - idleSince > IDLE_MS) stop()
}, 5000)
