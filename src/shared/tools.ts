export interface ToolHunk {
  oldStart: number
  newStart: number
  lines: string[]
}

export interface ToolFile {
  path: string
  action: 'edit' | 'write' | 'add' | 'delete' | 'read'
  to?: string
  hunks?: ToolHunk[]
  content?: string
  lines?: number
}

export interface ToolView {
  kind: 'shell' | 'edit' | 'read' | 'search' | 'web' | 'agent' | 'todo' | 'other'
  command?: string
  description?: string
  files?: ToolFile[]
  subject?: string
}

const MAX_LINES = 400
const MAX_LINE = 400
const MAX_CONTENT = 6000
const MAX_COMMAND = 4000

const clipText = (s: string, max: number) => (s.length > max ? `${s.slice(0, max)}…` : s)
const str = (v: unknown): string | undefined => (typeof v === 'string' && v ? v : undefined)

function capHunks(hunks: ToolHunk[]): ToolHunk[] {
  let left = MAX_LINES
  const out: ToolHunk[] = []
  for (const h of hunks) {
    if (left <= 0) break
    const lines = h.lines.slice(0, left).map((l) => clipText(l, MAX_LINE))
    left -= lines.length
    out.push({ ...h, lines })
  }
  return out
}

export function replaceHunk(before: string, after: string): ToolHunk {
  const a = before.split('\n')
  const b = after.split('\n')
  let start = 0
  while (start < a.length && start < b.length && a[start] === b[start]) start++
  let end = 0
  while (end < a.length - start && end < b.length - start && a[a.length - 1 - end] === b[b.length - 1 - end]) end++
  const ctx = 2
  return {
    oldStart: 0,
    newStart: 0,
    lines: [
      ...a.slice(Math.max(0, start - ctx), start).map((l) => ` ${l}`),
      ...a.slice(start, a.length - end).map((l) => `-${l}`),
      ...b.slice(start, b.length - end).map((l) => `+${l}`),
      ...a.slice(a.length - end, a.length - end + ctx).map((l) => ` ${l}`)
    ]
  }
}

export function patchFiles(patch: string): ToolFile[] {
  const files: ToolFile[] = []
  let file: ToolFile | null = null
  let hunk: ToolHunk | null = null
  for (const line of patch.split('\n')) {
    const head = line.match(/^\*\*\* (Add|Update|Delete) File: (.+)$/)
    if (head) {
      file = { path: head[2].trim(), action: head[1] === 'Add' ? 'add' : head[1] === 'Delete' ? 'delete' : 'edit', hunks: [] }
      hunk = null
      files.push(file)
      continue
    }
    if (!file) continue
    const move = line.match(/^\*\*\* Move to: (.+)$/)
    if (move) file.to = move[1].trim()
    else if (line.startsWith('***')) hunk = null
    else if (line.startsWith('@@')) file.hunks!.push((hunk = { oldStart: 0, newStart: 0, lines: [] }))
    else if (/^[ +-]/.test(line)) {
      if (!hunk) file.hunks!.push((hunk = { oldStart: 0, newStart: 0, lines: [] }))
      hunk.lines.push(line)
    }
  }
  for (const f of files) f.hunks = capHunks(f.hunks ?? [])
  return files
}

export function claudeToolView(name: string, input: any): ToolView {
  const i = input ?? {}
  switch (name) {
    case 'Bash':
      return { kind: 'shell', command: clipText(str(i.command) ?? '', MAX_COMMAND), description: str(i.description) }
    case 'Edit':
      return { kind: 'edit', files: [{ path: str(i.file_path) ?? '', action: 'edit', hunks: capHunks([replaceHunk(str(i.old_string) ?? '', str(i.new_string) ?? '')]) }] }
    case 'MultiEdit':
      return {
        kind: 'edit',
        files: [{ path: str(i.file_path) ?? '', action: 'edit', hunks: capHunks((Array.isArray(i.edits) ? i.edits : []).map((e: any) => replaceHunk(str(e?.old_string) ?? '', str(e?.new_string) ?? ''))) }]
      }
    case 'Write':
      return { kind: 'edit', files: [{ path: str(i.file_path) ?? '', action: 'write', content: clipText(str(i.content) ?? '', MAX_CONTENT), lines: (str(i.content) ?? '').split('\n').length }] }
    case 'NotebookEdit':
      return { kind: 'edit', files: [{ path: str(i.notebook_path) ?? '', action: 'edit', content: clipText(str(i.new_source) ?? '', MAX_CONTENT) }] }
    case 'Read':
      return { kind: 'read', files: [{ path: str(i.file_path) ?? '', action: 'read' }] }
    case 'Grep':
    case 'Glob':
      return { kind: 'search', subject: str(i.pattern), description: str(i.path) }
    case 'WebFetch':
      return { kind: 'web', subject: str(i.url) }
    case 'WebSearch':
      return { kind: 'web', subject: str(i.query) }
    case 'Task':
    case 'Agent':
      return { kind: 'agent', description: str(i.description), subject: str(i.subagent_type) }
    case 'TodoWrite':
    case 'TaskCreate':
    case 'TaskUpdate':
    case 'TaskList':
    case 'TaskGet':
      return { kind: 'todo' }
  }
  return { kind: 'other', subject: firstString(i) }
}

