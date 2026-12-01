# Claude reference template

This uses the original compiled Claude interface as a local visual reference. It is a starting point for adapting Harness and automating screenshot QA. It is not recovered React/TypeScript source. Its independent backend uses the installed Claude Code CLI for Chat, Code, local project orchestration, and Cowork host execution. The original UI assets are reused; the proprietary cloud services and VM implementation are not reproduced. Full feature and pixel parity has not been established. The standalone `parity.json` records verified flows and remaining gaps.

## Refresh from the installed app

From the Harness repository:

```sh
npm run claude:reference -- extract ~/Desktop/claude-harness/latest-template
npm run claude:reference -- capture ~/Desktop/claude-harness/latest-template
```

Open regular Chat and Code in Claude after an update so their frontend assets reach its cache before extracting. The desktop archive and hosted frontend have separate release versions; `reference.json` records the installed version and cached hosted entry date. Extraction uses REA 6.4.0 for `app.asar`, reads only static frontend assets from Chromium's cache, and downloads missing files from the public static asset CDN. Cache response headers, cookies, account API responses, conversations, and inline document bootstrap state are not exported.

Before extracting again, run `npm run claude:reference -- audit-update ~/Desktop/claude-harness/latest-template --deep`. This read-only check compares the installed app version, the latest cached entry's SHA-256, and cached asset bytes with `reference.json`; it does not replace the working template. Cache write times are not deployment dates, and the audit cannot establish the newest uncached server release. Extract a changed candidate into a separate directory for review. Use `extract /absolute/path/to/candidate --reuse-assets-from /absolute/path/to/previous-template` to reuse unchanged hashed assets only after checking their manifest size and SHA-256; cached source assets still take priority. Extraction records the installed Electron framework version, and packaging carries the source app version into the launcher metadata.

REA reported an archive integrity mismatch for an unpacked native binding, so extraction uses `record-and-continue`. See `evidence/rea-extraction.json`; this is static extraction evidence, not successful integrity verification. The original desktop main process is not executed. The browser runtime and CLI backend do not load Claude's native bindings. Persistent Electron runs on macOS can lazily load the installed Swift binding for notification services; that path remains unverified. App-scoped computer use is now wired to the persistent Electron host and a private MCP bridge. It requires explicit enablement, per-application grants, and macOS permissions; its actual macOS execution remains unverified.

## Use the standalone template

```sh
cd ~/Desktop/claude-harness/latest-template
npm install
npm start
npm run capture
```

`npm start` opens the standalone Electron app when you choose to run it. The Electron capture commands use hidden windows; `npm run capture:browser` uses headless Chromium. Extraction itself reads the installed files and static cache. Synthetic data requires `HARNESS_DEMO=1`; the start/capture scripts set it explicitly. Visible desktop runs use an isolated persistent `replica-profile`; captures use temporary profiles. Frontend runtime requests to external services are blocked. The independent backend's Claude Code process uses its normal authentication and model service. It never opens Claude's real profile.

The original frontend bytes are under `vendor/frontend`. The original secondary-window documents and preloads are under `vendor/desktop`. Edit `adapter.cjs` to implement backend/desktop contracts; edit `main.cjs` to change window configuration or connect your own services. CDN URLs are rewritten to local URLs in served responses, without modifying vendor files. Each recovered asset has a source and SHA-256 digest in `reference.json`.

The adapter uses selected imported account metadata when available, with an explicit demo fallback. Local preferences, sessions, project messages, connector configuration, and routine state persist in the replica's own files. Execution uses real Claude Code processes. Some boot contracts return empty local inventories; unsupported service operations can still return errors. The compiled frontend may show retry/error/loading states until additional contracts are implemented; consult `captures/observations.json` and `captures/coverage.json`. A screen that renders is not proof of live-account or behavioral parity. Redirects, route errors, and loading indicators are recorded.

## Automated visual QA

```sh
# All main screens, settings, About, Quick Entry, Find, Buddy, and consent.
npm run capture
# Select particular surfaces.
node cli.cjs capture . ./captures /new /code /settings/general @about @quick @find @buddy @consent
# Compare identically named PNGs from Harness against reference PNGs.
npm run compare -- ./captures /absolute/path/to/harness-captures ./diffs
```

