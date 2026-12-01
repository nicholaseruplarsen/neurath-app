import { existsSync, readFileSync, realpathSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { homedir } from 'node:os'
import { join } from 'node:path'

const file = () => join(process.env.HARNESS_AGENT_DIR || join(homedir(), '.neurath', 'agent'), 'iteration.json')

export function iterating(chat = process.env.CLAUDE_CODE_SESSION_ID || process.env.CODEX_THREAD_ID || process.env.NEURATH_CHAT_ID || '') {
  if (process.env.NEURATH_ITERATION === '1') return true
  if (process.env.NEURATH_ITERATION === '0') return false
  try {
    if (!existsSync(file())) return false
    const s = JSON.parse(readFileSync(file(), 'utf8'))
    return !!s.all || (!!chat && !!s.chats?.[chat])
  } catch {
    return false
  }
}

export function skipIfIterating(what) {
  if (!iterating()) return
  console.log(`skipped: iteration mode is on for this chat, so \`npm run ${what}\` does nothing. Owner looks at the change live in his window himself; save working edits and stop. (Write "not checked: ${what} (iteration mode)" if a PR ever needs it.)`)
  process.exit(0)
}

export function worktreeChat(path) {
  try {
    let real = path
    try {
      real = realpathSync(path)
    } catch {}
    const key = createHash('sha1').update(real).digest('hex').slice(0, 16)
    const dir = process.env.WORKTREES_OWNERS || join(homedir(), '.neurath', 'worktree-owners')
    return JSON.parse(readFileSync(join(dir, `${key}.json`), 'utf8')).owner || null
  } catch {
    return null
  }
}

export const worktreeIterating = (path) => iterating(worktreeChat(path) || '')
