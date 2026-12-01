let loading: Promise<{ Terminal: typeof import('@/vendor/xterm/xterm.mjs').Terminal; FitAddon: typeof import('@/vendor/xterm/addon-fit.mjs').FitAddon }> | null = null

export function loadXterm() {
  return (loading ??= Promise.all([import('@/vendor/xterm/xterm.mjs'), import('@/vendor/xterm/addon-fit.mjs'), import('@/vendor/xterm/xterm.css')])
    .then(([x, f]) => ({ Terminal: x.Terminal, FitAddon: f.FitAddon }))
    .catch((e) => {
      loading = null
      throw e
    }))
}