Capture outputs a PNG and JSON for each screen, plus a gallery, coverage, and service observations. JSON includes computed design tokens, visible controls, bounding rectangles, and typography. Each route launches in a clean profile. Main screenshots are 1440×900 with scale factor 1; match those dimensions, operating system, theme, demo state, and fonts in Harness before comparing. Secondary windows use their recorded dimensions. The pixel comparison produces red diff images and changed-pixel ratios; it uses a channel tolerance of 16/255 and does not automatically declare parity.

Some legacy settings URLs redirect in this build. Use the final URL in coverage rather than assuming each requested URL is a distinct panel. The captured consent surface is a synthetic confirmation, not proof of connector authorization. Interactive connectors separately use the MCP SDK and the replica's own OAuth state; actual provider sign-in still needs provider-by-provider verification.

## Research outcome

[REA](https://github.com/morluto/rea) provides Electron archive extraction and analysis. [CDesktop](https://github.com/cdesktop-ai/cdesktop) and [Harnss](https://github.com/OpenSource03/harnss) are open-source alternatives worth studying, but are not verified 1:1 copies of this installed build. Extracting the actual compiled assets gives the closest visual reference here. REA's JavaScript recovery command was unavailable in this environment, so this workflow does not claim readable source recovery.

Extracted vendor assets stay in the local template directory. They are not committed to Harness or published with the tooling.

## Populate the interface with your existing history

```sh
npm run import
npm start
npm run capture:populated
```

From Harness, the corresponding commands are `npm run claude:reference -- import ~/Desktop/claude-harness/latest-template` and `npm run claude:reference -- capture-populated ~/Desktop/claude-harness/latest-template`.

Import writes a read-only snapshot to local `dataset.json`. It selects desktop Code session metadata, fork relationships, and available CLI transcripts from `~/.claude/projects`. It also selects cached regular-chat and project metadata, available conversation trees from IndexedDB, saved query results, and the saved sidebar layout. It reads layout and available IndexedDB history from a temporary profile copy in headless Chromium; it makes no authenticated requests. Cowork import reads selected metadata and isolated CLI transcript files, creates separate replica execution folders, and records original folder selections as audit information without automatically granting them. That temporary profile is removed after reading. Authentication stores, server configuration, native pending prompts, and cache response headers are not exported. Imported conversation content remains in the local template and is not committed to Harness.

With a dataset present, the template starts on a populated Code conversation. Local sessions are replayed as stopped, grouped by their folders, and forks appear below their parents. Transcript paging and older-message reads run from the snapshot. Dark mode and saved sidebar width are restored. Each explicit import also restores the source folder order, pins, grouping, sorting, collapsed groups, fork relationships, and environment preset metadata. These are read from selected sidebar stores and native presentation preferences. The interactive browser runtime and desktop app now watch the source stores every 20 seconds and refresh changed snapshots automatically. The source is read from disposable copies; writes go only to the replica. Changes to folder/chat order are applied to the already-running backend and pushed into the mounted sidebar store and existing query client. Native session updates are incremental; recurring sync never emits a full initialization or reloads/remounts the renderer. Drafts, focus, dialogs, selected text, and current views remain in place. Transcript query refetches wait for active local execution to settle. Replica-created conversations and execution records remain independent. This is one-way synchronization of locally available data; uncached cloud history is still unavailable. Set `CLAUDE_REFERENCE_AUTO_SYNC=0` to disable watching for a launch. Statistics are derived from available local session transcripts, including imported history and new execution. Unknown usage is omitted; these statistics do not represent authoritative account-wide quotas or billing. Opening a transcript does not resume its CLI process. Terminal panes use a real PTY helper via Python 3. Resuming an imported Code conversation creates a separate CLI fork rather than appending to its original log. Remote views can record blocked live-connection attempts while displaying cached history.

Extraction and import also select cached gated translation catalogs from a disposable IndexedDB copy. These restore the original id-only project/thread labels; only locale, translation messages, gate names, and build metadata are exported to private vendor files. Account credentials are excluded.

The populated gallery adds a Code conversation, fork, expanded historical tool output, regular-chat transcript, remote Code transcript, and both project interfaces to the existing capture targets. Conversation bodies are shown when present in the offline database; chats with only cached list metadata remain unavailable. Code project timelines and thread cards can be reconstructed from cached coordinator wake messages and delegation tool results. Uncached messages and project file bodies are not fetched from Anthropic. The snapshot can include historical cache records, so it is not an authoritative live account listing. Interactive runs refresh the local snapshot automatically when the watched stores change; `npm run import` remains available for an explicit offline snapshot.

## Interactive local workspace

```sh
npm run serve
# Or from Harness:
npm run claude:reference -- serve ~/Desktop/claude-harness/latest-template
```

The browser runtime serves the original extracted frontend and adapts its original preload contracts to loopback HTTP. It does not launch Electron. Open the printed localhost URL. Metadata changes persist in `workspace-state.json`, separately from the imported dataset and Claude's profile: session rename/star/archive/delete, cached-history forks, preferences, conversation organization, and project configuration. A fork copies the selected transcript prefix; when sent a message, the execution backend forks the source CLI session at that checkpoint.

The local backend now implements these equivalents:

| Area | Implemented behavior | Verification and limits |
| --- | --- | --- |
| Chat and Code | Streaming CLI turns, independent imported-session forks, queue/stop/interrupt, tool permissions, attachments, session preferences, and real PTY terminals | Live original-UI Chat and Code turns were exercised, and keyboard input in the original terminal pane executed a marker command. Imported cloud Chat text is seeded into a fresh CLI context; this does not preserve proprietary cloud tools, hidden system state, or server-side context. |
| Code projects | Local overview coordinator, persisted timeline/thread state, inspectable delegated workers, steering, resolution, and coordinator memory | A live prompt through the original project composer dispatched a coordinator and worker and displayed a Done task card. The original thread pane opened the root and worker response with both composers; steering through its composer resumed the same worker and returned the expected marker. Uses an independent local MCP coordinator contract; cloud leases, remote devices, collaboration, and exact coordinator behavior are not reproduced. |
| Cowork | Host-mode CLI tasks, selected folders, Spaces, memory, delivered-file discovery, HTML artifact versions/previews, exports, storage cleanup, and extended-thinking control | A real task wrote HTML, a follow-up ran through the original composer, and the original delivered-file pane rendered the local HTML. Host mode uses the original UI branch; no VM readiness is claimed. |
| Connectors | Local MCP configuration, stdio/HTTP transports, tools/resources, reconnect, and SDK-based OAuth with replica-owned state | Covered by protocol tests. This is not wholesale replication of Anthropic's managed connector catalog, provider contracts, or account services. |
| Files and Git | Local folder/file reads and writes, supported image/PDF/text attachments, project documents, local repository discovery and Git operations | Subject to selected path grants, file-size/type limits, installed tools, and each Git operation's requirements. All file formats and every original contract have not been verified. |
| Routines | Persisted local schedules, manual runs, run history, and CLI/Cowork execution | The original routine controls completed Create, Run, Edit, Pause, and Delete with a real CLI response; deletion archived the run session. The local host must remain running. No cloud scheduler, remote wake guarantee, or equivalent overnight reliability has been established. |
| App-scoped computer use | Persistent Electron host exposes an explicit Computer menu and private MCP tools for granted applications, window capture, and input | Permission/grant checks, bridge authorization, revocation, and transient-token handling have test coverage. Actual macOS capture/input is unverified; this does not provide the original VM, watch recording, or full Cowork computer-use pipeline. |
| Desktop | Implemented Electron menus, dialogs, shortcuts, tray/startup controls, notifications, About/Quick Entry/Find, and isolated previews | Native integrations have unit/contract coverage and an Electron CI spec. They have not been exercised on this Mac; window/material/OS fidelity remains unverified. |

The CLI must already be installed and authenticated (`claude auth login`). The runner discovers the local CLI from the configured executable or standard installation paths; `REFERENCE_CLAUDE_BIN` overrides it. `REFERENCE_BACKEND=offline` disables execution. Claude Code uses its normal authentication and provider, and creates its own new CLI logs in the normal CLI profile. Imported Code continuations fork their original log; original Cowork continuations use a new execution folder and selected historical text. The source Claude desktop profile is read for import, not used as the replica's writable runtime profile.

Desktop folder selection uses Electron dialogs; the browser uses path/file prompts and local upload adapters. Terminals require Python 3. Frontend requests to original account services are blocked or adapted locally; the CLI and configured connector transports make their own network requests. Connector OAuth credentials belong to the replica's private state and are never imported from Claude's account authentication stores. Billing and account entitlement views are cached/local presentation, not live subscription management.

Remaining gaps include the original Cowork VM/isolation and recording/computer-use pipeline, proprietary cloud coordination and managed integrations, cloud dictation, unimplemented API/IPC contracts, full document/artifact type support, and native Mac integration/pixel validation. App-scoped computer use requires the user to enable it in the standalone Electron Computer menu and grant an application, plus macOS Accessibility and Screen Recording permissions. The private MCP tools are connected to the local CLI backend, but their actual macOS execution has not been verified. Browser mode has no equivalent desktop capture/input provider. The original Cowork VM, watch recording, remote computer-use service, and full live-preview pipeline remain separate gaps. Do not treat the presence of that helper, a rendered route, or a passing protocol test as proof of full replication.

For QA without Electron, run `npm run capture:browser` (or `node cli.cjs capture-browser . ./browser-captures`). This uses headless Chromium, disables execution, writes isolated state to a temporary folder, and captures routes plus service diagnostics. The existing 15-request route gallery includes redirects; it does not demonstrate 15 distinct screens or every settings panel. Live interactions and pixel comparisons need separate checks against equivalent state in the installed application. Native Electron checks belong in CI/Linux, not an agent-launched Mac window.

Earlier integration verification: 80 focused Node/headless regression tests and three locale tests passed. Real original-UI checks covered coordinator/worker dispatch, thread steering, terminal input, Cowork HTML delivery/preview, MCP OAuth, and routine Create/Run/Edit/Pause/Delete. Native Electron tests remain pending CI validation.

## Open as a Mac app

`Claude Replica.app` is installed in `/Applications`. Open it from Finder or Spotlight. Its signed, thin Electron launcher uses the durable template directory for runtime assets and the existing independent workspace, with a separate Electron profile in `~/Library/Application Support/Claude Replica`. Keep the template directory in place. When upgrading from the earlier automatic-reload runtime, fully quit the app with Cmd-Q and reopen once to load the live-store bridge; later data syncs never restart or reload the window. No browser or terminal is required. The package contains no copied chat dataset, source credentials, or user profile.

To build another launcher, run `node cli.cjs package-app /absolute/path/to/template /Applications/Claude\ Replica.app`. If the template has no Electron download, supply `CLAUDE_REPLICA_ELECTRON_APP` with an existing unmodified Electron.app. Packaging validates and ad hoc signs the bundle without launching it, and refuses to replace unrelated apps.

Interactive runs also check cached public frontend assets every minute. Changed dependency graphs stage under a size/disk/time budget, retain the old entry on failure, and publish additively for the next normal app launch. The current renderer is never automatically reloaded for frontend code updates. Claude must have loaded the new assets into its own cache first. Changed native desktop versions are reported in sync status as requiring compatibility review; this does not automatically rewrite the independent backend or replace live native preloads. Sync status is available in the browser at `/__reference/sync-status` and through `window.claudeReference.syncStatus()` in the desktop renderer.

## October 17 compatibility refresh

The installed Claude 2.42304.0 build uses Electron 44.7.2 and a new hosted frontend entry. Compatibility changes cover main-frame preload initialization, serialized page-world execution, renamed query-client identifiers without truncating its initialization, the current VM notice and managed-tool response shapes, and cwd directory browsing. History-import instructions report an honest empty inventory when no imported profile is configured. The refreshed original frontend passed headless startup and an incremental sidebar update while retaining the same document, focused composer, font, and unsent draft. This verifies the tested build and flows; native macOS execution and full feature/pixel parity remain unverified.
