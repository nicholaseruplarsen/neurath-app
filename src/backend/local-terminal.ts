import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { Terminals } from './terminals'

const PTY_HELPER = String.raw`
import os, sys, select, fcntl, termios, struct, signal
cols, rows, cwd, shell = int(sys.argv[1]), int(sys.argv[2]), sys.argv[3], sys.argv[4]
def size(fd, c, r):
    fcntl.ioctl(fd, termios.TIOCSWINSZ, struct.pack('HHHH', r, c, 0, 0))
m, s = os.openpty()
size(s, cols, rows)
pid = os.fork()
if pid == 0:
    os.setsid()
    fcntl.ioctl(s, termios.TIOCSCTTY, 0)
    for f in (0, 1, 2):
        os.dup2(s, f)
    os.closerange(3, 256)
    signal.signal(signal.SIGPIPE, signal.SIG_DFL)
    try:
        os.chdir(cwd)
    except OSError:
        pass
    os.execv(shell, ['-' + os.path.basename(shell)])
os.close(s)
os.set_blocking(m, False)
out = sys.stdout.buffer
fds, pending, ctl = [0, 3, m], b'', b''
while True:
    r, w, _ = select.select(fds, [m] if pending else [], [])
    if w:
        try:
            pending = pending[os.write(m, pending):]
        except BlockingIOError:
            pass
    if m in r:
        try:
            d = os.read(m, 65536)
        except BlockingIOError:
            d = None
        except OSError:
            d = b''
        if d == b'':
            break
        if d:
            out.write(d)
            out.flush()
    if 0 in r:
        d = os.read(0, 65536)
        if not d:
            os.kill(pid, signal.SIGHUP)
            break
        pending += d
    if 3 in r:
        d = os.read(3, 4096)
        if not d:
            fds.remove(3)
        ctl += d
        while b'\n' in ctl:
            line, ctl = ctl.split(b'\n', 1)
            try:
                c, rr = line.split()
                size(m, int(c), int(rr))
            except ValueError:
                pass
_, st = os.waitpid(pid, 0)
sys.exit(os.waitstatus_to_exitcode(st) if hasattr(os, 'waitstatus_to_exitcode') else (st >> 8))
`

const ZSHENV = [
  '# Written by Neurath for its terminal pane: puts your ZDOTDIR back, reads your .zshenv, and marks prompts and',
  "# commands (OSC 133, as Ghostty does) so Neurath can attach a command's output to a chat.",
  'if [[ -n "${NEURATH_ZDOTDIR+x}" ]]; then export ZDOTDIR="$NEURATH_ZDOTDIR"; else unset ZDOTDIR; fi',
  'unset NEURATH_ZDOTDIR',
  '[[ -f "${ZDOTDIR:-$HOME}/.zshenv" ]] && source "${ZDOTDIR:-$HOME}/.zshenv"',
  'if [[ -o interactive ]]; then',
  '  _neurath_precmd() { local s=$?; print -n "\\e]133;D;$s\\a\\e]7;file://${HOST}${PWD// /%20}\\a\\e]133;A\\a" }',
  "  _neurath_preexec() { print -rn -- $'\\e]633;E;'\"${1//[$'\\a\\e\\n']/ }\"$'\\a\\e]133;C\\a' }",
  '  precmd_functions=(_neurath_precmd $precmd_functions)',
  '  preexec_functions=(_neurath_preexec $preexec_functions)',
  'fi',
  ''
].join('\n')

const PYTHONS = ['/opt/homebrew/bin/python3', '/usr/local/bin/python3', '/Library/Developer/CommandLineTools/usr/bin/python3', '/Applications/Xcode.app/Contents/Developer/usr/bin/python3', ...(process.platform === 'linux' ? ['/usr/bin/python3'] : [])]

function python(): string {
  const found = PYTHONS.find((p) => existsSync(p))
  if (!found) throw new Error('The terminal needs python3 for its pty: install the Command Line Tools (xcode-select --install) or Homebrew’s python')
  return found
}

function zdotdir(): string {
  const dir = join(homedir(), '.neurath', 'terminal-zsh')
  mkdirSync(dir, { recursive: true })
  const file = join(dir, '.zshenv')
  if (!existsSync(file) || readFileSync(file, 'utf8') !== ZSHENV) writeFileSync(file, ZSHENV)
  return dir
}

function shellEnv(shell: string): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {}
  for (const [k, v] of Object.entries(process.env)) if (!/^(ELECTRON_|NODE_OPTIONS$|NODE_CHANNEL|VSCODE_|CLAUDECODE$|CLAUDE_CODE_ENTRYPOINT$)/.test(k)) env[k] = v
  env.TERM = 'xterm-256color'
  env.COLORTERM = 'truecolor'
  env.TERM_PROGRAM = 'Neurath'
  if (!env.LANG) env.LANG = 'en_US.UTF-8'
  if (/\/zsh$/.test(shell)) {
    if (env.ZDOTDIR !== undefined) env.NEURATH_ZDOTDIR = env.ZDOTDIR
    env.ZDOTDIR = zdotdir()
  }
  return env
}

