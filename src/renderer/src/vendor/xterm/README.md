xterm.js 6.0.0 and @xterm/addon-fit 0.11.0, MIT (see LICENSE), copied from their npm builds.
Vendored rather than installed because the dev window runs on the main checkout's node_modules,
which a new dependency would not reach until the next release. The .d.mts files are the packages'
typings with the `declare module` wrapper removed.