function firstString(o: unknown): string | undefined {
  if (!o || typeof o !== 'object') return undefined
  for (const v of Object.values(o)) if (typeof v === 'string' && v.trim()) return clipText(v.trim().split('\n')[0], 200)
  return undefined
}

function literal(s: string): string | undefined {
  const m = s.match(/^\s*("(?:[^"\\]|\\.)*")/)
  if (!m) return undefined
  try {
    return JSON.parse(m[1])
  } catch {
    return undefined
  }
}

const quote = (s: string) => (/^[\w@%+=:,./-]+$/.test(s) ? s : `'${s.replace(/'/g, `'\\''`)}'`)

function argvCommand(argv: unknown): string | undefined {
  if (typeof argv === 'string') return argv
  if (!Array.isArray(argv) || !argv.every((a) => typeof a === 'string')) return undefined
  if (argv.length === 3 && /(^|\/)(ba|z)?sh$/.test(argv[0]) && /^-l?c$/.test(argv[1])) return argv[2]
  return argv.map(quote).join(' ')
}

export function codexToolView(name: string, args: string): ToolView {
  let input: any = null
  try {
    input = JSON.parse(args)
  } catch {
  }
  if (name === 'apply_patch') return { kind: 'edit', files: patchFiles(typeof input?.input === 'string' ? input.input : args) }
  if (name === 'shell' || name === 'shell_command' || name === 'local_shell_call' || name === 'exec_command') {
    const command = argvCommand(input?.command ?? input?.cmd ?? input?.action?.command)
    if (command) return { kind: 'shell', command: clipText(command, MAX_COMMAND), description: str(input?.justification) }
  }
  if (name === 'exec' && !input) {
    const commands = [...args.matchAll(/exec_command\(\{\s*"?cmd"?\s*:/g)].map((m) => literal(args.slice(m.index! + m[0].length))).filter((c): c is string => Boolean(c))
    const patches = [...args.matchAll(/apply_patch\(/g)].map((m) => literal(args.slice(m.index! + m[0].length))).filter((p): p is string => Boolean(p))
    if (patches.length && !commands.length) return { kind: 'edit', files: patches.flatMap(patchFiles) }
    if (commands.length) return { kind: 'shell', command: clipText(commands.join('\n'), MAX_COMMAND) }
    const called = [...new Set([...args.matchAll(/tools\.(\w+)\(/g)].map((m) => m[1]))]
    if (called.length) return { kind: 'other', subject: called.join(', ') }
  }
  return { kind: 'other', subject: input ? firstString(input) : clipText(args.trim().split('\n')[0] ?? '', 200) || undefined }
}

export function withStructuredPatch(view: ToolView | undefined, result: any): ToolView | undefined {
  const patch = result?.structuredPatch
  if (!view?.files?.length || !Array.isArray(patch) || !patch.length) return view
  const hunks = patch
    .filter((h: any) => Array.isArray(h?.lines))
    .map((h: any) => ({ oldStart: Number(h.oldStart) || 0, newStart: Number(h.newStart) || 0, lines: h.lines.map(String) }))
  const [first, ...rest] = view.files
  return { ...view, files: [{ ...first, hunks: capHunks(hunks), content: first.action === 'write' && result?.type === 'update' ? undefined : first.content }, ...rest] }
}

export function diffStat(files: ToolFile[] = []): { added: number; removed: number } {
  let added = 0
  let removed = 0
  for (const f of files) {
    for (const h of f.hunks ?? []) for (const l of h.lines) l[0] === '+' ? added++ : l[0] === '-' && removed++
    if (!f.hunks?.length && f.content && (f.action === 'write' || f.action === 'add')) added += f.lines ?? f.content.split('\n').length
  }
  return { added, removed }
}
