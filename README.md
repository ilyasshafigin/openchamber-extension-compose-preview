# Compose Preview

[Русская версия](README.ru.md)

A local OpenChamber extension for rendering Compose previews from a selected
Kotlin file. Search by name, project-relative path, CamelCase abbreviation
(`ProScr`), or initials (`PS` for `ProfileScreen.kt`). **Project** respects
ripgrep's default ignore rules; **All files** also searches hidden and ignored
files, except Git metadata. Only Kotlin files in the current project are listed.

![OpenChamber Compose Preview panel showing the sample screen in light and dark themes](assets/compose-preview.png)

## Install

OpenChamber 2.11.1 or newer is required.

In **Settings → Extensions**, add the repository URL:

`https://github.com/ilyasshafigin/openchamber-extension-compose-preview`

To install from a local checkout instead, add the extension directory—the folder
containing `package.json`—in **Settings → Extensions**. Confirm the local service
launch and requested permissions.

Install the `compose-render` CLI separately and make it available in `PATH` or
`~/.local/bin` on the OpenChamber host. See the
[CLI installation guide](https://preview.coo.ee/start/install/). The extension
searches `PATH` and then `~/.local/bin` for `compose-render` before looking in
the same locations for the legacy `compose-preview` executable. Either CLI
must support the `list` and `show` options used by the extension.

The target Gradle modules must already have the
`ee.schimke.composeai.preview` plugin configured with a compatible renderer and
support for exact ID filtering. Android KMP previews also need the plugin's
Android rendering configuration, such as `kmpAndroidRobolectric`, and the
required host-test resources. The extension does not install tools, apply
Gradle plugins, or edit project sources, build configuration, or dependencies.
It does not enforce a specific version or verify compatibility between the CLI,
plugin, and renderer.

The service and rendering commands run on the OpenChamber host, not on a
connected browser or mobile device.

## Use

Open the panel from the extension icon on desktop or the **Compose Preview**
tab in the workspace drawer on mobile. To open it as a full page, select
**Compose Preview** in **Extension pages** in the sidebar or in **More** in the
mobile session list.

Search for a Kotlin file, paste its absolute or project-relative path, or
choose **Render previews** from the file's context menu in **Files**. Search
requires `rg` (ripgrep) in the OpenChamber host process's `PATH`; entering a
path and rendering do not. The panel shows the selected file, captures,
progress, and the command result, with controls to rerun or cancel. Captures
display without a checkerboard background.

### Settings

Open **Settings → Extensions → Compose Preview**. **Render after file
selection** and **Show preview IDs** are on by default. Turn the first off to
choose a file in the panel without starting a render; use **Render selected
file** when ready. The **Render previews** action in **Files** still requests
a render directly.

### Image actions

- Captures with an available project-relative path have a **Copy
  project-relative path** button. It copies the PNG path relative to the open
  project root, not the module directory.
- **Copy image** places the PNG in the system clipboard on macOS and is hidden
  on phones and tablets.
- **Show in Finder** reveals and selects the PNG file on macOS.

Action results use OpenChamber notifications instead of messages inside cards.

Native actions are hidden on unsupported systems or when their system tools
are unavailable. Copying PNG uses `osascript` with AppKit; revealing a file uses
`open -R`. OpenChamber asks for permission to run these commands alongside
`compose-render` and `compose-preview`. No additional programs are installed.

Native actions run on the computer hosting the extension service. With a remote
connection, PNG copying changes that computer's clipboard, not the browser
client's clipboard. Clipboard writes and Finder actions occur only on a button
click. Drag-and-drop and automatic attachment to agent messages are not provided.

### Agent gallery

The extension also requests permission to provide instructions to agents in all
sessions. When asked to show rendered Compose previews, the agent is instructed
to prefer one `ComposePreview` block when the component is available and the images
are in the current workspace under a module's
`build/compose-previews/renders` directory.
The block displays existing PNG, JPEG (`.jpg` or `.jpeg`), and static WebP files
in labeled groups; the agent may add a title or footer when useful. Images are
not converted automatically for display. Clicking an image enlarges it inside
the block; clicking the enlarged image again returns to the gallery. The viewer
fits the image and controls up to OpenChamber's chat block height limit; taller
images scroll inside the viewer. A gallery supports up to 12 groups and 24 images.
The icon-only view switch is at the top left, with icon-only **Copy image** and
**Save As…** actions at the top right. Accessible names and tooltips describe
the view choices and clarify whether an export action applies to the current
preview or the whole gallery. These controls stay above the scrolling titles and
previews. In the enlarged viewer, arrow-icon **Previous**/**Next** buttons or
the left/right arrow keys navigate among loaded previews; accessible names and
tooltips identify the navigation actions. Tall images scroll behind the viewer
controls.
The viewer's **Copy image** copies only the current image as a PNG to the
supported macOS service host's clipboard; the gallery's **Copy image** copies
the entire gallery.

To show named screens with optional variants, pass a JSON-encoded string as the
first argument. Its decoded contents are an array of groups; each group has a
`label` and `items`. Each item has a `label` and exactly one of `path` (one
capture) or `variants` (an array of `{ "path": "...", "label": "..." }`):

```json
[
  {
    "label": "Hiking app",
    "items": [
      { "label": "Overview", "path": "/absolute/overview.png" },
      {
        "label": "Trails",
        "variants": [
          { "path": "/absolute/trails-light.png", "label": "Light" },
          { "path": "/absolute/trails-dark.png", "label": "Dark" }
        ]
      }
    ]
  }
]
```

An item with `path` shows one capture. In a block containing any `variants`
items, labels form a hierarchy above the images: group title, screen heading,
then variant label. A path-only item has no separate variant label. In
**One at a time**, variant buttons appear above the displayed image. An all-`path`
array keeps its original image-grid layout. A block supports up to 12 groups and
24 images; with variants, it also supports up to 12 screens in total. Previously
sent `{ "screens": [...] }` and
`{ "screenGroups": [...] }` object payloads are still accepted.
The chat gallery and **Open in panel** use the same structure.

In **Side by side** view (the default), multiple variants share one row per screen,
at 150–320 CSS px each. The row scrolls horizontally if the variants do not fit.
**One at a time** fits one preview per screen. A screen title appears once, in
either view. The user controls the view; the agent does not choose it. A preview
shown on its own is limited to 320 × 480 CSS px
in the gallery, without cropping. In **One at a time**, the enlarged viewer also
lets you switch the current screen's variants when there is more than one; the
selection remains when you close the viewer.

To try this with the sample project, ask the agent to render
`ViewportNarrowTallPreview` and `ViewportWideShortPreview` from
`sample/app/src/main/java/com/example/composepreviewsample/ViewportVariants.kt`,
then show them as two variants of one screen in a single `ComposePreview` block.
Those previews use the same demo screen at 180 × 1600 dp and 1440 × 400 dp.

Use **Open in panel** on a chat gallery to open a separate gallery view in the
Compose Preview panel with the same captures, display mode, and selected
variants; it does not rerun rendering. **Back to rendering** returns to the
existing file picker and render workflow. This gallery view is separate from
rendering previews in the panel; it does not convert those results into screen
variants.

If the block, file format, or image location is unsupported, the agent is
instructed to show available captures in Markdown using their actual paths.
The block does not run or rerun rendering, and the agent is instructed to report the render command's
exit status accurately even when some PNGs are available. The gallery's
**Copy image** action, when available on a desktop macOS service host, copies a
generated image of the entire gallery—including its groups, labels, and optional
text—to that host's clipboard. **Save As…**, when available, opens a native save
dialog on the Mac running OpenChamber and saves the entire gallery as one PNG
there; it does not save to the remote client's machine. In the extension's
**PNG export** settings, **Columns** defaults to **Auto (up to 8)** or can limit
each row to one to eight previews. **Theme** defaults to **Follow OpenChamber**;
**Light** and **Dark** override the exported background and text colors. Neither setting
changes the chat gallery or the previews themselves. The gallery exports at
3×, falling back to 2× or 1× if the layout exceeds
the output dimensions or pixel limit. Canceling the dialog makes no changes.
On a remote connection, both copy actions use the host clipboard, not the client's.
For screens with variants, the exported PNG includes every variant regardless
of the selected view and follows the **Columns** and **Theme** settings. Group
titles, screen headings, and variant labels appear above their images in the
same hierarchy; an optional footer remains below the gallery.

This agent display is separate from the panel, and captures are not automatically
attached to agent messages; the agent must be asked to display them.

### Preview selection

The extension runs `list --json --no-auto-inject` and matches the selected file
against the CLI's `projectDirectory` and `sourceFile` metadata. The Gradle module
comes from discovery, not folder names or directory depth. Discovery does not
render images, but it can invoke Gradle and compile multiple preview modules.

Rendering uses only the selected file's exact IDs. An explicit
`composePreview.idFilterFile` keeps the supported plugin from falling back to a
whole-module render. Missing or ambiguous metadata stops the operation instead
of guessing by function name. A file associated with multiple modules is rejected.

Repeated and composed preview annotations are expanded by the CLI. All returned
`captures`, including `@PreviewParameter` variants, are listed. The extension
does not implement a Kotlin parser or reconstruct previews missed by the tool.
Available images and process exit status are reported independently: a PNG does
not turn a failed command into a successful run.

### Local data and limits

- The authenticated service listens only on `127.0.0.1`. The extension does not
  upload sources, logs, or images to agents or external services. Gradle may use
  the project's configured dependency repositories.
- Runtime state and exact-ID filter files are stored outside the extension
  package in the host-provided service data directory.
- A `ComposePreview` chat block accepts image files up to 16 MiB each, with a
  total of up to 128 MiB and 80 million pixels per block. Unsupported or
  unavailable captures remain visible with an error.
- The exported gallery PNG is limited to 8192 pixels per side,
  33,554,432 pixels in total, and 16 MiB of encoded data.
- Cancellation stops only the extension's own command. Shared Gradle daemons are
  not terminated, and already-started Gradle work may finish. Filter files are
  retained so that work cannot lose its exact-ID restriction.
- Incomplete runs are marked interrupted after a service restart. Saved process
  IDs are never used to terminate processes.

## Build and checks

Use Bun and run these commands from the extension directory:

```bash
bun install --frozen-lockfile
bun run build
bun run typecheck
bun test
bun run guest-check
```

The build produces `panel/main.js` and `service/main.js`. Include both bundles
when distributing the extension; installation does not compile TypeScript.
Keep `node_modules` and runtime data out of the distributed package. Tests use
synthetic discovery results, a fake CLI, and injected native-command executors.
They do not render a real project, write to the system clipboard, or open Finder.
The file-search tests invoke real `rg`, which must be available in `PATH`.

## License

Compose Preview is licensed under the [MIT License](LICENSE). See
[THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) for the bundled OpenChamber SDK license.
