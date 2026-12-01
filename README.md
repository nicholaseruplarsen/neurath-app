# Neurath

A desktop app for working with many AI coding agents at once. It finds the Claude Code, Codex,
Gemini CLI and Cursor chats on your machine, shows them in one window, and gives them a shared board,
a lead agent that coordinates tasks, and a knowledge base.

## Install

Let your agent do it. Paste this into Claude Code, Codex or another coding agent:

```
Set up Neurath for me by following https://raw.githubusercontent.com/nicholaseruplarsen/neurath-app/main/SETUP.md
```

It checks Node and your agent CLI's sign-in, clones and builds Neurath, installs the app and opens it
([SETUP.md](SETUP.md) is what it follows).

### By hand

Needs git and Node.js 22 or later. macOS gets a launcher app; elsewhere run it from the checkout.

```sh
git clone https://github.com/nicholaseruplarsen/neurath-app.git ~/neurath
cd ~/neurath
npm ci
npm run build
node scripts/install-release-app.mjs          # /Applications/Neurath.app
```

The app in /Applications is a few-KB launcher: it starts the built app from this checkout, so updating
is `git pull && npm ci && npm run build`. To run it beside another Neurath install without sharing
its settings, use `node scripts/install-release-app.mjs --variant release` ("Neurath Release", with its
own home folder at `~/.neurath-release`, profile, `neurath-release://` links and ports).

On Linux or Windows: `node_modules/.bin/electron .`

## Develop

```sh
npm run window      # electron-vite dev
npm run lint
node --test scripts/*.test.mjs site/*.test.mjs
```

## Site

`site/` is neurath.dev: `node site/serve.mjs` serves it locally on http://localhost:8790, with
`/live.json` counting the agent chats on this machine changed in the last ten minutes. Deployed, the
site is static and `node site/serve.mjs --write <dir>` refreshes its live.json.
