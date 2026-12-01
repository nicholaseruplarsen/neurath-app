export const LIVE_WINDOW_MS = 10 * 60 * 1000

export const SOURCES = [
  { tool: 'Claude Code', dir: '.claude/projects', match: /\.jsonl$/ },
  { tool: 'Codex', dir: '.codex/sessions', match: /\.jsonl$/ },
  { tool: 'Gemini CLI', dir: '.gemini/tmp', match: /\.json$/ },
  { tool: 'Cursor', dir: '.cursor/chats', match: /\.(db|json|jsonl)$/ }
]

export function liveCount(files, now, windowMs = LIVE_WINDOW_MS) {
  const byTool = {}
  let live = 0
  for (const f of files) {
    if (now - f.mtimeMs > windowMs || f.mtimeMs > now + 60_000) continue
    live++
    byTool[f.tool] = (byTool[f.tool] ?? 0) + 1
  }
  return { live, byTool, windowMinutes: Math.round(windowMs / 60000), at: new Date(now).toISOString() }
}

export const pillText = (n) => `${n} AI agent${n === 1 ? '' : 's'} live`

export function fillJoin(text, repo) {
  return text.replaceAll('{{REPO}}', repo || '(the repository URL is not published yet; ask whoever sent you this link)')
}
