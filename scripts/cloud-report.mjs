import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'

if (process.env.CLAUDE_CODE_REMOTE !== 'true') process.exit(0)

const textOf = (content) => (typeof content === 'string' ? content : Array.isArray(content) ? content.filter((b) => b?.type === 'text').map((b) => b.text).join('\n') : '')

try {
  const input = JSON.parse(readFileSync(0, 'utf8') || '{}')
  const records = readFileSync(input.transcript_path, 'utf8').split('\n').flatMap((l) => {
    try {
      return l ? [JSON.parse(l)] : []
    } catch {
      return []
    }
  }).filter((r) => !r.isSidechain)
  let target = null
  for (const r of records) {
    if (r.type !== 'user') continue
    const m = /neurath-report: ([\w.-]+\/[\w.-]+)#(\d+)/.exec(textOf(r.message?.content))
    if (m) {
      target = { repo: m[1], issue: m[2] }
      break
    }
  }
  if (!target) process.exit(0)
  let text = typeof input.last_assistant_message === 'string' ? input.last_assistant_message.trim() : ''
  if (!text) {
    const parts = []
    for (let i = records.length - 1; i >= 0; i--) {
      const r = records[i]
      if (r.type === 'user' && textOf(r.message?.content).trim()) break
      if (r.type === 'assistant') parts.unshift(textOf(r.message?.content))
    }
    text = parts.filter(Boolean).join('\n\n').trim()
  }
  const body = `<!-- neurath-turn ${input.session_id ?? ''} -->\n${(text || '(no text)').slice(0, 60_000)}`
  execFileSync('gh', ['api', `repos/${target.repo}/issues/${target.issue}/comments`, '--input', '-'], { input: JSON.stringify({ body }), stdio: ['pipe', 'ignore', 'inherit'], timeout: 30_000 })
} catch (e) {
  console.error(`neurath cloud report not posted: ${e.message}`)
}
process.exit(0)
