# OpenPencil core: quirks and history

## Export quirks

- A transparent frame exports cropped to its content. Add an invisible rectangle (`opacity: 0` fill) the frame's size. `clipsContent = true` is not the fix: clipping frames export opaque.
- Strokes on a frame edge grow the export (a 4096 plate came out 4192). Inset the art; `icons.mjs` keeps 3% clear on plates.
- `createSVGNodes`/`import_svg`: `width="1em"` makes a 1×1 frame. `fill-opacity` and `stroke-opacity` are dropped. One vector per `<path>`, in order.
- `rescale()` multiplies an existing `strokeWeight`. Set weights after rescaling.
- `appendChild` keeps page coordinates. Read a node's x/y before parenting it.
- Node ids renumber on save and reload. Look frames up by name after `save_file` + `open_file`.
- `.pen` is a different container. Everything here is `.fig`.
- Importing core from a script on Windows needs file URLs (`pathToFileURL(require.resolve(...)).href`).
- `isToolExposed` lives in `@open-pencil/core/tools`, not the main export.
- `new SceneGraph()` has no page. `new_document` reads the committed `blank.fig`.

## Why our own MCP server

Upstream `@open-pencil/mcp` is a relay to the desktop app's webview, so every call (even `open_file`) says "app is not connected" without the app. Core's tools are plain `execute(figma, args)` functions, so `index.mjs` builds a `FigmaAPI` over an in-memory `.fig` and serves the upstream definitions unchanged. Skipped on purpose: viewport/selection tools, `list_documents`, `close_file`. `eval` needs `OPENPENCIL_MCP_EVAL=1`.

Core's raster export failed on Windows (`ENOENT C:\C:\...canvaskit.wasm`). `openpencil-headless/patch-canvaskit.mjs` reapplies the fix on every install (upstream 0.15.1).

## Lessons

- **The CLI route cost a day**: `vectorPaths` wants absolute M/L/C/Q/Z with explicit letters, no H/V, ids renumbered on save, Node refusing `openpencil.cmd` without a shell. Running core in-process fixed all of it.
- **The contact sheet lied twice**: once all transparent (the invisible plate rectangle exported as the icon after ids renumbered), once all white (a stray HTML div, plus `clipsContent` making frames opaque). Count opaque pixels with `decodePng` from `server/dist/image.js` before trusting a viewer.
- **A `\b` in a regex became a backspace byte** through a shell heredoc. `cat -A` shows `^H`. Write regex edits with Write/Edit, not sed or heredocs.
- **EditableImage icons all went blank on a plugin reload** with no property saying why. The answer was uploaded assets.
- **"The icon looks off" was the number beside it**: a default-valued rule never reached the client. Run `inspect_style context=client` on the neighbouring label before touching art.
- **A running Gizmo server doesn't have code you just wrote.** Server changes go live after a restart; test `dist` with `node -e 'import("file:///.../dist/x.js")'` until then. Plugin changes need `rojo build plugin.project.json -o %LOCALAPPDATA%/Roblox/Plugins/Gizmo.rbxmx` and a re-add. Run `luau-lsp analyze` on a new tool first.
- **Big data out of Studio** goes through the gprx sink: `gizmo.Render({ kind = "gprx", data = base64 }, name)` writes `~/.gizmo/profiles/name.gprx`.
