# Theme packs

A theme pack is a folder `~/.neurath/themes/<id>/` on the machine running the backend; the packs in this folder (`themes/` in the dev checkout) are built in, and a pack of yours with the same id wins. Pick one in Settings › Appearance › Theme pack, or `ui.set theme <id>` (`""` for the default look). `app_call themes.list` lists the packs; `themes.load <id>` shows what one loads and its problems.

- `theme.json`: `name`, and token overrides: `tokens` for both themes, `light` and `dark` for one. Keys are the variables in `src/renderer/src/styles/tokens.css` (`--clay`, `--bg`, …); every colour the stylesheets draw comes from there (lint fails a literal colour elsewhere).
- `theme.css` (optional): any CSS, loaded after the app's own.
- `icons/<name>.svg` (optional): replaces the app icon of that name (the keys of `PATHS` in `src/renderer/src/components/icons.tsx`), drawn in the text colour.

The window reloads the pack each time it regains focus, so edits show on switching back. `example-sea/` is a small example of all three.
