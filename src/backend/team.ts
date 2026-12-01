import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { awayCall, awayHost } from './away'
import { applyTeam, parseTeam, type TeamAction, type TeamResult, type TeamView } from '../shared/team'

export const teamDir = (): string => process.env.NEURATH_TEAM_DIR || join(homedir(), '.neurath-team')
const file = (): string => join(teamDir(), 'team.json')
let queue: Promise<unknown> = Promise.resolve()

const message = (e: unknown): string => (e instanceof Error ? e.message : String(e))

async function onTeamHost<T>(method: string, args: unknown[], here: () => Promise<T>): Promise<T | { ok: false; reason: string }> {
  if (process.platform !== 'darwin') return here()
  if (!awayHost()) return { ok: false, reason: 'The team workspace lives on devbox, and devbox isn’t connected (no away backend is set).' }
  try {
    return (await awayCall(method, args, 30_000)) as T
  } catch (e) {
    return { ok: false, reason: `Couldn’t reach the team workspace on devbox: ${message(e)}` }
  }
}

export const readTeam = (): Promise<TeamView> => onTeamHost('team.view', [], readHere)
export const actTeam = (action: unknown): Promise<TeamResult> => onTeamHost('team.act', [action], () => actHere(action))

async function readHere(): Promise<TeamView> {
  try {
    return { ok: true, dir: `devbox:${teamDir()}`, state: parseTeam(await readFile(file(), 'utf8').catch(() => null)) }
  } catch (e) {
    return { ok: false, reason: message(e) }
  }
}

function actHere(action: unknown): Promise<TeamResult> {
  const run = async (): Promise<TeamResult> => {
    const view = await readHere()
    if (!view.ok) return view
    const r = applyTeam(view.state, action as TeamAction, new Date())
    if (!r.ok) return r
    await mkdir(teamDir(), { recursive: true })
    const tmp = `${file()}.tmp`
    await writeFile(tmp, `${JSON.stringify(r.state, null, 2)}\n`)
    await rename(tmp, file())
    return r
  }
  const next = queue.then(run, run)
  queue = next.catch(() => undefined)
  return next
}
