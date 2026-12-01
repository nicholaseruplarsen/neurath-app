# Tern reference template

Frozen native Tern, original extracted CSS, populated offline output replay, hidden capture automation, and editable HTML tree exports. This is a local template and visual reference for Harness. It is **not an independent reimplementation or recovered Rust source**.

Tern is a Rust native application with its own layout, CSS and GPU painting engine. There is no Electron archive or reusable React bundle. Its official plugin SDK is public at https://github.com/stencil-hq/tern-sdk; its desktop source was not located. REA 6.4.0 statically inspects the frozen Mach-O, recorded in `evidence/rea-macho.json`. CSS is recovered from exact Mach-O virtual addresses and Rust string lengths, with byte offsets and SHA-256 provenance in `reference.json`.

## Local template

```sh
cd ~/Desktop/tern-harness/template
npm install
npm run import
npm start
npm run capture
```

`npm start` opens an Electron viewer relaying pointer, keyboard and settings actions into the frozen Tern renderer running **headlessly**. The viewport itself is a native PNG frame, updated after each action. This keeps original native rendering; it is not a browser DOM copy. Frames are fixed at 1440×900, scale 1, letterboxed to fit. Shell panes in this viewer are real isolated shell processes; imported text is printed by a fixed `/bin/cat` command reading a temporary snapshot; commands from history are never executed. Avoid typing a command unless you intend to run it. The viewer toolbar is template tooling outside the Tern viewport. Hover, drag, touch, IME, continuous animation and platform window integration are not replicated by the image relay.

The installed app and its config are not modified. Each headless renderer uses a temporary config, socket and log directory, cleaned on close, a `/bin/zsh` shell with an isolated `ZDOTDIR`, and a temporary working directory. It never attaches to the production daemon. Headless runs use default settings and have no restored sessions, plugins or live account. Headless preferences are ephemeral. Imported theme and tab labels are applied explicitly.

`npm run import` reads session/tab/block metadata and each block's scrollback through the installed app's **read-only** `ls` and `capture` commands. It also reads `settings.json` and selected note bodies whose IDs are present in the session listing. It does not copy authentication, daemon persistence, plugins, credentials or startup commands. Personal output stays in local `dataset.json`. Note snapshots open as local Markdown blocks, and basic tab/split relationships are replayed. Native surface trees, exact nested split geometry, arbitrary file content and agent transcripts are not recovered by plain-text capture; those output snapshots cannot claim populated behavioral parity. Only available sessions in the CLI's selected window are imported. Capture failures are recorded per block.

## Edit and verify

Edit `scenarios/*.txt` to add screens or interactions; the installed build's full command inventory is in `evidence/help.txt`. `capture` records native images, computed typography/colors/geometry, visible UI trees, application state, menu metadata, and coverage failures. Open `captures/index.html` to browse them.

Edit recovered CSS under `vendor/css` and use a stylesheet override to preview it:

```text
css tern-prefs.css "/absolute/path/to/template/vendor/css/tern-prefs.css"
prefs appearance
shot custom-appearance
```

Put these commands in a scenario. Sheet names must match `captures/sheets.json`. Overrides apply to the headless process and never modify the binary. `css` supports native Tern styling; it does not imply browser CSS equivalence.

`captures/editable/*.html` provides an editable browser starting point from visible native element trees and geometry. These exports omit terminal grid painting, SVG path data, pseudo-elements, clipping, native controls, event handlers and unreported styles. Their absolute geometry is a snapshot rather than a responsive layout. Use the corresponding native PNG as reference when turning them into Harness components; they are not pixel-identical templates.

```sh
node cli.cjs compare . /absolute/reference /absolute/harness-captures /absolute/diffs
```

The comparator requires matching PNG names and dimensions, highlights channels differing by more than 16/255 and reports changed ratios. A reference compared with itself validates tooling, not replica fidelity. Match viewport, scale, theme, OS fonts and imported state before comparisons.

## Re-extract from Harness

```sh
npm run tern:reference -- extract ~/Desktop/tern-harness/template
npm run tern:reference -- import ~/Desktop/tern-harness/template
npm run tern:reference -- capture ~/Desktop/tern-harness/template
```

Extraction copies the signed app bundle once before inspecting it, so subsequent application updates do not mix versions. Vendor app bundle, extracted assets, history and captures remain outside the repository and must not be published. No live backend, update, remote host, account or OS integration parity is claimed. Native headless screenshots are a reference rendered by the original app, not evidence that a separate replica matches it.
