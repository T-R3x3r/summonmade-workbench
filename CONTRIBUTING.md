# Contributing

Thank you for your help. Bug reports, new checks, better messages, more KiCad cases and fixes of the docs are all welcome.

## Layout

| Folder | What lives there |
| --- | --- |
| `packages/core` | File checks (`src/checks`), the factory profile (`profiles/`), the design protocol (`src/designs`). No dependencies on the browser or on Node.js. |
| `packages/pcb` | The PCB editor (`src/editor`), board checks (`src/checks`), KiCad import (`src/kicad`, `src/io`), exports (`src/export`) and the autorouter (`src/autoroute`). |
| `packages/cli` | The `summonmade` command and the MCP server. `openapi.json` is a copy of the API description. |
| `apps/desktop` | The desktop app: a React front end (`src`) and the Tauri side in Rust (`src-tauri`). |
| `docs` | The reference pages. `docs/cli.md` and `docs/mcp.md` come from the code: run `node scripts/docs.mjs` after you change a command or a tool. |

The packages export TypeScript source, so there is no build step between them. esbuild bundles the CLI, Vite bundles the desktop app, and `scripts/test.mjs` bundles each test file.

## Set up

You need Node.js 20 or newer. The desktop app also needs Rust 1.90 or newer and the [Tauri prerequisites](https://tauri.app/start/prerequisites/) of your system.

```sh
npm ci
npm test
```

## Before you send a pull request

```sh
npm run lint
npm run typecheck
npm test
npm run build && node packages/cli/scripts/smoke.mjs
node scripts/docs.mjs --check
```

CI runs the same steps on Linux, macOS and Windows.

## Rules for code and text

- Keep each change small and focused, with a test for a fix or a new check.
- Comments describe the code as the code is. Do not write about the history of a change.
- Messages for people are full sentences in plain English, in sentence case, with a clear next step: "The mesh is not closed: 4 edges have only one face. Close the holes in your design program and export the part again."
- Never name a manufacturer or a supplier in code, messages, examples or test files, and never add supplier part numbers. The factory is "the factory".
- A change of a rule in `profiles/standard.json` needs the source page, the quote and the day that you read the page. See [docs/factory-profile.md](docs/factory-profile.md).
- The CLI has no runtime dependencies: everything goes into the bundle.

## The API description

`packages/cli/openapi.json` is a copy of https://summonmade.com/openapi.json. Run `npm run update-openapi --workspace summonmade` to refresh the copy; the commands and the MCP tools follow the new operations, and the coverage test fails when an operation has no command.

## License

By sending a contribution, you agree that the contribution is licensed under the [Apache License 2.0](LICENSE).
