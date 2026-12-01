import type { IconName } from '@/components/icons'

type Kind = 'read' | 'search' | 'list' | 'edit' | 'git' | 'test' | 'install' | 'web' | 'run'

interface Phrase {
  kind: Kind
  text: string
  edited?: string[]
}

interface Segment {
  text: string
  stdin: string | null
}

const ICONS: Record<Kind, IconName> = {
  read: 'file',
  search: 'search',
  list: 'folder',
  edit: 'edit',
  git: 'branch',
  test: 'flask',
  install: 'download',
  web: 'globe',
  run: 'terminal'
}

const SILENT = new Set(['cd', 'pushd', 'popd', 'echo', 'printf', 'true', 'false', 'export', 'set', 'source', '.', ':', 'clear', 'exit', 'wait'])
const WRAPPERS = new Set(['sudo', 'env', 'time', 'nice', 'command', 'exec', 'xargs'])

const base = (p: string) => p.replace(/\/+$/, '').split('/').pop() || p
const looksLikePath = (a: string) => !a.startsWith('-') && /[./]/.test(a) && !/^[|<>&]/.test(a)

function words(s: string): string[] {
  const out: string[] = []
  let w: string | null = null
  let quote: string | null = null
  for (let i = 0; i < s.length; i++) {
    const c = s[i]
    if (quote) {
      if (c === quote) quote = null
      else if (c === '\\' && quote === '"' && i + 1 < s.length) w += s[++i]
      else w += c
    } else if (c === '"' || c === "'") {
      quote = c
      w ??= ''
    } else if (c === '\\') {
      w = (w ?? '') + (s[++i] ?? '')
    } else if (/\s/.test(c)) {
      if (w !== null) out.push(w)
      w = null
    } else w = (w ?? '') + c
  }
  if (w !== null) out.push(w)
  return out
}

const pathsIn = (args: string[]) => [...new Set(args.filter(looksLikePath).map(base))]

function files(args: string[]): string {
  const names = pathsIn(args)
  if (!names.length) return ''
  return names.length <= 2 ? names.join(', ') : `${names.length} files`
}

function pattern(args: string[]): string {
  const valued = new Set(['-e', '-g', '--glob', '-t', '--type', '-A', '-B', '-C', '-m', '--max-count', '-f'])
  for (let i = 0; i < args.length; i++) {
    const a = args[i]
    if (a === '-e') return args[i + 1] ?? ''
    if (valued.has(a)) {
      i++
      continue
    }
    if (!a.startsWith('-')) return a
  }
  return ''
}

const short = (s: string, n = 32) => (s.length > n ? `${s.slice(0, n - 1)}…` : s)

const GIT: Record<string, string> = {
  status: 'Checked git status',
  diff: 'Read the diff',
  log: 'Read git history',
  show: 'Read a commit',
  add: 'Staged changes',
  commit: 'Committed',
  push: 'Pushed',
  pull: 'Pulled',
  fetch: 'Fetched from GitHub',
  rebase: 'Rebased',
  merge: 'Merged',
  checkout: 'Switched branch',
  switch: 'Switched branch',
  branch: 'Listed branches',
  worktree: 'Managed worktrees',
  stash: 'Stashed changes',
  'rev-parse': 'Checked git state',
  blame: 'Read git blame'
}

const edit = (names: string[], fallback: string): Phrase => (names.length ? { kind: 'edit', text: `Edited ${names.join(', ')}`, edited: names } : { kind: 'edit', text: fallback })

