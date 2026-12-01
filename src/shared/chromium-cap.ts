export const chatIdOf = (env: Record<string, string | undefined>): string => env.NEURATH_CHAT_ID || env.CLAUDE_CODE_SESSION_ID || 'unknown'

export function cappedArgs(args: string[] = [], id: string): string[] {
  const extra = ['--disable-gpu', '--disable-software-rasterizer', '--num-raster-threads=1', `--owner=${id}`]
  return [...args.filter((a) => !extra.includes(a)), ...extra]
}

export function cappedWrapper(real: string, batchRun: string, quota: string): string {
  return `#!/bin/sh\nexec '${batchRun}' -q '${quota}' env DBUS_SESSION_BUS_ADDRESS=disabled: '${real.replace(/'/g, `'\\''`)}' "$@"\n`
}

export const headlessShellOf = (chrome: string): string =>
  chrome.replace(/chromium-(\d+)\/chrome-linux64\/chrome$/, 'chromium_headless_shell-$1/chrome-headless-shell-linux64/chrome-headless-shell')
