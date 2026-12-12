# Architecture

```text
                       ┌───────────────────────────────┐
                       │  summonmade.com               │
                       │  API (openapi.json), remote   │
                       │  MCP server, upload checks    │
                       └───────────────▲───────────────┘
                                       │ HTTPS, OAuth or API key
┌──────────────────────────────────────┼──────────────────────────────┐
│ This repository                      │                              │
│                                      │                              │
│  packages/cli ── summonmade ─────────┤                              │
│     │            summonmade mcp ─────┘                              │
│     │                                                               │
│     ├──────────────┬──────────────────────────┐                     │
│     ▼              ▼                          ▼                     │
│  packages/core   packages/pcb ◄──────── apps/desktop                │
│  file checks,    PCB editor, board checks,   Tauri app: React       │
│  factory profile KiCad import, exports       front end, Rust side   │
└─────────────────────────────────────────────────────────────────────┘
```

## Packages

- **`packages/core`** has no dependencies. The file checks read bytes and return a `FileCheck`; the factory profile is one JSON file with a small reader. summonmade.com runs the same checks on every upload.
- **`packages/pcb`** builds on [tscircuit](https://tscircuit.com): Circuit JSON is the board format, `@tscircuit/checks` adds the connectivity and clearance checks, and the capacity autorouter routes boards. The editor core works without a view, so agents and servers use the same code as the React editor.
- **`packages/cli`** is the `summonmade` command. `src/spec.ts` reads `openapi.json`; `src/commands.ts` has one command for each operation and the local commands; `src/mcp.ts` turns each operation into an MCP tool, with the same input schema as the API. A test fails when an operation has no command or no tool.
- **`apps/desktop`** is a Tauri 2 app. The React front end imports `core` and `pcb` directly and reads a folder through a host (`src/host.ts`): in the app, the Rust side lists the files of a folder and reads and writes files; on summonmade.com, the same front end reads a read-only folder that the site serves, as the Workbench example. Checks run in the web view, on the computer of the user.

## Sign-in of the CLI

`summonmade login` uses OAuth 2.1 with PKCE and a loopback address (RFC 8252). The client ID is the address of a client metadata document, `https://summonmade.com/cli/oauth-client.json`, so no registration is necessary. The CLI listens on `127.0.0.1` on a random port, opens the browser (or prints the link with `--no-open`), and exchanges the code for an access token and a refresh token. The tokens are kept in `~/.summonmade/config.json` with file mode 600, and the saved sign-in goes only to the server that it was saved for.

An API key (`--api-key`, `SUMMONMADE_API_KEY`) replaces the browser sign-in for scripts and CI.

## Builds

- The packages export TypeScript source; there is no build step between them.
- `packages/cli/build.mjs` bundles the CLI with esbuild into `dist/summonmade.mjs` with all dependencies, so the package installs without dependencies.
- Vite bundles the desktop front end; `tauri build` makes the installers.
- `npm test` builds the CLI. The Node.js test runner starts the bundle and the MCP server in temporary folders. A server on `127.0.0.1` answers API and sign-in requests.