function script(code: string, lang: string): Phrase {
  const paths = [...new Set([...code.matchAll(/(['"`])((?:[\w@~.-]+\/)*[\w@.-]+\.[a-z]{1,5})\1/gi)].map((m) => base(m[2])))].filter((p) => !/^\.|^\w+\.(join|split|read|write|replace)$/.test(p))
  if (/open\([^)]*,\s*['"][wa]|\.write_text\(|\.write_bytes\(|writeFileSync|writeFile\(|appendFileSync|json\.dump\(/.test(code)) return edit(paths.slice(0, 3), 'Edited files with a script')
  if (paths.length && /open\(|\.read_text\(|readFileSync|readFile\(|json\.load\(/.test(code)) return { kind: 'read', text: `Read ${paths.length <= 2 ? paths.join(', ') : `${paths.length} files`}` }
  return { kind: 'run', text: `Ran a ${lang} script` }
}

function redirect(w: string[]): { target: string | null; rest: string[] } {
  const rest: string[] = []
  let target: string | null = null
  for (let i = 0; i < w.length; i++) {
    const m = /^(\d?)(>>?)(.*)$/.exec(w[i])
    if (!m || m[3].startsWith('&')) {
      rest.push(w[i])
      continue
    }
    const to = m[3] || w[++i] || ''
    if (!m[1] && to && to !== '/dev/null') target = to
  }
  return { target, rest }
}

function phrase(segment: Segment): Phrase | null {
  const { target, rest } = redirect(words(segment.text.trim()).filter((x) => !/^<<-?/.test(x)))
  let w = rest
  while (w.length && (/^\w+=/.test(w[0]) || WRAPPERS.has(w[0]))) w = w.slice(1)
  if (w[0] === 'timeout') w = w.slice(2)
  if (!w.length) return null
  const cmd = base(w[0])
  const args = w.slice(1)
  if (target) return /^\/(tmp|private|var\/folders)\//.test(target) ? null : edit([base(target)], 'Wrote a file')
  if (SILENT.has(cmd)) return null
  switch (cmd) {
    case 'cat':
    case 'head':
    case 'tail':
    case 'less':
    case 'bat':
    case 'nl':
    case 'wc':
      return { kind: 'read', text: files(args) ? `Read ${files(args)}` : 'Read output' }
    case 'sed':
    case 'perl':
    case 'awk': {
      const plain = args.filter((a) => a && !a.startsWith('-'))
      const targets = files(plain.slice(1))
      if (args.some((a) => a.startsWith('-i'))) return edit(pathsIn(plain.slice(1)), 'Edited files')
      return { kind: 'read', text: targets ? `Read ${targets}` : 'Filtered output' }
    }
    case 'rg':
    case 'grep':
    case 'ag':
    case 'sgrep': {
      const p = pattern(args)
      return { kind: 'search', text: p ? `Searched for ${short(p)}` : 'Searched' }
    }
    case 'ls':
    case 'tree':
    case 'find':
    case 'fd':
    case 'fsearch':
    case 'du': {
      const where = args.find(looksLikePath)
      return { kind: 'list', text: where ? `Listed ${base(where)}` : 'Listed files' }
    }
    case 'git': {
      const sub = args.find((a) => !a.startsWith('-') && !a.includes('/')) ?? ''
      return { kind: 'git', text: GIT[sub] ?? (sub ? `Ran git ${sub}` : 'Ran git') }
    }
    case 'gh':
      return { kind: 'git', text: `GitHub ${args.filter((a) => !a.startsWith('-')).slice(0, 2).join(' ')}`.trim() }
    case 'npm':
    case 'pnpm':
    case 'yarn':
    case 'bun': {
      if (/^(i|install|ci|add)$/.test(args[0] ?? '')) return { kind: 'install', text: 'Installed packages' }
      const script = args[0] === 'run' ? args[1] : args[0]
      if (script === 'test') return { kind: 'test', text: 'Ran tests' }
      if (script === 'ship') return { kind: 'git', text: 'Shipped the PR' }
      if (script === 'task') return { kind: 'git', text: 'Started a task worktree' }
      return { kind: 'run', text: script ? `Ran npm ${script}` : `Ran ${cmd}` }
    }
    case 'npx':
    case 'pnpx':
    case 'bunx': {
      const tool = args.find((a) => !a.startsWith('-')) ?? ''
      if (tool === 'tsc') return { kind: 'test', text: 'Type-checked' }
      if (/^(vitest|jest|playwright|mocha)$/.test(tool)) return { kind: 'test', text: 'Ran tests' }
      return { kind: 'run', text: tool ? `Ran ${tool}` : 'Ran a tool' }
    }
    case 'node':
    case 'python':
    case 'python3':
    case 'tsx':
    case 'deno': {
      const lang = /^python/.test(cmd) ? 'Python' : 'Node'
      const flag = args.findIndex((a) => a === '-c' || a === '-e' || a === '--eval')
      if (flag >= 0) return script(args[flag + 1] ?? '', lang)
      if (segment.stdin !== null) return script(segment.stdin, lang)
      const file = args.find((a) => !a.startsWith('-') && /\.\w+$/.test(a))
      return { kind: 'run', text: file ? `Ran ${base(file)}` : `Ran a ${lang} script` }
    }
    case 'curl':
    case 'wget': {
      const url = args.find((a) => /^https?:\/\//.test(a))
      let host = ''
      try {
        host = url ? new URL(url).host : ''
      } catch {}
      return { kind: 'web', text: host ? `Fetched ${host}` : 'Fetched a URL' }
    }
    case 'mkdir':
      return { kind: 'edit', text: 'Made a folder' }
    case 'rm':
      return { kind: 'edit', text: files(args) ? `Removed ${files(args)}` : 'Removed files' }
    case 'mv':
    case 'cp':
      return { kind: 'edit', text: `${cmd === 'mv' ? 'Moved' : 'Copied'} ${files(args.slice(0, 1)) || 'files'}` }
    case 'sleep':
      return { kind: 'run', text: `Waited ${args[0] ?? ''}s`.replace(' s', '') }
    case 'ssh':
      return { kind: 'run', text: `Ran on ${args.find((a) => !a.startsWith('-') && !/^\d+$/.test(a)) ?? 'a remote machine'}` }
    case 'cargo':
    case 'go':
    case 'make':
    case 'docker':
      return { kind: args[0] === 'test' ? 'test' : 'run', text: `Ran ${cmd}${args[0] && !args[0].startsWith('-') ? ` ${args[0]}` : ''}` }
  }
  return { kind: 'run', text: `Ran ${cmd}` }
}

function segments(cmd: string): Segment[] {
  const out: Segment[] = []
  let cur: Segment = { text: '', stdin: null }
  let piped = false
  let quote: string | null = null
  let heredoc: { tag: string; owner: Segment } | null = null
  const push = () => {
    if (!piped && cur.text.trim()) out.push(cur)
    cur = { text: '', stdin: null }
  }
  for (let i = 0; i < cmd.length; i++) {
    const c = cmd[i]
    if (quote) {
      cur.text += c
      if (c === '\\' && quote === '"') cur.text += cmd[++i] ?? ''
      else if (c === quote) quote = null
      continue
    }
    if (c === '"' || c === "'") {
      quote = c
      cur.text += c
      continue
    }
    if (c === '\\') {
      cur.text += c + (cmd[i + 1] ?? '')
      i++
      continue
    }
    if (c === '<' && cmd[i + 1] === '<') {
      const m = /^<<-?\s*(['"]?)(\w+)\1/.exec(cmd.slice(i))
      if (m) {
        heredoc = { tag: m[2], owner: cur }
        cur.text += ' <<'
        i += m[0].length - 1
        continue
      }
    }
    if (c === '\n') {
      if (heredoc) {
        const end = new RegExp(`\\n[ \\t]*${heredoc.tag}[ \\t]*(?=\\n|$)`).exec(cmd.slice(i))
        heredoc.owner.stdin = end ? cmd.slice(i + 1, i + end.index) : cmd.slice(i + 1)
        i = end ? i + end.index + end[0].length - 1 : cmd.length
        heredoc = null
      }
      push()
      piped = false
      continue
    }
    if ((c === '&' && cmd[i + 1] === '&') || (c === '|' && cmd[i + 1] === '|')) {
      push()
      piped = false
      i++
      continue
    }
    if (c === ';') {
      push()
      piped = false
      continue
    }
    if (c === '|') {
      push()
      piped = true
      continue
    }
    cur.text += c
  }
  push()
  return out
}

const RANK: Record<Kind, number> = { edit: 0, git: 1, test: 2, install: 3, web: 4, run: 5, search: 6, read: 7, list: 8 }

export function shellSummary(command: string): { label: string; icon: IconName } | null {
  const phrases: Phrase[] = []
  const edited: string[] = []
  for (const seg of segments(command)) {
    const p = phrase(seg)
    if (!p) continue
    if (p.edited) {
      for (const f of p.edited) if (!edited.includes(f)) edited.push(f)
      if (phrases.some((q) => q.edited)) continue
    }
    if (!phrases.some((q) => q.text === p.text)) phrases.push(p)
  }
  if (!phrases.length) return null
  const committed = phrases.some((p) => p.text === 'Committed')
  const merged = phrases
    .map((p) => (p.edited ? edit(edited.length <= 2 ? edited : [`${edited.length} files`], p.text) : p))
    .filter((p) => !(committed && p.text === 'Staged changes'))
    .sort((a, b) => RANK[a.kind] - RANK[b.kind] - (a.text === 'Shipped the PR' ? 0.5 : 0) + (b.text === 'Shipped the PR' ? 0.5 : 0))
  const shown = merged.slice(0, 2).map((p, i) => (i && !p.text.startsWith('GitHub') ? p.text[0].toLowerCase() + p.text.slice(1) : p.text))
  const more = merged.length - 2
  return { label: shown.join(', ') + (more > 0 ? ` +${more}` : ''), icon: ICONS[merged[0].kind] }
}
