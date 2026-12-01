import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

const sh = (s) => `'${s.replaceAll("'", `'\\''`)}'`

export const DEV_CHECKOUT = join(homedir(), '.neurath', 'tasks.noindex', 'dev')
export function devCheckoutOf(repo) {
  try {
    const list = execFileSync('git', ['-C', repo, 'worktree', 'list', '--porcelain'], { encoding: 'utf8', timeout: 10_000, stdio: ['ignore', 'pipe', 'ignore'] })
    const found = list.split('\n\n').find((b) => /^branch refs\/heads\/dev$/m.test(b))?.match(/^worktree (.+)$/m)?.[1]
    if (found) return found
  } catch {}
  return existsSync(DEV_CHECKOUT) ? DEV_CHECKOUT : repo
}

export const launcherScript = (checkout, nodeBin) => `#!/bin/sh
# Neurath's launcher, written by scripts/launcher.mjs.
# Brings the running Neurath to the front, or starts it from the dev checkout with npm run window
# (electron-vite dev without --watch, so a merge under src/main doesn't restart the window).

# macOS can start a script app like this one under Rosetta. Every universal tool started beneath it
# (sh, git, its xcrun) would then run as x86_64, and git fails, so follow-main couldn't pull. Run natively.
if [ "$(/usr/sbin/sysctl -n sysctl.proc_translated 2>/dev/null)" = 1 ]; then
  exec /usr/bin/arch -arm64 /bin/sh "$0" "$@"
fi
CHECKOUT=${sh(checkout)}
STATE="$HOME/.neurath"
LOGS="$HOME/Library/Logs/Neurath"
mkdir -p "$STATE" "$LOGS"

alive() { [ -n "$1" ] && kill -0 "$1" 2>/dev/null; }

# Neurath records its main process (src/main/instance.ts): pid, then checkout.
if [ -f "$STATE/dev-main" ]; then
  { read -r pid; read -r from; } < "$STATE/dev-main"
  if [ "$from" = "$CHECKOUT" ] && alive "$pid"; then
    kill -USR2 "$pid"
    exit 0
  fi
fi
# Opened again while it is still starting: that start will open the window.
if [ -f "$STATE/dev-launch.pid" ] && alive "$(cat "$STATE/dev-launch.pid")"; then
  exit 0
fi

# An app opened from Finder gets a bare PATH. Use the login shell's (runlog, Homebrew), then the
# node this launcher was installed with, then nvm's newest node in case that one has been removed.
NODE_BIN=${sh(nodeBin)}
NVM_BIN=$(ls -d "$HOME"/.nvm/versions/node/*/bin 2>/dev/null | sort -V | tail -n 1)
if [ -n "$NEURATH_LAUNCH_PATH" ]; then
  PATH="$NEURATH_LAUNCH_PATH"
else
  PATH="$("\${SHELL:-/bin/zsh}" -lc 'printf %s "$PATH"' 2>/dev/null):$NODE_BIN:$NVM_BIN:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin"
fi
export PATH

fail() {
  echo "$(date '+%Y-%m-%d %H:%M:%S') $1" >> "$LOGS/dev.log"
  if [ -z "$NEURATH_LAUNCH_PATH" ]; then
    /usr/bin/osascript -e "display alert \\"Neurath can't start\\" message \\"$1\\"" >/dev/null 2>&1
  fi
  exit 1
}
[ -d "$CHECKOUT" ] || fail "The checkout $CHECKOUT is gone. Run npm run install:app in Neurath's checkout to point Neurath at it."
command -v npm >/dev/null 2>&1 || fail "npm wasn't found (looked on the login shell's PATH, in $NODE_BIN and in nvm). Run npm run install:app again from Neurath's checkout."
[ -d "$CHECKOUT/node_modules" ] || fail "Its dependencies aren't installed. Run npm install in $CHECKOUT."

cd "$CHECKOUT" || exit 1
echo "$(date '+%Y-%m-%d %H:%M:%S') starting npm run window in $CHECKOUT" >> "$LOGS/dev.log"
nohup npm run window >>"$LOGS/dev.log" 2>&1 < /dev/null &
echo $! > "$STATE/dev-launch.pid"
`