export function openLocalShell(terminals: Terminals, cols: number, rows: number, cwd?: string): Promise<string> {
  const shell = process.env.SHELL && existsSync(process.env.SHELL) ? process.env.SHELL : '/bin/zsh'
  const dir = cwd && existsSync(cwd) ? cwd : homedir()
  const c = Math.max(2, Math.round(cols) || 80)
  const r = Math.max(2, Math.round(rows) || 24)
  return terminals.open(python(), ['-I', '-u', '-c', PTY_HELPER, String(c), String(r), dir, shell], { env: shellEnv(shell), cwd: dir, resizable: true })
}

export interface GhosttyLook {
  source: string | null
  fontFamily?: string
  fontSize?: number
  cellHeight?: number
  background?: string
  foreground?: string
  cursor?: string
  cursorStyle?: 'block' | 'bar' | 'underline'
  cursorBlink?: boolean
  selectionBackground?: string
  selectionForeground?: string
  palette: Record<number, string>
  paddingX?: number
  paddingY?: number
}

const GHOSTTY_CONFIGS = [
  join(process.env.XDG_CONFIG_HOME || join(homedir(), '.config'), 'ghostty', 'config'),
  join(process.env.XDG_CONFIG_HOME || join(homedir(), '.config'), 'ghostty', 'config.ghostty'),
  join(homedir(), 'Library', 'Application Support', 'com.mitchellh.ghostty', 'config'),
  join(homedir(), 'Library', 'Application Support', 'com.mitchellh.ghostty', 'config.ghostty')
]

const color = (v: string) => (/^#?[0-9a-f]{6}$/i.test(v) ? (v.startsWith('#') ? v : `#${v}`) : undefined)

function apply(look: GhosttyLook, text: string, fonts: string[]): string | null {
  let theme: string | null = null
  for (const raw of text.split('\n')) {
    const line = raw.trim()
    if (!line || line.startsWith('#')) continue
    const eq = line.indexOf('=')
    if (eq < 0) continue
    const key = line.slice(0, eq).trim()
    const value = line.slice(eq + 1).trim().replace(/^"(.*)"$/, '$1')
    if (key === 'theme') theme = value
    else if (key === 'font-family' && value) fonts.push(value)
    else if (key === 'font-size' && Number(value) > 0) look.fontSize = Number(value)
    else if (key === 'adjust-cell-height') {
      const n = parseFloat(value)
      if (Number.isFinite(n)) look.cellHeight = value.endsWith('%') ? n / 100 : undefined
    } else if (key === 'background') look.background = color(value) ?? look.background
    else if (key === 'foreground') look.foreground = color(value) ?? look.foreground
    else if (key === 'cursor-color') look.cursor = color(value) ?? look.cursor
    else if (key === 'cursor-style' && ['block', 'bar', 'underline'].includes(value)) look.cursorStyle = value as GhosttyLook['cursorStyle']
    else if (key === 'cursor-style-blink') look.cursorBlink = value !== 'false'
    else if (key === 'selection-background') look.selectionBackground = color(value) ?? look.selectionBackground
    else if (key === 'selection-foreground') look.selectionForeground = color(value) ?? look.selectionForeground
    else if (key === 'window-padding-x') look.paddingX = parseInt(value) || 0
    else if (key === 'window-padding-y') look.paddingY = parseInt(value) || 0
    else if (key === 'palette') {
      const m = value.match(/^(\d+)\s*=\s*(\S+)$/)
      const c = m && color(m[2])
      if (m && c && Number(m[1]) < 16) look.palette[Number(m[1])] = c
    }
  }
  return theme
}

function themeText(name: string): string | null {
  const pick = name.includes(',') || name.includes(':') ? (name.split(',').find((p) => p.trim().startsWith('dark:'))?.split(':')[1] ?? name.split(',')[0].split(':').pop()!) : name
  const n = pick.trim()
  for (const dir of [join(process.env.XDG_CONFIG_HOME || join(homedir(), '.config'), 'ghostty', 'themes'), '/Applications/Ghostty.app/Contents/Resources/ghostty/themes']) {
    try {
      return readFileSync(join(dir, n), 'utf8')
    } catch {}
  }
  return null
}

export function ghosttyLook(): GhosttyLook {
  const look: GhosttyLook = { source: null, palette: {} }
  const source = GHOSTTY_CONFIGS.find((p) => existsSync(p))
  if (!source) return look
  look.source = source
  const text = readFileSync(source, 'utf8')
  const fonts: string[] = []
  const theme = apply({ ...look, palette: {} }, text, [])
  if (theme) {
    const t = themeText(theme)
    if (t) apply(look, t, [])
  }
  apply(look, text, fonts)
  if (fonts.length) look.fontFamily = fonts.map((f) => (/[\s,]/.test(f) ? `"${f}"` : f)).join(', ')
  return look
}
