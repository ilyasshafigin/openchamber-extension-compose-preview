# Compose Preview extension

These instructions apply to this extension directory and should remain useful if
the extension is maintained in a separate repository.

## Source of truth

- Treat the manifest, implementation, and tests as the source of truth. Do not
  document unsupported OpenChamber APIs, permissions, host behavior, or platform
  guarantees.
- Keep `README.md` and `README.ru.md` aligned when user-visible behavior or setup
  instructions change. Each README links to the other language version.
- Keep documentation and development instructions specific to this extension.
  Do not rely on parent-repository files, scripts, tools, or conventions.
- Do not add claims about licensing, releases, continuous integration, or
  supported platforms unless confirmed by this repository's sources.

## Development

- Use Bun. From this directory, install locked dependencies with
  `bun install --frozen-lockfile`.
- The package scripts provide `bun run build`, `bun run typecheck`, `bun test`,
  and `bun run guest-check`.
- OpenChamber loads the built `panel/main.js` and `service/main.js`; installation
  does not compile TypeScript. When source changes affect the bundles, rebuild
  them and include the updated files in the package.
- Tests use synthetic discovery results, a fake CLI, and injected native-command
  executors. They do not render a real project or invoke real native image
  actions. File-search tests invoke real `rg`, which must be available in
  `PATH`.
- Preserve the declared OpenChamber SDK dependency and engine compatibility
  unless a deliberate compatibility change is made and verified.

## Documentation

- User-facing documentation is maintained in English and Russian. This is an
  intentional language exception to any parent-repository documentation
  convention; keep `AGENTS.md` in English.
- Keep UI text, comments, and test names in English.
- Preserve exact command names, UI labels, paths, and identifiers.
- Keep installation instructions for both the repository URL and a local
  checkout.
- Document only verified behavior. Distinguish service execution on the
  OpenChamber host from the panel, and distinguish instructions to display
  captures from automatic attachment to agent messages.
- File search requires `rg` on the OpenChamber host in the service process's
  `PATH`; path entry and rendering do not require it.
