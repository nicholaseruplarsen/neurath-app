const sh = (s) => `'${String(s).replaceAll("'", `'\\''`)}'`
const xml = (s) => String(s).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')

export const SHARED_HOME = ['.claude', '.claude.json', '.codex', '.gemini', '.cursor', '.gitconfig', '.nvm', '.local', '.ssh', '.config', 'Library/Keychains']

export const VARIANTS = {
  app: { name: 'Neurath', id: 'dev.neurath.app', exe: 'neurath', isolated: false },
  release: { name: 'Neurath Release', id: 'dev.neurath.release', exe: 'neurath-release', isolated: true, scheme: 'neurath-release', routePort: 47335, bridgePort: 47336 }
}

export function variant(name) {
  const v = VARIANTS[name]
  if (!v) throw new Error(`unknown variant ${name}; use one of ${Object.keys(VARIANTS).join(', ')}`)
  return v
}

export function infoPlist(v, checkout) {
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleName</key><string>${xml(v.name)}</string>
  <key>CFBundleDisplayName</key><string>${xml(v.name)}</string>
  <key>CFBundleIdentifier</key><string>${xml(v.id)}</string>
  <key>CFBundleExecutable</key><string>${xml(v.exe)}</string>
  <key>CFBundleIconFile</key><string>icon</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleShortVersionString</key><string>1.0</string>
  <key>CFBundleVersion</key><string>1</string>
  <key>LSMinimumSystemVersion</key><string>12.0</string>
  <key>LSUIElement</key><true/>
  <key>NeurathCheckout</key><string>${xml(checkout)}</string>
</dict>
</plist>
`
}

export function launcher(v, checkout, nodeBin) {
  const env = v.isolated
    ? `REAL_HOME="$HOME"
BASE="$REAL_HOME/.neurath-release"
NEW_HOME="$BASE/home"
mkdir -p "$NEW_HOME" "$BASE/userData"
for f in ${SHARED_HOME.join(' ')}; do
  if [ -e "$REAL_HOME/$f" ] && [ ! -e "$NEW_HOME/$f" ] && [ ! -L "$NEW_HOME/$f" ]; then mkdir -p "$(dirname "$NEW_HOME/$f")"; ln -s "$REAL_HOME/$f" "$NEW_HOME/$f"; fi
done
export HOME="$NEW_HOME"
export NEURATH_USER_DATA="$BASE/userData"
export NEURATH_APP_NAME=${sh(v.name)}
export NEURATH_SCHEME=${sh(v.scheme)}
export HARNESS_MAC_ROUTE_PORT=${v.routePort}
export HARNESS_BRIDGE_PORT=${v.bridgePort}
`
    : ''
  return `#!/bin/sh
# ${v.name}'s launcher, written by scripts/install-release-app.mjs.
# Brings the running ${v.name} to the front, or starts the built app from its checkout.
if [ "$(/usr/sbin/sysctl -n sysctl.proc_translated 2>/dev/null)" = 1 ]; then
  exec /usr/bin/arch -arm64 /bin/sh "$0" "$@"
fi
CHECKOUT=${sh(checkout)}
NODE_BIN=${sh(nodeBin)}
PATH="$("\${SHELL:-/bin/zsh}" -lc 'printf %s "$PATH"' 2>/dev/null):$NODE_BIN:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin"
export PATH
LOGS="$HOME/Library/Logs/${v.name}"
mkdir -p "$LOGS"
${env}STATE="$HOME/.neurath"
mkdir -p "$STATE"
alive() { [ -n "$1" ] && kill -0 "$1" 2>/dev/null; }
fail() {
  echo "$(date '+%Y-%m-%d %H:%M:%S') $1" >> "$LOGS/launch.log"
  /usr/bin/osascript -e "display alert \\"${v.name} can't start\\" message \\"$1\\"" >/dev/null 2>&1
  exit 1
}
# A running instance records its pid and checkout in $STATE/dev-main; USR2 brings its window forward.
if [ -f "$STATE/dev-main" ]; then
  { read -r pid; read -r from; } < "$STATE/dev-main"
  if alive "$pid"; then kill -USR2 "$pid"; exit 0; fi
fi
if [ -f "$STATE/launch.pid" ] && alive "$(cat "$STATE/launch.pid")"; then exit 0; fi
[ -d "$CHECKOUT" ] || fail "The checkout $CHECKOUT is gone. Run node scripts/install-release-app.mjs in a Neurath checkout."
[ -x "$CHECKOUT/node_modules/.bin/electron" ] || fail "Dependencies aren't installed. Run npm ci in $CHECKOUT."
[ -f "$CHECKOUT/out/main/index.js" ] || fail "The app isn't built. Run npm run build in $CHECKOUT."
cd "$CHECKOUT" || exit 1
echo "$(date '+%Y-%m-%d %H:%M:%S') starting ${v.name} from $CHECKOUT" >> "$LOGS/launch.log"
nohup "$CHECKOUT/node_modules/.bin/electron" "$CHECKOUT" >>"$LOGS/launch.log" 2>&1 < /dev/null &
echo $! > "$STATE/launch.pid"
`
}
