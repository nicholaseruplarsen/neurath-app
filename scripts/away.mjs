#!/usr/bin/env node
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'

const [cmd = 'status', host = 'devbox'] = process.argv.slice(2)
if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(host)) throw new Error(`${host} isn’t an ssh alias`)
const local = process.platform !== 'darwin' && existsSync(join(homedir(), '.neurath-away', 'run.sh'))
const ssh = (command, input) =>
  local
    ? execFileSync('bash', ['-c', command], { encoding: 'utf8', input, stdio: ['pipe', 'pipe', 'inherit'], cwd: homedir() })
    : execFileSync('ssh', ['-o', 'BatchMode=yes', '-o', 'ConnectTimeout=10', host, command], { encoding: 'utf8', input, stdio: ['pipe', 'pipe', 'inherit'] })
const RUN = `#!/bin/bash
# Started by the systemd user unit neurath-away.service (Restart=always, KillMode=process), or by hand / the Mac
# (away.ts reviveAway) before it is installed; flock keeps one running. Its state is ~/.neurath/agent here.
cd "$HOME/.neurath-away" || exit 1
export HARNESS_AWAY=1 HARNESS_AGENT_CWD="$HOME" HARNESS_CLAUDE_BIN="$HOME/.local/bin/claude" PATH="$HOME/.local/bin:$PATH"
exec 9>run.lock
flock -n 9 || exit 0
node --no-warnings "$HOME/.neurath-away/app/index.js" >> away.log 2>&1
code=$?
# How it ended, so a death leaves a cause: 137 is SIGKILL (the OOM killer), 143 SIGTERM.
echo "$(date -u +%FT%TZ) away backend exited with $code" >> away.log
exit $code
`
const UNIT = '[ -f ~/.config/systemd/user/neurath-away.service ]'
const BACKEND = `'^node --no-warnings .*/[.]neurath-away/app/index[.]js$'`

if (cmd === 'deploy') {
  const at = process.argv.indexOf('--from')
  const root = at > 0 ? process.argv[at + 1] : join(homedir(), '.neurath', 'tasks.noindex', 'dev')
  const outdir = mkdtempSync(join(tmpdir(), 'neurath-away-'))
  const runner = join(root, 'src/backend/runner-main.ts')
  const entries = [`index=${join(root, 'src/backend/index.ts')}`, ...(existsSync(runner) ? [`runner=${runner}`] : [])]
  execFileSync(join(root, 'node_modules', '.bin', 'esbuild'), [...entries, '--bundle', '--platform=node', '--format=cjs', '--target=node22', '--external:electron', '--log-level=warning', `--outdir=${outdir}`], { stdio: 'inherit' })
  const out = entries.map((e) => join(outdir, `${e.split('=')[0]}.js`))
  ssh('mkdir -p ~/.neurath-away/app && command -v node >/dev/null && command -v flock >/dev/null || { echo "needs node and flock" >&2; exit 1; }')
  const taken = ssh(`d=~/.neurath-away/deploying; if mkdir "$d" 2>/dev/null || { [ -n "$(find "$d" -maxdepth 0 -mmin +10)" ] && touch "$d"; }; then echo ok; else echo "busy since $(date -r "$d" +%T)"; fi`).trim()
  if (taken !== 'ok') throw new Error(`Another deploy to ${host} is running (${taken}); try again when it's done`)
  process.on('exit', () => {
    try {
      ssh('rmdir ~/.neurath-away/deploying')
    } catch {
    }
  })
  ssh('[ -f ~/.neurath-away/app/index.js ] && rm -rf ~/.neurath-away/app.bak && cp -a ~/.neurath-away/app ~/.neurath-away/app.bak; true')
  execFileSync('rsync', local ?['-a', ...out, join(homedir(), '.neurath-away', 'app') + '/'] : ['-a', '-e', 'ssh -o BatchMode=yes', ...out, `${host}:.neurath-away/app/`], { stdio: 'inherit' })
  const agentPortraits = join(homedir(), '.neurath', 'icons', 'wc3')
  if (!local && existsSync(agentPortraits)) execFileSync('rsync', ['-a', '-e', 'ssh -o BatchMode=yes', '--rsync-path', 'mkdir -p ~/.neurath/icons && rsync', agentPortraits, `${host}:.neurath/icons/`], { stdio: 'inherit' })
  const avatarPicks = join(homedir(), '.neurath', 'agent', 'avatars.json')
  if (!local && existsSync(avatarPicks)) execFileSync('rsync', ['-a', '-e', 'ssh -o BatchMode=yes', '--rsync-path', 'mkdir -p ~/.neurath/agent && rsync', avatarPicks, `${host}:.neurath/agent/`], { stdio: 'inherit' })
  ssh('cat > ~/.neurath-away/run.sh && chmod 755 ~/.neurath-away/run.sh', RUN)
  ssh('cat > ~/.neurath-away/neurath-notify.mjs && chmod 755 ~/.neurath-away/neurath-notify.mjs && mkdir -p ~/.local/bin && ln -sf ~/.neurath-away/neurath-notify.mjs ~/.local/bin/neurath-notify', readFileSync(join(root, 'scripts', 'neurath-notify.mjs'), 'utf8'))
  ssh(`old=$(pgrep -f -- ${BACKEND}); [ -n "$old" ] && kill $old; for i in 1 2 3 4 5 6 7 8 9 10; do pgrep -f -- ${BACKEND} | grep -qvx "$old" && break; [ $i = 3 ] && { if ${UNIT}; then systemctl --user restart neurath-away; else setsid nohup ~/.neurath-away/run.sh </dev/null >/dev/null 2>&1 & fi; }; sleep 2; done; new=$(pgrep -f -- ${BACKEND}); [ -n "$new" ] && [ "$new" != "$old" ] && echo "away backend $new running on ${host} (was \${old:-none})" || { echo "away backend didn't start; see ~/.neurath-away/away.log" >&2; tail -5 ~/.neurath-away/away.log >&2; exit 1; }`)
  process.stdout.write(ssh('cat ~/.neurath/bridge.json >/dev/null && echo "bridge up"'))
} else if (cmd === 'stop') {
  ssh(`if ${UNIT}; then systemctl --user stop neurath-away; fi; pkill -f -- ${BACKEND}; echo stopped`)
} else if (cmd === 'status') {
  process.stdout.write(ssh(`pgrep -fa -- ${BACKEND} | cut -c1-140 | grep . || echo 'not running'; if ${UNIT}; then systemctl --user is-active neurath-away | sed 's/^/systemd: /'; else echo 'systemd: no unit (nothing restarts it but the Mac, while awake)'; fi; [ "$(loginctl show-user "$USER" -p Linger --value 2>/dev/null)" = yes ] && echo 'linger: yes (keeps running after logout)' || echo "linger: no; systemd may stop it at logout: sudo loginctl enable-linger $USER"; tail -3 ~/.neurath-away/away.log 2>/dev/null`))
} else throw new Error('usage: npm run away -- deploy|stop|status [host]')
