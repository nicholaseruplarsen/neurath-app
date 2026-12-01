# Set up Neurath (instructions for an AI coding agent)

You are an AI coding agent (Claude Code, Codex, or similar). Install Neurath for the person you are
working with by following these steps in order. Run the commands yourself; don't hand them to the
person. Ask before anything that needs their password or admin rights, and stop and say so if a step
fails. At the end, report what you did.

Neurath is a desktop app (Electron) that shows every AI agent chat on this machine in one window and
lets agents coordinate through it. macOS gets an app in /Applications; on Linux or Windows it runs
from the checkout.

## 1. Check the tools

Run `git --version`, `node --version` and `npm --version`.

- Node.js must be 22 or later. If it is missing or older, install the current LTS (with nvm if it is
  present, otherwise the way this machine installs software) and say which you used.
- Neurath runs agents through their own CLIs. Check at least one is installed and signed in:
  `claude auth status` (Claude Code; `loggedIn` should be `true`) or `codex login status` (Codex).
  If none is, tell the person to install and sign in to one; Neurath still opens without it, but its
  chats can't run.

## 2. Get the code

    git clone https://github.com/nicholaseruplarsen/neurath-app.git ~/neurath
    cd ~/neurath

If `~/neurath` already exists and is a checkout of this repository, run `git pull` there instead.
If it exists and is something else, ask the person where to put Neurath.

## 3. Install and build

    npm ci
    npm run build

Both must finish without errors (warnings are fine). `npm ci` downloads Electron, about 100 MB.
If it fails, show the error; don't switch to `npm install`.

## 4. Install the app

On macOS:

    node scripts/install-release-app.mjs

This writes /Applications/Neurath.app, a few-KB launcher that starts the built app from ~/neurath.
If /Applications isn't writable, add `--dest ~/Applications`.

On Linux or Windows there is no launcher: Neurath starts with `node_modules/.bin/electron .` from
~/neurath (on Windows, `node_modules\.bin\electron.cmd .`).

## 5. Open it

On macOS: `open -a Neurath`. Elsewhere: run the command from step 4 in the background.

Check it started: within about 20 seconds a Neurath process is running (`pgrep -fl Neurath` on macOS)
and `~/.neurath` exists. On first start Neurath creates its lead agents (Jarvis, Harness) and lists
the Claude Code, Codex, Gemini CLI and Cursor chats it finds on this machine.

## 6. Tell the person

Say what you installed and where (~/neurath, and the app on macOS), whether an agent CLI is signed in,
and how to update later: ask an agent to run `git pull && npm ci && npm run build` in ~/neurath, then
reopen Neurath.
